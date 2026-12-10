import { randomToken } from "./crypto";
import {
  commitGeofenceState,
  commitVisitState,
  getCurrentLocation,
  getSharingMode,
  getSubscriptionById,
  getVisitState,
  listActiveSubscriptions,
  saveCurrentLocation,
} from "./db";
import {
  formatLocalTime,
  isValidCoord,
  isValidTimeZone,
  reverseGeocode,
  sanitizeSingleLine,
} from "./geocode";
import {
  DEFAULT_DWELL_MIN,
  haversineMeters,
  transitionGeofence,
  transitionVisit,
  type VisitEmittedTransition,
  type VisitInput,
} from "./state-machines";
import type { DomainEvent, Env, LocationSnapshot, NormalizedPing, SharingMode } from "./types";

const ALLOWED_MOTIONS = new Set([
  "stationary",
  "still",
  "walking",
  "on_foot",
  "running",
  "cycling",
  "on_bicycle",
  "driving",
  "in_vehicle",
  "moving",
  "unknown",
]);

function asFiniteNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function asMotion(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const normalized = v.trim().toLowerCase();
  return ALLOWED_MOTIONS.has(normalized) ? normalized : null;
}

function asTimeZone(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  return isValidTimeZone(trimmed) ? trimmed : null;
}

function parseTimestamp(v: unknown): string {
  const nowMs = Date.now();
  const clamp = (ms: number) => new Date(Math.min(ms, nowMs)).toISOString();
  if (typeof v === "number" && Number.isFinite(v)) {
    const ms = v > 1e12 ? v : v * 1000;
    return clamp(ms);
  }
  if (typeof v === "string" && v.trim() !== "") {
    const asNum = Number(v);
    if (Number.isFinite(asNum)) {
      const ms = asNum > 1e12 ? asNum : asNum * 1000;
      return clamp(ms);
    }
    const parsed = Date.parse(v);
    if (Number.isFinite(parsed)) return clamp(parsed);
  }
  return new Date(nowMs).toISOString();
}

export function parsePingPayload(
  body: unknown,
  url: URL,
  formParams?: URLSearchParams | null,
): { ping: NormalizedPing | null; responseBody?: unknown } {
  const getParam = (k: string) => formParams?.get(k) ?? url.searchParams.get(k);

  if (getParam("lat") != null && getParam("lon") != null) {
    const lat = asFiniteNumber(getParam("lat"));
    const lon = asFiniteNumber(getParam("lon"));
    if (lat != null && lon != null && isValidCoord(lat, lon)) {
      return {
        ping: {
          lat,
          lon,
          accuracyM: asFiniteNumber(getParam("accuracy")),
          speedMps: asFiniteNumber(getParam("speed")),
          batteryPct: asFiniteNumber(getParam("batt")),
          motion: asMotion(getParam("activity")),
          source: "traccar",
          recordedAt: parseTimestamp(getParam("timestamp")),
          timezoneHint: asTimeZone(getParam("timezone")),
        },
      };
    }
  }

  if (!body || typeof body !== "object") {
    return { ping: null };
  }
  const obj = body as Record<string, unknown>;

  if (obj.location && typeof obj.location === "object") {
    const loc = obj.location as Record<string, unknown>;
    const coords = (loc.coords ?? {}) as Record<string, unknown>;
    const batt = (loc.battery ?? {}) as Record<string, unknown>;
    const act = (loc.activity ?? {}) as Record<string, unknown>;
    const lat = asFiniteNumber(coords.latitude);
    const lon = asFiniteNumber(coords.longitude);
    if (lat != null && lon != null && isValidCoord(lat, lon)) {
      const battLevel = asFiniteNumber(batt.level);
      return {
        ping: {
          lat,
          lon,
          accuracyM: asFiniteNumber(coords.accuracy),
          speedMps: asFiniteNumber(coords.speed),
          batteryPct:
            battLevel == null ? null : battLevel <= 1 ? Math.round(battLevel * 100) : battLevel,
          motion: asMotion(act.type),
          source: "traccar",
          recordedAt: parseTimestamp(loc.timestamp),
          timezoneHint: null,
        },
      };
    }
  }

  if (Array.isArray(obj.locations) && obj.locations.length > 0) {
    const last = obj.locations[obj.locations.length - 1] as Record<string, unknown>;
    const geom = last?.geometry as { coordinates?: unknown[] } | undefined;
    const props = (last?.properties ?? {}) as Record<string, unknown>;
    const lon = asFiniteNumber(geom?.coordinates?.[0]);
    const lat = asFiniteNumber(geom?.coordinates?.[1]);
    if (lat != null && lon != null && isValidCoord(lat, lon)) {
      const battRaw = asFiniteNumber(props.battery_level);
      const motionList = Array.isArray(props.motion) ? props.motion : [];
      return {
        ping: {
          lat,
          lon,
          accuracyM: asFiniteNumber(props.horizontal_accuracy),
          speedMps: asFiniteNumber(props.speed),
          batteryPct: battRaw == null ? null : battRaw <= 1 ? Math.round(battRaw * 100) : battRaw,
          motion: asMotion(motionList[0]),
          source: "overland",
          recordedAt: parseTimestamp(props.timestamp),
          timezoneHint: null,
        },
        responseBody: { result: "ok" },
      };
    }
  }

  if (typeof obj._type === "string") {
    if (obj._type !== "location" && obj._type !== "transition") {
      return { ping: null, responseBody: [] };
    }
    const lat = asFiniteNumber(obj.lat);
    const lon = asFiniteNumber(obj.lon);
    if (lat == null || lon == null || !isValidCoord(lat, lon)) {
      return { ping: null, responseBody: [] };
    }
    const velKmh = asFiniteNumber(obj.vel);
    const motion = typeof obj.vel === "number" && obj.vel > 15 ? "moving" : null;
    return {
      ping: {
        lat,
        lon,
        accuracyM: asFiniteNumber(obj.acc),
        speedMps: velKmh == null ? null : Number((velKmh / 3.6).toFixed(2)),
        batteryPct: asFiniteNumber(obj.batt),
        motion,
        source: "owntracks",
        recordedAt: parseTimestamp(obj.tst),
        timezoneHint: null,
      },
      responseBody: [],
    };
  }

  const lat = asFiniteNumber(obj.lat ?? obj.latitude);
  const lon = asFiniteNumber(obj.lon ?? obj.lng ?? obj.longitude);
  if (lat != null && lon != null && isValidCoord(lat, lon)) {
    return {
      ping: {
        lat,
        lon,
        accuracyM: asFiniteNumber(obj.accuracy ?? obj.accuracy_m),
        speedMps: asFiniteNumber(obj.speed ?? obj.speed_mps),
        batteryPct: asFiniteNumber(obj.battery ?? obj.battery_pct ?? obj.batt),
        motion: asMotion(obj.motion ?? obj.activity),
        source: "shortcut",
        recordedAt: parseTimestamp(obj.timestamp ?? obj.recorded_at),
        timezoneHint: asTimeZone(obj.timezone),
      },
    };
  }

  return { ping: null };
}

