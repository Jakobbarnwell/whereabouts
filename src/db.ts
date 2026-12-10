import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  randomToken,
  sha256Hex,
  timingSafeEqualStr,
} from "./crypto";
import { hydrateVisitState } from "./state-machines";
import type {
  AppConfig,
  EventSubscription,
  GeofenceTarget,
  LocationSnapshot,
  SharingMode,
  StopRecord,
  VisitState,
} from "./types";

export const PUSH_VISIT_SUBSCRIPTION_ID = "push_visit";

let schemaInitialized = false;

export class AlreadyClaimedError extends Error {
  constructor() {
    super("Instance is already claimed");
  }
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS app_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    session_secret TEXT NOT NULL,
    ping_token TEXT NOT NULL,
    mcp_token TEXT NOT NULL,
    sharing_mode TEXT NOT NULL DEFAULT 'normal',
    last_mcp_seen_at TEXT,
    onboarding_completed_at TEXT,
    push_webhook_url TEXT,
    push_webhook_key TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS pings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    accuracy_m REAL,
    speed_mps REAL,
    battery_pct REAL,
    motion TEXT,
    source TEXT NOT NULL,
    neighborhood TEXT,
    street TEXT,
    city TEXT,
    country TEXT,
    country_code TEXT,
    timezone TEXT,
    recorded_at TEXT NOT NULL,
    received_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS stops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    neighborhood TEXT,
    street TEXT,
    city TEXT,
    country TEXT,
    country_code TEXT,
    timezone TEXT,
    arrived_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    ping_count INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS visit_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    state_json TEXT NOT NULL,
    state_version INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS geocode_cache (
    cache_key TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS event_subscriptions (
    id TEXT PRIMARY KEY,
    principal TEXT NOT NULL,
    delivery_mode TEXT NOT NULL DEFAULT 'mcp_webhook',
    event_name TEXT NOT NULL,
    arguments_json TEXT NOT NULL,
    callback_url TEXT NOT NULL,
    secret TEXT NOT NULL,
    prev_secret TEXT,
    prev_secret_until TEXT,
    refresh_before TEXT,
    geofence_json TEXT,
    state_version INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (event_name != 'location.geofence' OR geofence_json IS NOT NULL)
  )`,
  `CREATE TABLE IF NOT EXISTS verified_callbacks (
    cache_key TEXT PRIMARY KEY,
    verified_until TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id TEXT PRIMARY KEY,
    client_name TEXT,
    redirect_uris_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    code_challenge_method TEXT NOT NULL,
    scope TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_tokens (
    token_hash TEXT PRIMARY KEY,
    token_type TEXT NOT NULL,
    client_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    window_start_ms INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pings_recorded ON pings(recorded_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_stops_arrived ON stops(arrived_at DESC)`,
  `CREATE TRIGGER IF NOT EXISTS trg_geofence_non_null_ins
   BEFORE INSERT ON event_subscriptions
   WHEN NEW.event_name = 'location.geofence' AND NEW.geofence_json IS NULL
   BEGIN
     SELECT RAISE(ABORT, 'geofence_json cannot be null for location.geofence');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_geofence_non_null_upd
   BEFORE UPDATE ON event_subscriptions
   WHEN NEW.event_name = 'location.geofence' AND NEW.geofence_json IS NULL
   BEGIN
     SELECT RAISE(ABORT, 'geofence_json cannot be null for location.geofence');
   END`,
];

async function getTableColumns(db: D1Database, table: "app_config" | "event_subscriptions"): Promise<Set<string>> {
  const { results } = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  return new Set(results.map((r) => String(r.name)));
}

export async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaInitialized) return;
  await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));

  const [configCols, subCols] = await Promise.all([
    getTableColumns(db, "app_config"),
    getTableColumns(db, "event_subscriptions"),
  ]);
  const migrations: D1PreparedStatement[] = [];
  if (!configCols.has("onboarding_completed_at")) {
    migrations.push(db.prepare(`ALTER TABLE app_config ADD COLUMN onboarding_completed_at TEXT`));
  }
  if (!configCols.has("push_webhook_url")) {
    migrations.push(db.prepare(`ALTER TABLE app_config ADD COLUMN push_webhook_url TEXT`));
  }
  if (!configCols.has("push_webhook_key")) {
    migrations.push(db.prepare(`ALTER TABLE app_config ADD COLUMN push_webhook_key TEXT`));
  }
  if (!subCols.has("delivery_mode")) {
    migrations.push(
      db.prepare(`ALTER TABLE event_subscriptions ADD COLUMN delivery_mode TEXT NOT NULL DEFAULT 'mcp_webhook'`),
    );
  }
  for (const stmt of migrations) {
    try {
      await stmt.run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/duplicate column name/i.test(msg)) {
        throw err;
      }
    }
  }

  await db
    .prepare(`DELETE FROM event_subscriptions WHERE event_name = 'location.geofence' AND geofence_json IS NULL`)
    .run();
  await db
    .prepare(
      `UPDATE app_config
       SET onboarding_completed_at = COALESCE(onboarding_completed_at, ?)
       WHERE id = 1 AND last_mcp_seen_at IS NOT NULL AND EXISTS (SELECT 1 FROM event_subscriptions LIMIT 1)`,
    )
    .bind(new Date().toISOString())
    .run();
  schemaInitialized = true;
}

export async function getConfig(
  db: D1Database,
  encryptionKey?: string,
): Promise<AppConfig | null> {
  await ensureSchema(db);
  const row = await db
    .prepare(
      `SELECT password_hash, password_salt, session_secret, ping_token, mcp_token, sharing_mode, last_mcp_seen_at, onboarding_completed_at, push_webhook_url, push_webhook_key, created_at
       FROM app_config WHERE id = 1`,
    )
    .first<Record<string, string | null>>();
  if (!row) return null;
  const sessionSecret = row.session_secret!;
  const decryptWithFallback = async (stored: string | null | undefined): Promise<string | null> => {
    if (!stored) return null;
    if (encryptionKey) {
      const primary = await decryptSecret(encryptionKey, stored);
      if (primary != null) return primary;
    }
    return decryptSecret(sessionSecret, stored);
  };
  const [pushWebhookUrl, pushWebhookKey] = await Promise.all([
    decryptWithFallback(row.push_webhook_url),
    decryptWithFallback(row.push_webhook_key),
  ]);
  return {
    passwordHash: row.password_hash!,
    passwordSalt: row.password_salt!,
    sessionSecret,
    pingToken: row.ping_token!,
    mcpToken: row.mcp_token!,
    sharingMode: row.sharing_mode as SharingMode,
    lastMcpSeenAt: row.last_mcp_seen_at ?? null,
    onboardingCompletedAt: row.onboarding_completed_at ?? null,
    pushWebhookUrl,
    pushWebhookKey,
    createdAt: row.created_at!,
  };
}

export async function claimInstance(db: D1Database, passphrase: string): Promise<AppConfig> {
  await ensureSchema(db);
  const salt = randomToken(16);
  const passwordHash = await hashPassword(passphrase, salt);
  const sessionSecret = randomToken(32);
  const pingToken = randomToken(24);
  const mcpToken = randomToken(24);
  const createdAt = new Date().toISOString();

  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO app_config (id, password_hash, password_salt, session_secret, ping_token, mcp_token, sharing_mode, last_mcp_seen_at, onboarding_completed_at, push_webhook_url, push_webhook_key, created_at)
       VALUES (1, ?, ?, ?, ?, ?, 'normal', NULL, NULL, NULL, NULL, ?)`,
    )
    .bind(passwordHash, salt, sessionSecret, pingToken, mcpToken, createdAt)
    .run();

  if ((res.meta.changes ?? 0) === 0) {
    throw new AlreadyClaimedError();
  }

  return {
    passwordHash,
    passwordSalt: salt,
    sessionSecret,
    pingToken,
    mcpToken,
    sharingMode: "normal",
    lastMcpSeenAt: null,
    onboardingCompletedAt: null,
    pushWebhookUrl: null,
    pushWebhookKey: null,
    createdAt,
  };
}

export async function verifyPassphrase(config: AppConfig, passphrase: string): Promise<boolean> {
  const candidate = await hashPassword(passphrase, config.passwordSalt);
  return timingSafeEqualStr(candidate, config.passwordHash);
}

export async function setSharingMode(db: D1Database, mode: SharingMode): Promise<void> {
  await db.prepare(`UPDATE app_config SET sharing_mode = ? WHERE id = 1`).bind(mode).run();
}

export async function touchMcpSeen(db: D1Database): Promise<void> {
  await db
    .prepare(`UPDATE app_config SET last_mcp_seen_at = ? WHERE id = 1`)
    .bind(new Date().toISOString())
    .run();
}

export async function markOnboardingCompleted(db: D1Database): Promise<void> {
  await db
    .prepare(
      `UPDATE app_config SET onboarding_completed_at = COALESCE(onboarding_completed_at, ?) WHERE id = 1`,
    )
    .bind(new Date().toISOString())
    .run();
}

export async function rotateTokens(
  db: D1Database,
  which: "ping" | "mcp" | "both",
): Promise<{ pingToken: string; mcpToken: string }> {
  const config = await getConfig(db);
  if (!config) throw new Error("Instance not claimed");
  const pingToken = which === "ping" || which === "both" ? randomToken(24) : config.pingToken;
  const mcpToken = which === "mcp" || which === "both" ? randomToken(24) : config.mcpToken;
  await db
    .prepare(`UPDATE app_config SET ping_token = ?, mcp_token = ? WHERE id = 1`)
    .bind(pingToken, mcpToken)
    .run();
  if (which === "mcp" || which === "both") {
    await db.batch([
      db.prepare(`DELETE FROM oauth_tokens`),
      db.prepare(`DELETE FROM event_subscriptions`),
      db.prepare(
        `UPDATE app_config SET last_mcp_seen_at = NULL, push_webhook_url = NULL, push_webhook_key = NULL WHERE id = 1`,
      ),
    ]);
  }
  return { pingToken, mcpToken };
}

export async function savePushWebhook(
  db: D1Database,
  cipherSecret: string,
  opts: { url: string; key: string; watchVisits: boolean },
): Promise<void> {
  const nowIso = new Date().toISOString();
  const [encUrl, encKey] = await Promise.all([
    encryptSecret(cipherSecret, opts.url),
    encryptSecret(cipherSecret, opts.key),
  ]);

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE app_config
         SET push_webhook_url = ?, push_webhook_key = ?, onboarding_completed_at = COALESCE(onboarding_completed_at, ?)
         WHERE id = 1`,
      )
      .bind(encUrl, encKey, nowIso),
    db
      .prepare(
        `UPDATE event_subscriptions
         SET callback_url = '', secret = '', prev_secret = NULL, prev_secret_until = NULL, updated_at = ?
         WHERE delivery_mode = 'bearer_webhook'`,
      )
      .bind(nowIso),
  ];

  if (opts.watchVisits) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO event_subscriptions
             (id, principal, delivery_mode, event_name, arguments_json, callback_url, secret, prev_secret, prev_secret_until, refresh_before, geofence_json, state_version, created_at, updated_at)
           VALUES (?, 'push:webhook', 'bearer_webhook', 'location.visit', '{}', '', '', NULL, NULL, NULL, NULL, 0, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             updated_at = excluded.updated_at`,
        )
        .bind(PUSH_VISIT_SUBSCRIPTION_ID, nowIso, nowIso),
    );
  } else {
    stmts.push(
      db
        .prepare(`DELETE FROM event_subscriptions WHERE id = ? AND delivery_mode = 'bearer_webhook'`)
        .bind(PUSH_VISIT_SUBSCRIPTION_ID),
    );
  }

