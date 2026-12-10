import {
  canonicalJson,
  decodeWebhookSecret,
  randomToken,
  sha256Hex,
  signStandardWebhook,
  timingSafeEqualStr,
} from "./crypto";
import {
  getConfig,
  getCurrentLocation,
  listActiveSubscriptions,
  markOnboardingCompleted,
} from "./db";
import { DISALLOWED_CONTROL_RE, forwardGeocode } from "./geocode";
import { DEFAULT_DWELL_MIN, haversineMeters } from "./state-machines";
import type { AppConfig, DomainEvent, Env, EventSubscription, GeofenceTarget, SharingMode } from "./types";

const COORDINATE_ONLY_RE =
  /^\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)\s*[,\s]\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)\s*$/;

const DEFAULT_SUB_TTL_MS = 7 * 24 * 3600 * 1000;
const MIN_SUB_TTL_MS = 5 * 60 * 1000;
const MAX_SUB_TTL_MS = 30 * 24 * 3600 * 1000;
const VERIFY_CACHE_MS = 24 * 3600 * 1000;
const SECRET_ROTATION_WINDOW_MS = 10 * 60 * 1000;
const MAX_EVENT_BYTES = 256 * 1024;
const MIN_GEOFENCE_RADIUS_M = 150;
const DEFAULT_GEOFENCE_RADIUS_M = 300;
const MAX_GEOFENCE_ADDRESS_LEN = 200;
const MAX_GEOFENCE_LABEL_LEN = 80;
const MAX_ACTIVE_GEOFENCES = 50;