function buildVisitEvent(emitted: VisitEmittedTransition): DomainEvent {
  return {
    eventId: `evt_${randomToken(12)}`,
    name: "location.visit",
    timestamp: emitted.timestamp,
    prevNotifiedDwellMin: emitted.prevNotifiedDwellMin,
    data: {
      transition: emitted.transition,
      neighborhood: emitted.geo.neighborhood,
      street: emitted.geo.street,
      city: emitted.geo.city,
      country: emitted.geo.country,
      country_code: emitted.geo.countryCode,
      country_changed: emitted.countryChanged,
      timezone: emitted.geo.timezone,
      local_time: formatLocalTime(emitted.timestamp, emitted.geo.timezone),
      previous_city: emitted.previousCity,
      previous_country: emitted.previousCountry,
      dwell_minutes: emitted.dwellMinutes,
    },
  };
}

function activeDwellThresholds(subs: Array<{ eventName: string; argumentsJson: string }>): number[] {
  const configured = new Set<number>();
  for (const s of subs) {
    if (s.eventName !== "location.visit") continue;
    try {
      const args = JSON.parse(s.argumentsJson) as { min_dwell_minutes?: unknown };
      if (typeof args.min_dwell_minutes === "number" && Number.isFinite(args.min_dwell_minutes)) {
        configured.add(Math.max(1, Math.min(60, args.min_dwell_minutes)));
      } else {
        configured.add(DEFAULT_DWELL_MIN);
      }
    } catch {
      configured.add(DEFAULT_DWELL_MIN);
    }
  }
  return configured.size > 0 ? Array.from(configured).sort((a, b) => a - b) : [DEFAULT_DWELL_MIN];
}

async function applyVisitTransition(env: Env, input: VisitInput): Promise<DomainEvent[]> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { state, version } = await getVisitState(env.DB);
    const res = transitionVisit(state, input);
    if (!res.changed) return [];
    const committed = await commitVisitState(env.DB, version, res.nextState);
    if (committed) {
      return res.emitted.map(buildVisitEvent);
    }
  }
  return [];
}

function blankSnapshot(normalized: NormalizedPing, receivedAt: string): LocationSnapshot {
  return {
    lat: normalized.lat,
    lon: normalized.lon,
    accuracyM: normalized.accuracyM,
    speedMps: normalized.speedMps,
    batteryPct: normalized.batteryPct,
    motion: normalized.motion,
    source: normalized.source,
    phonePaired: normalized.source !== "browser",
    geocodeKey: null,
    neighborhood: null,
    street: null,
    city: null,
    country: null,
    countryCode: null,
    timezone: null,
    recordedAt: normalized.recordedAt,
    receivedAt,
  };
}