  await db.batch(stmts);
}

export async function setPushWebhookVisits(
  db: D1Database,
  watchVisits: boolean,
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  if (watchVisits) {
    const ins = await db
      .prepare(
        `INSERT OR IGNORE INTO event_subscriptions
           (id, principal, delivery_mode, event_name, arguments_json, callback_url, secret, prev_secret, prev_secret_until, refresh_before, geofence_json, state_version, created_at, updated_at)
         SELECT ?, 'push:webhook', 'bearer_webhook', 'location.visit', '{}', '', '', NULL, NULL, NULL, NULL, 0, ?, ?
         FROM app_config
         WHERE id = 1 AND push_webhook_url IS NOT NULL AND push_webhook_key IS NOT NULL`,
      )
      .bind(PUSH_VISIT_SUBSCRIPTION_ID, nowIso, nowIso)
      .run();
    if ((ins.meta.changes ?? 0) === 1) return true;
    const visitSub = await db
      .prepare(
        `SELECT 1 AS ok FROM event_subscriptions WHERE id = ? AND delivery_mode = 'bearer_webhook'`,
      )
      .bind(PUSH_VISIT_SUBSCRIPTION_ID)
      .first<{ ok: number }>();
    return visitSub != null;
  }
  const exists = await db
    .prepare(
      `SELECT 1 AS ok FROM app_config WHERE id = 1 AND push_webhook_url IS NOT NULL AND push_webhook_key IS NOT NULL`,
    )
    .first<{ ok: number }>();
  if (!exists) return false;
  await db
    .prepare(`DELETE FROM event_subscriptions WHERE id = ? AND delivery_mode = 'bearer_webhook'`)
    .bind(PUSH_VISIT_SUBSCRIPTION_ID)
    .run();
  return true;
}