export class McpEventError extends Error {
  constructor(
    public code: number,
    message: string,
    public data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

interface InternalEventDefinition {
  name: "location.visit" | "location.geofence";
  description: string;
  delivery: ["webhook"];
  inputSchema: Record<string, unknown>;
  payloadSchema: Record<string, unknown>;
  validateArgs: (args: Record<string, unknown>) => void;
  matchesEvent: (sub: EventSubscription, args: Record<string, unknown>, event: DomainEvent) => boolean;
}

const INTERNAL_EVENT_DEFINITIONS: InternalEventDefinition[] = [
  {
    name: "location.visit",
    description:
      "Silent ambient visit transitions. Fires once on 'arrived' after settling somewhere for min_dwell_minutes (default 10) or immediately on country change, once on 'departed' when leaving, and optionally rate-limited 'moving' updates when wandering >2 km. Treat as quiet background context—only notify the user if something genuinely needs their attention.",
    delivery: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {
        min_dwell_minutes: {
          type: "number",
          description: "Minutes settled before 'arrived' fires (default 10, range 1-60).",
        },
        country_only: {
          type: "boolean",
          description: "If true, fire only when the user arrives in a different country.",
        },
        include_moving: {
          type: "boolean",
          description: "If true, also send at most 1 quiet 'moving' update every ~25 min when moving >2 km.",
        },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        transition: { type: "string", enum: ["arrived", "departed", "moving"] },
        neighborhood: { type: ["string", "null"] },
        street: { type: ["string", "null"] },
        city: { type: ["string", "null"] },
        country: { type: ["string", "null"] },
        country_code: { type: ["string", "null"] },
        country_changed: { type: "boolean" },
        timezone: { type: ["string", "null"] },
        local_time: { type: ["string", "null"] },
        previous_city: { type: ["string", "null"] },
        previous_country: { type: ["string", "null"] },
        dwell_minutes: { type: "number" },
      },
      required: ["transition", "country_changed", "dwell_minutes"],
      additionalProperties: false,
    },
    validateArgs(args) {
      if (
        args.min_dwell_minutes !== undefined &&
        (typeof args.min_dwell_minutes !== "number" ||
          !Number.isFinite(args.min_dwell_minutes) ||
          args.min_dwell_minutes < 1 ||
          args.min_dwell_minutes > 60)
      ) {
        throw new McpEventError(-32602, "min_dwell_minutes must be a number between 1 and 60");
      }
      if (args.country_only !== undefined && typeof args.country_only !== "boolean") {
        throw new McpEventError(-32602, "country_only must be a boolean");
      }
      if (args.include_moving !== undefined && typeof args.include_moving !== "boolean") {
        throw new McpEventError(-32602, "include_moving must be a boolean");
      }
    },
    matchesEvent(_sub, args, event) {
      if (args.country_only === true && event.data.country_changed !== true) {
        return false;
      }
      if (event.data.transition === "moving" && args.include_moving !== true) {
        return false;
      }
      if (event.data.transition === "arrived" && event.data.country_changed !== true) {
        const subDwell =
          typeof args.min_dwell_minutes === "number" ? args.min_dwell_minutes : DEFAULT_DWELL_MIN;
        const dwell = typeof event.data.dwell_minutes === "number" ? event.data.dwell_minutes : 0;
        const prevNotified = event.prevNotifiedDwellMin ?? 0;
        return subDwell > prevNotified && subDwell <= dwell;
      }
      return true;
    },
  },
  {
    name: "location.geofence",
    description:
      "Instant block-level proximity trigger around an address—the subscription itself is the geofence (no separate watch tool needed; unsubscribing removes it). Use ~300m for walking errands (parcel lockers, shops) and ~1000m for driving or airports.",
    delivery: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description: "Street address or place to watch (e.g. '42 Rue Oberkampf, Paris').",
        },
        on: {
          type: "string",
          enum: ["enter", "leave"],
          description: "Trigger when entering or leaving the radius.",
        },
        radius_m: {
          type: "number",
          description: "Radius in meters (default 300, minimum 150).",
        },
        label: {
          type: "string",
          description: "Optional short label shown in the event and on the user's dashboard.",
        },
      },
      required: ["address", "on"],
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        event: { type: "string", enum: ["entered", "left"] },
        label: { type: "string" },
        address: { type: "string" },
        distance_m: { type: "number" },
        city: { type: ["string", "null"] },
        country: { type: ["string", "null"] },
        timezone: { type: ["string", "null"] },
        local_time: { type: ["string", "null"] },
      },
      required: ["event", "label", "address", "distance_m"],
      additionalProperties: false,
    },
    validateArgs(args) {
      if (typeof args.address !== "string" || args.address.trim() === "") {
        throw new McpEventError(-32602, "address is required and must be a non-empty string");
      }
      const trimmedAddress = args.address.trim();
      if (trimmedAddress.length > MAX_GEOFENCE_ADDRESS_LEN || DISALLOWED_CONTROL_RE.test(trimmedAddress)) {
        throw new McpEventError(
          -32602,
          `address must be single-line plain text up to ${MAX_GEOFENCE_ADDRESS_LEN} characters`,
        );
      }
      if (COORDINATE_ONLY_RE.test(trimmedAddress)) {
        throw new McpEventError(
          -32602,
          "address must be a street address or place name, not raw coordinates",
        );
      }
      if (args.on !== "enter" && args.on !== "leave") {
        throw new McpEventError(-32602, "on must be 'enter' or 'leave'");
      }
      if (
        args.radius_m !== undefined &&
        (typeof args.radius_m !== "number" ||
          !Number.isFinite(args.radius_m) ||
          args.radius_m < MIN_GEOFENCE_RADIUS_M)
      ) {
        throw new McpEventError(
          -32602,
          `radius_m must be at least ${MIN_GEOFENCE_RADIUS_M}`,
        );
      }
      if (args.label !== undefined) {
        if (typeof args.label !== "string") {
          throw new McpEventError(-32602, "label must be a string");
        }
        const trimmedLabel = args.label.trim();
        if (trimmedLabel.length > MAX_GEOFENCE_LABEL_LEN || DISALLOWED_CONTROL_RE.test(trimmedLabel)) {
          throw new McpEventError(
            -32602,
            `label must be single-line plain text up to ${MAX_GEOFENCE_LABEL_LEN} characters`,
          );
        }
      }
    },
    matchesEvent(sub, _args, event) {
      return event.targetSubscriptionId === sub.id;
    },
  },
];

const EVENT_MAP = new Map<string, InternalEventDefinition>(
  INTERNAL_EVENT_DEFINITIONS.map((d) => [d.name, d]),
);

export const GEOFENCE_INPUT_SCHEMA = INTERNAL_EVENT_DEFINITIONS.find(
  (d) => d.name === "location.geofence",
)!.inputSchema;

export const EVENT_DEFINITIONS = INTERNAL_EVENT_DEFINITIONS.map(
  ({ name, description, delivery, inputSchema, payloadSchema }) => ({
    name,
    description,
    delivery,
    inputSchema,
    payloadSchema,
  }),
);

function isDisallowedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower === "::"
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return true;
    }
  }
  if (
    lower.includes(":") &&
    (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80"))
  ) {
    return true;
  }
  return false;
}

export function validateCallbackUrl(rawUrl: string, allowTestHttp: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new McpEventError(-32602, "Invalid callback URL");
  }
  const schemeOk =
    parsed.protocol === "https:" || (allowTestHttp && parsed.protocol === "http:");
  if (!schemeOk || !parsed.hostname || parsed.username || parsed.password || parsed.hash) {
    throw new McpEventError(-32015, "CallbackEndpointError", { reason: "invalid_url" });
  }
  if (!allowTestHttp && isDisallowedHost(parsed.hostname)) {
    throw new McpEventError(-32015, "CallbackEndpointError", { reason: "blocked_host" });
  }
  return parsed;
}

function parseEventArguments(
  def: InternalEventDefinition,
  rawArgs: unknown,
): Record<string, unknown> {
  if (rawArgs == null) {
    def.validateArgs({});
    return {};
  }
  if (typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    throw new McpEventError(-32602, "Event arguments must be an object");
  }
  const args = rawArgs as Record<string, unknown>;
  const allowed = Object.keys((def.inputSchema.properties as Record<string, unknown>) ?? {});
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(args)) {
    if (!allowed.includes(key)) {
      throw new McpEventError(-32602, `Unknown event filter argument: ${key}`);
    }
    if (val !== undefined) clean[key] = val;
  }
  def.validateArgs(clean);
  return clean;
}

export async function deriveSubscriptionId(
  principal: string,
  callbackUrl: string,
  eventName: string,
  args: Record<string, unknown>,
): Promise<string> {
  const hash = await sha256Hex(canonicalJson([principal, callbackUrl, eventName, args]));
  return `sub_${hash.slice(0, 24)}`;
}