export async function ingestPing(
  env: Env,
  normalized: NormalizedPing,
  cfTimezone: string | null = null,
  sharingMode: SharingMode = "normal",
): Promise<{ snapshot: LocationSnapshot; events: DomainEvent[]; staleIgnored: boolean }> {
  const nowIso = new Date().toISOString();

  if (sharingMode === "paused") {
    return { snapshot: blankSnapshot(normalized, nowIso), events: [], staleIgnored: false };
  }

  const [prevLocation, subs, liveMode] = await Promise.all([
    getCurrentLocation(env.DB),
    listActiveSubscriptions(env.DB),
    getSharingMode(env.DB),
  ]);
  const effectiveMode = liveMode ?? sharingMode;
  if (effectiveMode === "paused") {
    return { snapshot: blankSnapshot(normalized, nowIso), events: [], staleIgnored: false };
  }

  if (
    prevLocation != null &&
    Date.parse(normalized.recordedAt) < Date.parse(prevLocation.recordedAt)
  ) {
    return { snapshot: blankSnapshot(normalized, nowIso), events: [], staleIgnored: true };
  }

  const { geo, geocodeKey } = await reverseGeocode(
    env,
    normalized,
    cfTimezone,
    effectiveMode,
    prevLocation,
  );

  const snapshot: LocationSnapshot = {
    lat: normalized.lat,
    lon: normalized.lon,
    accuracyM: normalized.accuracyM,
    speedMps: normalized.speedMps,
    batteryPct: normalized.batteryPct,
    motion: normalized.motion,
    source: normalized.source,
    phonePaired: normalized.source !== "browser",
    geocodeKey,
    neighborhood: geo.neighborhood,
    street: geo.street,
    city: geo.city,
    country: geo.country,
    countryCode: geo.countryCode,
    timezone: geo.timezone,
    recordedAt: normalized.recordedAt,
    receivedAt: nowIso,
  };

  const { updated } = await saveCurrentLocation(env.DB, snapshot, effectiveMode);
  if (!updated) {
    return { snapshot: blankSnapshot(normalized, nowIso), events: [], staleIgnored: true };
  }

  const dwellThresholds = activeDwellThresholds(subs);
  const events = await applyVisitTransition(env, {
    kind: "ping",
    lat: snapshot.lat,
    lon: snapshot.lon,
    speedMps: snapshot.speedMps,
    geo,
    recordedAt: snapshot.recordedAt,
    dwellThresholds,
  });

  for (const initialSub of subs) {
    if (initialSub.eventName !== "location.geofence") continue;
    let currentSub = initialSub;
    for (let attempt = 0; attempt < 3; attempt++) {
      const gf = currentSub.geofence;
      const dist = haversineMeters(snapshot.lat, snapshot.lon, gf.lat, gf.lon);
      const res = transitionGeofence({ radiusM: gf.radiusM, on: gf.on }, gf.state, dist);
      if (!res.changed) break;

      const committed = await commitGeofenceState(
        env.DB,
        currentSub.id,
        currentSub.stateVersion,
        { ...gf, state: res.nextState },
      );
      if (committed) {
        if (res.fired) {
          const cleanAddress = sanitizeSingleLine(gf.address, 200) ?? "";
          const cleanLabel = sanitizeSingleLine(gf.label, 80) ?? cleanAddress.slice(0, 80);
          events.push({
            eventId: `evt_${randomToken(12)}`,
            name: "location.geofence",
            timestamp: snapshot.recordedAt,
            targetSubscriptionId: currentSub.id,
            data: {
              event: res.fired,
              label: cleanLabel,
              address: cleanAddress,
              distance_m: Math.round(dist),
              city: snapshot.city,
              country: snapshot.country,
              timezone: snapshot.timezone,
              local_time: formatLocalTime(snapshot.recordedAt, snapshot.timezone),
            },
          });
        }
        break;
      }

      const refreshed = await getSubscriptionById(env.DB, currentSub.id);
      if (!refreshed || refreshed.eventName !== "location.geofence") break;
      currentSub = refreshed;
    }
  }

  return { snapshot, events, staleIgnored: false };
}

export async function evaluateVisitCronTick(
  env: Env,
  nowIso = new Date().toISOString(),
): Promise<DomainEvent[]> {
  const subs = await listActiveSubscriptions(env.DB);
  return applyVisitTransition(env, {
    kind: "tick",
    nowIso,
    dwellThresholds: activeDwellThresholds(subs),
  });
}