export async function clearPushWebhook(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare(`UPDATE app_config SET push_webhook_url = NULL, push_webhook_key = NULL WHERE id = 1`),
    db.prepare(`DELETE FROM event_subscriptions WHERE delivery_mode = 'bearer_webhook'`),
  ]);
}

export async function listBearerGeofences(
  db: D1Database,
): Promise<Array<Extract<EventSubscription, { eventName: "location.geofence" }>>> {
  const { results } = await db
    .prepare(
      `SELECT * FROM event_subscriptions
       WHERE delivery_mode = 'bearer_webhook' AND event_name = 'location.geofence'
       ORDER BY created_at DESC`,
    )
    .all<Record<string, unknown>>();
  return results.map(mapSubscriptionRow) as Array<
    Extract<EventSubscription, { eventName: "location.geofence" }>
  >;
}

export async function deleteBearerGeofence(db: D1Database, id: string): Promise<boolean> {
  const res = await db
    .prepare(
      `DELETE FROM event_subscriptions
       WHERE id = ? AND delivery_mode = 'bearer_webhook' AND event_name = 'location.geofence'`,
    )
    .bind(id)
    .run();
  return (res.meta.changes ?? 0) === 1;
}

export const LOGIN_RATE_LIMIT = 10;
export const LOGIN_WINDOW_SEC = 15 * 60;
export const RETENTION_DAYS = 30;
const RETENTION_MS = RETENTION_DAYS * 24 * 3600 * 1000;