async function postBearerWebhook(opts: {
  url: string;
  key: string;
  body: string;
  timeoutMs: number;
}): Promise<Response> {
  return fetch(opts.url, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(opts.timeoutMs),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.key}`,
    },
    body: opts.body,
  });
}

export async function sendBearerWebhookTest(
  env: Env,
  rawUrl: string,
  key: string,
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const allowTestHttp = env.ALLOW_TEST_WEBHOOK_HTTP === "1";
  let parsedUrl: string;
  try {
    parsedUrl = validateCallbackUrl(rawUrl, allowTestHttp).toString();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid webhook URL" };
  }
  const body = JSON.stringify({
    eventId: `evt_test_${randomToken(10)}`,
    name: "location.test",
    timestamp: new Date().toISOString(),
    data: { message: "Test ping from Whereabouts" },
  });
  try {
    const res = await postBearerWebhook({ url: parsedUrl, key, body, timeoutMs: 8_000 });
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, status: res.status, error: "Redirects are not allowed" };
    }
    return { ok: res.ok, status: res.status, ...(res.ok ? {} : { error: `HTTP ${res.status}` }) };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return { ok: false, error: isTimeout ? "Request timed out" : "Network error" };
  }
}

async function resolveNewGeofence(
  env: Env,
  args: Record<string, unknown>,
): Promise<GeofenceTarget> {
  const address = String(args.address).trim();
  const resolved = await forwardGeocode(env, address);
  if (!resolved) {
    throw new McpEventError(-32602, `Could not geocode address: ${address}`);
  }
  const radiusM =
    typeof args.radius_m === "number" ? args.radius_m : DEFAULT_GEOFENCE_RADIUS_M;
  const latest = await getCurrentLocation(env.DB);
  const isInside =
    latest != null && haversineMeters(latest.lat, latest.lon, resolved.lat, resolved.lon) <= radiusM;
  return {
    address,
    label: typeof args.label === "string" && args.label.trim() ? args.label.trim() : null,
    lat: resolved.lat,
    lon: resolved.lon,
    radiusM,
    on: args.on as "enter" | "leave",
    state: isInside ? { status: "inside" } : { status: "outside" },
  };
}

export async function createBearerGeofence(
  env: Env,
  rawArgs: unknown,
): Promise<{
  id: string;
  address: string;
  label: string | null;
  on: "enter" | "leave";
  radius_m: number;
  state?: "inside" | "outside";
  active_in_current_mode?: boolean;
}> {
  const config = await getConfig(env.DB, env.ENCRYPTION_KEY);
  if (!config?.pushWebhookUrl || !config.pushWebhookKey) {
    throw new McpEventError(
      -32602,
      "Push webhook is not configured. Add your Grok Bot webhook URL and Bearer key on /setup first.",
    );
  }
  const def = EVENT_MAP.get("location.geofence")!;
  const args = parseEventArguments(def, rawArgs);
  const allowTestHttp = env.ALLOW_TEST_WEBHOOK_HTTP === "1";
  validateCallbackUrl(config.pushWebhookUrl, allowTestHttp);
  const hash = await sha256Hex(canonicalJson(["push:webhook", "location.geofence", args]));
  const id = `push_geo_${hash.slice(0, 20)}`;

  const formatWithLiveMode = async (gf: GeofenceTarget) => {
    const modeRow = await env.DB.prepare(`SELECT sharing_mode FROM app_config WHERE id = 1`).first<{
      sharing_mode: SharingMode;
    }>();
    const liveMode: SharingMode = modeRow?.sharing_mode ?? "paused";
    return {
      id,
      address: gf.address,
      label: gf.label,
      on: gf.on,
      radius_m: gf.radiusM,
      ...(liveMode === "normal"
        ? { state: gf.state.status }
        : { active_in_current_mode: false }),
    };
  };

  const existing = await env.DB.prepare(
    `SELECT geofence_json FROM event_subscriptions WHERE id = ? AND delivery_mode = 'bearer_webhook'`,
  )
    .bind(id)
    .first<{ geofence_json: string | null }>();
  if (existing?.geofence_json) {
    return formatWithLiveMode(JSON.parse(existing.geofence_json) as GeofenceTarget);
  }

  const geofence = await resolveNewGeofence(env, args);
  const nowIso = new Date().toISOString();

  const insertRes = await env.DB.prepare(
    `INSERT OR IGNORE INTO event_subscriptions
       (id, principal, delivery_mode, event_name, arguments_json, callback_url, secret, prev_secret, prev_secret_until, refresh_before, geofence_json, state_version, created_at, updated_at)
     SELECT ?, 'push:webhook', 'bearer_webhook', 'location.geofence', ?, '', '', NULL, NULL, NULL, ?, 0, ?, ?
     FROM app_config
     WHERE id = 1
       AND push_webhook_url IS NOT NULL
       AND push_webhook_key IS NOT NULL
       AND (
         SELECT COUNT(*) FROM event_subscriptions
         WHERE event_name = 'location.geofence'
           AND (refresh_before IS NULL OR refresh_before > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ) < ?`,
  )
    .bind(id, canonicalJson(args), JSON.stringify(geofence), nowIso, nowIso, MAX_ACTIVE_GEOFENCES)
    .run();

  if ((insertRes.meta.changes ?? 0) === 0) {
    const raced = await env.DB.prepare(
      `SELECT geofence_json FROM event_subscriptions WHERE id = ? AND delivery_mode = 'bearer_webhook'`,
    )
      .bind(id)
      .first<{ geofence_json: string | null }>();
    if (raced?.geofence_json) {
      return formatWithLiveMode(JSON.parse(raced.geofence_json) as GeofenceTarget);
    }
    const stillConfigured = await env.DB.prepare(
      `SELECT 1 AS ok FROM app_config WHERE id = 1 AND push_webhook_url IS NOT NULL AND push_webhook_key IS NOT NULL`,
    ).first<{ ok: number }>();
    if (!stillConfigured) {
      throw new McpEventError(
        -32602,
        "Push webhook was removed before the place reminder could be saved.",
      );
    }
    throw new McpEventError(
      -32602,
      `Maximum of ${MAX_ACTIVE_GEOFENCES} active watched places reached`,
    );
  }

  await markOnboardingCompleted(env.DB);
  return formatWithLiveMode(geofence);
}

async function postSignedWebhook(opts: {
  url: string;
  subscriptionId: string;
  secrets: string[];
  webhookId: string;
  body: string;
  timeoutMs: number;
}): Promise<Response> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await signStandardWebhook(opts.secrets, opts.webhookId, timestamp, opts.body);
  return fetch(opts.url, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(opts.timeoutMs),
    headers: {
      "Content-Type": "application/json",
      "webhook-id": opts.webhookId,
      "webhook-timestamp": timestamp,
      "webhook-signature": signature,
      "X-MCP-Subscription-Id": opts.subscriptionId,
    },
    body: opts.body,
  });
}

async function verifyCallbackEndpoint(
  env: Env,
  principal: string,
  subscriptionId: string,
  callbackUrl: string,
  secret: string,
): Promise<void> {
  const cacheKey = await sha256Hex(`${principal}|${callbackUrl}|${secret}`);
  const nowIso = new Date().toISOString();
  const cached = await env.DB.prepare(
    `SELECT verified_until FROM verified_callbacks WHERE cache_key = ?`,
  )
    .bind(cacheKey)
    .first<{ verified_until: string }>();

  if (cached && cached.verified_until > nowIso) {
    return;
  }

  const challenge = randomToken(24);
  const body = JSON.stringify({ type: "verification", challenge });

  let response: Response;
  try {
    response = await postSignedWebhook({
      url: callbackUrl,
      subscriptionId,
      secrets: [secret],
      webhookId: `msg_verify_${randomToken(10)}`,
      body,
      timeoutMs: 8_000,
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    throw new McpEventError(-32015, "CallbackEndpointError", {
      reason: isTimeout ? "timeout" : "network_error",
    });
  }

  if (response.status >= 300 && response.status < 400) {
    throw new McpEventError(-32015, "CallbackEndpointError", {
      reason: "redirect_not_allowed",
      status: response.status,
    });
  }
  if (!response.ok) {
    throw new McpEventError(-32015, "CallbackEndpointError", {
      reason: "http_error",
      status: response.status,
    });
  }

  let parsed: { challenge?: unknown } | null = null;
  try {
    parsed = (await response.json()) as { challenge?: unknown };
  } catch {
    throw new McpEventError(-32015, "CallbackEndpointError", { reason: "invalid_json" });
  }

  if (
    typeof parsed?.challenge !== "string" ||
    !(await timingSafeEqualStr(parsed.challenge, challenge))
  ) {
    throw new McpEventError(-32015, "CallbackEndpointError", { reason: "challenge_failed" });
  }

  const verifiedUntil = new Date(Date.now() + VERIFY_CACHE_MS).toISOString();
  await env.DB.prepare(
    `INSERT OR REPLACE INTO verified_callbacks (cache_key, verified_until) VALUES (?, ?)`,
  )
    .bind(cacheKey, verifiedUntil)
    .run();
}

export async function handleEventsSubscribe(
  env: Env,
  principal: string,
  params: Record<string, unknown>,
): Promise<{ id: string; refreshBefore: string | null; cursor: null; truncated: false }> {
  const name = params.name;
  if (typeof name !== "string") {
    throw new McpEventError(-32602, "Event name is required");
  }
  const def = EVENT_MAP.get(name);
  if (!def) {
    throw new McpEventError(-32602, `Unknown event: ${name}`);
  }
  const args = parseEventArguments(def, params.arguments);
  const delivery = params.delivery as Record<string, unknown> | undefined;
  if (!delivery || delivery.mode !== "webhook") {
    throw new McpEventError(-32602, "Only webhook delivery mode is supported");
  }
  if (typeof delivery.url !== "string" || typeof delivery.secret !== "string") {
    throw new McpEventError(-32602, "delivery.url and delivery.secret are required");
  }
  if (!decodeWebhookSecret(delivery.secret)) {
    throw new McpEventError(
      -32602,
      "delivery.secret must be a whsec_ base64 key decoding to 24-64 bytes",
    );
  }

  const allowTestHttp = env.ALLOW_TEST_WEBHOOK_HTTP === "1";
  const callbackUrl = validateCallbackUrl(delivery.url, allowTestHttp).toString();
  const id = await deriveSubscriptionId(principal, callbackUrl, def.name, args);

  await env.DB.prepare(
    `DELETE FROM event_subscriptions
     WHERE refresh_before IS NOT NULL AND refresh_before <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run();

  const existing = await env.DB.prepare(
    `SELECT secret, geofence_json FROM event_subscriptions WHERE id = ?`,
  )
    .bind(id)
    .first<{ secret: string; geofence_json: string | null }>();

  let newGeofence: GeofenceTarget | null = null;
  if (def.name === "location.geofence" && !existing?.geofence_json) {
    newGeofence = await resolveNewGeofence(env, args);
  }

  await verifyCallbackEndpoint(env, principal, id, callbackUrl, delivery.secret);

  let refreshBefore: string | null;
  if (params.ttlMs === null) {
    refreshBefore = null;
  } else if (typeof params.ttlMs === "number" && Number.isFinite(params.ttlMs)) {
    const grantedMs = Math.max(MIN_SUB_TTL_MS, Math.min(MAX_SUB_TTL_MS, params.ttlMs));
    refreshBefore = new Date(Date.now() + grantedMs).toISOString();
  } else {
    refreshBefore = new Date(Date.now() + DEFAULT_SUB_TTL_MS).toISOString();
  }

  const nowIso = new Date().toISOString();
  let prevSecret: string | null = null;
  let prevSecretUntil: string | null = null;
  if (existing && existing.secret !== delivery.secret) {
    prevSecret = existing.secret;
    prevSecretUntil = new Date(Date.now() + SECRET_ROTATION_WINDOW_MS).toISOString();
  }

  if (existing) {

    const updateRes = await env.DB.prepare(
      `UPDATE event_subscriptions
       SET secret = ?, prev_secret = ?, prev_secret_until = ?, refresh_before = ?,
           geofence_json = COALESCE(geofence_json, ?), updated_at = ?
       WHERE id = ? AND (refresh_before IS NULL OR refresh_before > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    )
      .bind(
        delivery.secret,
        prevSecret,
        prevSecretUntil,
        refreshBefore,
        newGeofence ? JSON.stringify(newGeofence) : null,
        nowIso,
        id,
      )
      .run();
    if ((updateRes.meta.changes ?? 0) === 0) {
      throw new McpEventError(-32015, "Subscription was revoked during refresh", {
        reason: "subscription_revoked",
      });
    }
    return { id, refreshBefore, cursor: null, truncated: false };
  }

  if (def.name === "location.geofence" && !newGeofence) {
    throw new McpEventError(-32603, "Geofence target could not be resolved");
  }

  if (def.name === "location.geofence") {
    const insRes = await env.DB.prepare(
      `INSERT OR IGNORE INTO event_subscriptions
         (id, principal, event_name, arguments_json, callback_url, secret, prev_secret, prev_secret_until, refresh_before, geofence_json, state_version, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?
       WHERE (
         SELECT COUNT(*) FROM event_subscriptions
         WHERE event_name = 'location.geofence'
           AND (refresh_before IS NULL OR refresh_before > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ) < ?`,
    )
      .bind(
        id,
        principal,
        def.name,
        canonicalJson(args),
        callbackUrl,
        delivery.secret,
        prevSecret,
        prevSecretUntil,
        refreshBefore,
        JSON.stringify(newGeofence),
        nowIso,
        nowIso,
        MAX_ACTIVE_GEOFENCES,
      )
      .run();

    if ((insRes.meta.changes ?? 0) === 0) {
      const updRace = await env.DB.prepare(
        `UPDATE event_subscriptions
         SET secret = ?, prev_secret = ?, prev_secret_until = ?, refresh_before = ?, updated_at = ?
         WHERE id = ? AND (refresh_before IS NULL OR refresh_before > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
      )
        .bind(delivery.secret, prevSecret, prevSecretUntil, refreshBefore, nowIso, id)
        .run();
      if ((updRace.meta.changes ?? 0) === 0) {
        throw new McpEventError(
          -32602,
          `Maximum of ${MAX_ACTIVE_GEOFENCES} active watched places reached`,
        );
      }
    }
  } else {
    await env.DB.prepare(
      `INSERT INTO event_subscriptions
         (id, principal, event_name, arguments_json, callback_url, secret, prev_secret, prev_secret_until, refresh_before, geofence_json, state_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         secret = excluded.secret,
         prev_secret = excluded.prev_secret,
         prev_secret_until = excluded.prev_secret_until,
         refresh_before = excluded.refresh_before,
         updated_at = excluded.updated_at`,
    )
      .bind(
        id,
        principal,
        def.name,
        canonicalJson(args),
        callbackUrl,
        delivery.secret,
        prevSecret,
        prevSecretUntil,
        refreshBefore,
        null,
        nowIso,
        nowIso,
      )
      .run();
  }

  await markOnboardingCompleted(env.DB);
  return { id, refreshBefore, cursor: null, truncated: false };
}

export async function handleEventsUnsubscribe(
  env: Env,
  principal: string,
  params: Record<string, unknown>,
): Promise<Record<string, never>> {
  const name = params.name;
  const delivery = params.delivery as Record<string, unknown> | undefined;
  if (typeof name !== "string" || !delivery || typeof delivery.url !== "string") {
    throw new McpEventError(-32602, "name and delivery.url are required");
  }
  const def = EVENT_MAP.get(name);
  const args = def
    ? parseEventArguments(def, params.arguments)
    : ((params.arguments as Record<string, unknown>) ?? {});
  const allowTestHttp = env.ALLOW_TEST_WEBHOOK_HTTP === "1";
  const callbackUrl = validateCallbackUrl(delivery.url, allowTestHttp).toString();
  const id = await deriveSubscriptionId(principal, callbackUrl, name, args);

  await env.DB.prepare(`DELETE FROM event_subscriptions WHERE id = ? AND principal = ?`)
    .bind(id, principal)
    .run();

  return {};
}

function subscriptionMatchesEvent(sub: EventSubscription, event: DomainEvent): boolean {
  if (sub.eventName !== event.name) return false;
  const def = EVENT_MAP.get(event.name);
  if (!def) return false;
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(sub.argumentsJson) as Record<string, unknown>;
  } catch {
    return false;
  }
  return def.matchesEvent(sub, args, event);
}

async function deliverSingleEvent(
  env: Env,
  sub: EventSubscription,
  event: DomainEvent,
  config: AppConfig,
): Promise<boolean> {
  const allowTestHttp = env.ALLOW_TEST_WEBHOOK_HTTP === "1";
  const targetUrl =
    sub.deliveryMode === "bearer_webhook" ? config.pushWebhookUrl : sub.callbackUrl;
  const bearerKey = sub.deliveryMode === "bearer_webhook" ? config.pushWebhookKey : null;
  if (!targetUrl || (sub.deliveryMode === "bearer_webhook" && !bearerKey)) {
    return false;
  }
  validateCallbackUrl(targetUrl, allowTestHttp);

  const body =
    sub.deliveryMode === "bearer_webhook"
      ? JSON.stringify({
          eventId: event.eventId,
          name: event.name,
          timestamp: event.timestamp,
          data: event.data,
        })
      : JSON.stringify({
          eventId: event.eventId,
          name: event.name,
          timestamp: event.timestamp,
          data: event.data,
          cursor: null,
        });
  if (new TextEncoder().encode(body).byteLength > MAX_EVENT_BYTES) {
    return false;
  }

  const secrets = [sub.secret];
  if (sub.prevSecret && sub.prevSecretUntil && sub.prevSecretUntil > new Date().toISOString()) {
    secrets.push(sub.prevSecret);
  }

  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res =
        sub.deliveryMode === "bearer_webhook"
          ? await postBearerWebhook({
              url: targetUrl,
              key: bearerKey!,
              body,
              timeoutMs: 10_000,
            })
          : await postSignedWebhook({
              url: targetUrl,
              subscriptionId: sub.id,
              secrets,
              webhookId: event.eventId,
              body,
              timeoutMs: 10_000,
            });
      if (res.status >= 300 && res.status < 400) return false;
      if (res.ok) return true;
      if (res.status === 410) {
        await env.DB.prepare(`DELETE FROM event_subscriptions WHERE id = ?`).bind(sub.id).run();
        return false;
      }
      if (res.status === 413 || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        return false;
      }
    } catch {
    }
    if (attempt < maxAttempts - 1) {
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  return false;
}

export async function dispatchEvents(env: Env, events: DomainEvent[]): Promise<number> {
  if (events.length === 0) return 0;
  const config = await getConfig(env.DB, env.ENCRYPTION_KEY);
  if (!config || config.sharingMode === "paused") return 0;

  const subs = await listActiveSubscriptions(env.DB);
  if (subs.length === 0) return 0;

  const tasks: Promise<boolean>[] = [];
  for (const event of events) {
    if (config.sharingMode === "coarse" && event.name === "location.geofence") {
      continue;
    }
    const cleanEvent: DomainEvent =
      config.sharingMode === "coarse"
        ? { ...event, data: { ...event.data, neighborhood: null, street: null } }
        : event;

    for (const sub of subs) {
      if (subscriptionMatchesEvent(sub, cleanEvent)) {
        tasks.push(deliverSingleEvent(env, sub, cleanEvent, config));
      }
    }
  }

  const results = await Promise.allSettled(tasks);
  return results.filter((r) => r.status === "fulfilled" && r.value).length;
}