export function getClientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
}

export async function isRateLimited(
  db: D1Database,
  bucket: string,
  limit: number,
  windowSec: number,
  nowMs = Date.now(),
): Promise<{ limited: boolean; retryAfterSec: number }> {
  await ensureSchema(db);
  const windowMs = windowSec * 1000;
  const row = await db
    .prepare(`SELECT count, window_start_ms FROM rate_limits WHERE bucket = ?`)
    .bind(bucket)
    .first<{ count: number; window_start_ms: number }>();
  if (!row) return { limited: false, retryAfterSec: 0 };
  const windowStartMs = Number(row.window_start_ms);
  if (nowMs - windowStartMs >= windowMs) return { limited: false, retryAfterSec: 0 };
  if (Number(row.count) >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((windowStartMs + windowMs - nowMs) / 1000));
    return { limited: true, retryAfterSec };
  }
  return { limited: false, retryAfterSec: 0 };
}

export async function checkRateLimit(
  db: D1Database,
  bucket: string,
  limit: number,
  windowSec: number,
  nowMs = Date.now(),
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  await ensureSchema(db);
  const windowMs = windowSec * 1000;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, window_start_ms)
       VALUES (?, 1, ?)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE
           WHEN excluded.window_start_ms - rate_limits.window_start_ms >= ? THEN 1
           ELSE rate_limits.count + 1
         END,
         window_start_ms = CASE
           WHEN excluded.window_start_ms - rate_limits.window_start_ms >= ? THEN excluded.window_start_ms
           ELSE rate_limits.window_start_ms
         END
       RETURNING count, window_start_ms`,
    )
    .bind(bucket, nowMs, windowMs, windowMs)
    .first<{ count: number; window_start_ms: number }>();
  const count = Number(row?.count ?? 1);
  const windowStartMs = Number(row?.window_start_ms ?? nowMs);
  if (count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((windowStartMs + windowMs - nowMs) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function locationHistoryPruneStatements(
  db: D1Database,
  retentionCutoff: string,
  nowIso: string,
): D1PreparedStatement[] {
  return [
    db.prepare(`DELETE FROM pings WHERE received_at < ?`).bind(retentionCutoff),
    db.prepare(`DELETE FROM stops WHERE arrived_at < ? OR last_seen_at < ?`).bind(retentionCutoff, retentionCutoff),
    db.prepare(`DELETE FROM geocode_cache WHERE updated_at < ?`).bind(retentionCutoff),
    db
      .prepare(
        `UPDATE visit_state
         SET state_json = '{"status":"unknown"}', state_version = state_version + 1, updated_at = ?
         WHERE id = 1 AND updated_at < ? AND state_json != '{"status":"unknown"}'`,
      )
      .bind(nowIso, retentionCutoff),
  ];
}

export async function pruneExpiredData(db: D1Database, nowMs = Date.now()): Promise<void> {
  const retentionCutoff = new Date(nowMs - RETENTION_MS).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  const rateLimitCutoffMs = nowMs - 2 * 3600 * 1000;
  await db.batch([
    ...locationHistoryPruneStatements(db, retentionCutoff, nowIso),
    db.prepare(`DELETE FROM oauth_codes WHERE expires_at <= ?`).bind(nowIso),
    db.prepare(`DELETE FROM oauth_tokens WHERE expires_at <= ?`).bind(nowIso),
    db.prepare(`DELETE FROM verified_callbacks WHERE verified_until <= ?`).bind(nowIso),
    db.prepare(`DELETE FROM rate_limits WHERE window_start_ms < ?`).bind(rateLimitCutoffMs),
  ]);
}

export async function getLatestPing(db: D1Database): Promise<LocationSnapshot | null> {
  const row = await db
    .prepare(`SELECT * FROM pings ORDER BY recorded_at DESC, id DESC LIMIT 1`)
    .first<Record<string, unknown>>();
  return row ? mapPingRow(row) : null;
}

export async function insertPing(
  db: D1Database,
  ping: Omit<LocationSnapshot, "id">,
): Promise<LocationSnapshot> {
  const res = await db
    .prepare(
      `INSERT INTO pings (lat, lon, accuracy_m, speed_mps, battery_pct, motion, source, neighborhood, street, city, country, country_code, timezone, recorded_at, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      ping.lat,
      ping.lon,
      ping.accuracyM,
      ping.speedMps,
      ping.batteryPct,
      ping.motion,
      ping.source,
      ping.neighborhood,
      ping.street,
      ping.city,
      ping.country,
      ping.countryCode,
      ping.timezone,
      ping.recordedAt,
      ping.receivedAt,
    )
    .run();
  const nowMs = Date.now();
  const cutoff = new Date(nowMs - RETENTION_MS).toISOString();
  await db.batch(locationHistoryPruneStatements(db, cutoff, new Date(nowMs).toISOString()));
  return { ...ping, id: Number(res.meta.last_row_id) };
}

function mapPingRow(row: Record<string, unknown>): LocationSnapshot {
  return {
    id: Number(row.id),
    lat: Number(row.lat),
    lon: Number(row.lon),
    accuracyM: row.accuracy_m == null ? null : Number(row.accuracy_m),
    speedMps: row.speed_mps == null ? null : Number(row.speed_mps),
    batteryPct: row.battery_pct == null ? null : Number(row.battery_pct),
    motion: row.motion == null ? null : String(row.motion),
    source: String(row.source),
    neighborhood: row.neighborhood == null ? null : String(row.neighborhood),
    street: row.street == null ? null : String(row.street),
    city: row.city == null ? null : String(row.city),
    country: row.country == null ? null : String(row.country),
    countryCode: row.country_code == null ? null : String(row.country_code),
    timezone: row.timezone == null ? null : String(row.timezone),
    recordedAt: String(row.recorded_at),
    receivedAt: String(row.received_at),
  };
}

export async function getLatestStop(db: D1Database): Promise<StopRecord | null> {
  const row = await db
    .prepare(`SELECT * FROM stops ORDER BY last_seen_at DESC, id DESC LIMIT 1`)
    .first<Record<string, unknown>>();
  return row ? mapStopRow(row) : null;
}

export async function hasPhonePing(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS ok FROM pings WHERE source != 'browser' LIMIT 1`)
    .first<{ ok: number }>();
  return row != null;
}

export async function getCountryDayCounts(
  db: D1Database,
  days: number,
): Promise<Record<string, number>> {
  const nowMs = Date.now();
  const sinceMs = nowMs - days * 24 * 3600 * 1000;
  const since = new Date(sinceMs).toISOString();
  const { results } = await db
    .prepare(
      `SELECT country, arrived_at, last_seen_at
       FROM stops
       WHERE last_seen_at >= ? AND country IS NOT NULL`,
    )
    .bind(since)
    .all<{ country: string; arrived_at: string; last_seen_at: string }>();

  const dayMs = 24 * 3600 * 1000;
  const perCountry = new Map<string, Set<string>>();
  for (const r of results) {
    const startMs = Math.max(sinceMs, Date.parse(r.arrived_at));
    const endMs = Math.min(nowMs, Date.parse(r.last_seen_at));
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) continue;
    let bucket = perCountry.get(r.country);
    if (!bucket) {
      bucket = new Set<string>();
      perCountry.set(r.country, bucket);
    }
    const firstDayUtc = Math.floor(startMs / dayMs) * dayMs;
    const lastDayUtc = Math.floor(endMs / dayMs) * dayMs;
    for (let cursor = firstDayUtc; cursor <= lastDayUtc; cursor += dayMs) {
      bucket.add(new Date(cursor).toISOString().slice(0, 10));
    }
  }

  const out: Record<string, number> = {};
  for (const [country, dateSet] of perCountry.entries()) {
    out[country] = dateSet.size;
  }
  return out;
}

export async function listStops(db: D1Database, days: number, limit = 50): Promise<StopRecord[]> {
  const since = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
  const { results } = await db
    .prepare(`SELECT * FROM stops WHERE last_seen_at >= ? ORDER BY arrived_at DESC LIMIT ?`)
    .bind(since, limit)
    .all<Record<string, unknown>>();
  return results.map(mapStopRow);
}

function mapStopRow(row: Record<string, unknown>): StopRecord {
  return {
    id: Number(row.id),
    lat: Number(row.lat),
    lon: Number(row.lon),
    neighborhood: row.neighborhood == null ? null : String(row.neighborhood),
    street: row.street == null ? null : String(row.street),
    city: row.city == null ? null : String(row.city),
    country: row.country == null ? null : String(row.country),
    countryCode: row.country_code == null ? null : String(row.country_code),
    timezone: row.timezone == null ? null : String(row.timezone),
    arrivedAt: String(row.arrived_at),
    lastSeenAt: String(row.last_seen_at),
    pingCount: Number(row.ping_count),
  };
}

export async function getVisitState(
  db: D1Database,
): Promise<{ state: VisitState; version: number }> {
  const row = await db
    .prepare(`SELECT state_json, state_version FROM visit_state WHERE id = 1`)
    .first<{ state_json: string; state_version: number }>();
  if (!row) {
    return { state: { status: "unknown" }, version: 0 };
  }
  return {
    state: hydrateVisitState(JSON.parse(row.state_json)),
    version: Number(row.state_version),
  };
}

export async function commitVisitState(
  db: D1Database,
  expectedVersion: number,
  nextState: VisitState,
): Promise<boolean> {
  const now = new Date().toISOString();
  if (expectedVersion === 0) {
    const res = await db
      .prepare(
        `INSERT OR IGNORE INTO visit_state (id, state_json, state_version, updated_at)
         VALUES (1, ?, 1, ?)`,
      )
      .bind(JSON.stringify(nextState), now)
      .run();
    if ((res.meta.changes ?? 0) === 1) return true;
  }
  const res = await db
    .prepare(
      `UPDATE visit_state SET state_json = ?, state_version = state_version + 1, updated_at = ?
       WHERE id = 1 AND state_version = ?`,
    )
    .bind(JSON.stringify(nextState), now, expectedVersion)
    .run();
  return (res.meta.changes ?? 0) === 1;
}

export async function listActiveSubscriptions(db: D1Database): Promise<EventSubscription[]> {
  const now = new Date().toISOString();
  await db
    .prepare(`DELETE FROM event_subscriptions WHERE refresh_before IS NOT NULL AND refresh_before <= ?`)
    .bind(now)
    .run();
  const { results } = await db
    .prepare(`SELECT * FROM event_subscriptions ORDER BY created_at DESC`)
    .all<Record<string, unknown>>();
  return results.map(mapSubscriptionRow);
}

export async function getSubscriptionById(
  db: D1Database,
  id: string,
): Promise<EventSubscription | null> {
  const row = await db
    .prepare(`SELECT * FROM event_subscriptions WHERE id = ?`)
    .bind(id)
    .first<Record<string, unknown>>();
  return row ? mapSubscriptionRow(row) : null;
}

export async function deleteSubscriptionById(db: D1Database, id: string): Promise<boolean> {
  const res = await db.prepare(`DELETE FROM event_subscriptions WHERE id = ?`).bind(id).run();
  return (res.meta.changes ?? 0) === 1;
}

export async function commitGeofenceState(
  db: D1Database,
  subscriptionId: string,
  expectedVersion: number,
  nextGeofence: GeofenceTarget,
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE event_subscriptions
       SET geofence_json = ?, state_version = state_version + 1, updated_at = ?
       WHERE id = ? AND state_version = ?`,
    )
    .bind(JSON.stringify(nextGeofence), new Date().toISOString(), subscriptionId, expectedVersion)
    .run();
  return (res.meta.changes ?? 0) === 1;
}

function mapSubscriptionRow(r: Record<string, unknown>): EventSubscription {
  const base = {
    id: String(r.id),
    principal: String(r.principal),
    deliveryMode: (r.delivery_mode === "bearer_webhook" ? "bearer_webhook" : "mcp_webhook") as
      | "mcp_webhook"
      | "bearer_webhook",
    argumentsJson: String(r.arguments_json),
    callbackUrl: String(r.callback_url),
    secret: String(r.secret),
    prevSecret: r.prev_secret == null ? null : String(r.prev_secret),
    prevSecretUntil: r.prev_secret_until == null ? null : String(r.prev_secret_until),
    refreshBefore: r.refresh_before == null ? null : String(r.refresh_before),
    stateVersion: Number(r.state_version ?? 0),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
  if (r.event_name === "location.geofence") {
    if (r.geofence_json == null) {
      throw new Error(`Corrupt geofence subscription ${base.id}: missing geofence_json`);
    }
    return {
      ...base,
      eventName: "location.geofence",
      geofence: JSON.parse(String(r.geofence_json)) as GeofenceTarget,
    };
  }
  return { ...base, eventName: "location.visit" };
}

export async function consumeOAuthCode(
  db: D1Database,
  codeHash: string,
): Promise<{
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  scope: string;
  expires_at: string;
} | null> {
  const row = await db
    .prepare(
      `DELETE FROM oauth_codes WHERE code_hash = ?
       RETURNING client_id, redirect_uri, code_challenge, scope, expires_at`,
    )
    .bind(codeHash)
    .first<{
      client_id: string;
      redirect_uri: string;
      code_challenge: string;
      scope: string;
      expires_at: string;
    }>();
  return row ?? null;
}

export async function storeOAuthToken(
  db: D1Database,
  rawToken: string,
  tokenType: "access" | "refresh",
  clientId: string,
  scope: string,
  ttlSec: number,
): Promise<void> {
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSec * 1000).toISOString();
  await db
    .prepare(
      `INSERT INTO oauth_tokens (token_hash, token_type, client_id, scope, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(tokenHash, tokenType, clientId, scope, expiresAt, now.toISOString())
    .run();
}

export async function validateOAuthToken(
  db: D1Database,
  rawToken: string,
  tokenType: "access" | "refresh" = "access",
): Promise<{ clientId: string; scope: string } | null> {
  const tokenHash = await sha256Hex(rawToken);
  const row = await db
    .prepare(`SELECT client_id, scope, expires_at FROM oauth_tokens WHERE token_hash = ? AND token_type = ?`)
    .bind(tokenHash, tokenType)
    .first<{ client_id: string; scope: string; expires_at: string }>();
  if (!row) return null;
  if (row.expires_at <= new Date().toISOString()) {
    await db.prepare(`DELETE FROM oauth_tokens WHERE token_hash = ?`).bind(tokenHash).run();
    return null;
  }
  return { clientId: row.client_id, scope: row.scope };
}

export async function getCachedGeocode<T>(db: D1Database, cacheKey: string): Promise<T | null> {
  const row = await db
    .prepare(`SELECT payload_json FROM geocode_cache WHERE cache_key = ?`)
    .bind(cacheKey)
    .first<{ payload_json: string }>();
  return row ? (JSON.parse(row.payload_json) as T) : null;
}

export async function setCachedGeocode(
  db: D1Database,
  cacheKey: string,
  payload: unknown,
): Promise<void> {
  await db
    .prepare(`INSERT OR REPLACE INTO geocode_cache (cache_key, payload_json, updated_at) VALUES (?, ?, ?)`)
    .bind(cacheKey, JSON.stringify(payload), new Date().toISOString())
    .run();
}
