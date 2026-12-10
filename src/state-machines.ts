import type { GeoPlaceContext, GeofenceState, GeofenceTrigger, VisitState } from "./types";

export const EARTH_RADIUS_M = 6_371_000;
export const SETTLE_RADIUS_M = 120;
export const DEPART_RADIUS_M = 200;
export const GEOFENCE_EXIT_HYSTERESIS_M = 35;
export const DEFAULT_DWELL_MIN = 10;
export const MOVING_MIN_DISTANCE_M = 2_000;
export const MOVING_COOLDOWN_MS = 25 * 60_000;
export const IDLE_MOVING_PRUNE_MS = 2 * 3600 * 1000;
export const STATIONARY_MAX_SPEED_MPS = 5;
export const ALL_DWELL_NOTIFIED = 61;

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface VisitEmittedTransition {
  transition: "arrived" | "departed" | "moving";
  timestamp: string;
  geo: GeoPlaceContext;
  previousCity: string | null;
  previousCountry: string | null;
  countryChanged: boolean;
  dwellMinutes: number;
  prevNotifiedDwellMin?: number;
}

export type VisitInput =
  | {
      kind: "ping";
      lat: number;
      lon: number;
      speedMps: number | null;
      geo: GeoPlaceContext;
      recordedAt: string;
      minDwellMinutes?: number;
      dwellThresholds?: number[];
    }
  | {
      kind: "tick";
      nowIso: string;
      minDwellMinutes?: number;
      dwellThresholds?: number[];
    };

export interface VisitTransitionResult {
  nextState: VisitState;
  changed: boolean;
  emitted: VisitEmittedTransition[];
}

function countriesDiffer(a: string | null, b: string | null): boolean {
  return Boolean(a && b) && a!.toLowerCase() !== b!.toLowerCase();
}

function mergeGeo(base: GeoPlaceContext, incoming: GeoPlaceContext): { merged: GeoPlaceContext; updated: boolean } {
  const merged: GeoPlaceContext = {
    neighborhood: incoming.neighborhood ?? base.neighborhood,
    street: incoming.street ?? base.street,
    city: incoming.city ?? base.city,
    country: incoming.country ?? base.country,
    countryCode: incoming.countryCode ?? base.countryCode,
    timezone: incoming.timezone ?? base.timezone,
  };
  const updated =
    merged.neighborhood !== base.neighborhood ||
    merged.street !== base.street ||
    merged.city !== base.city ||
    merged.country !== base.country ||
    merged.countryCode !== base.countryCode ||
    merged.timezone !== base.timezone;
  return { merged, updated };
}

function resolveThresholds(input: VisitInput): number[] {
  if (input.dwellThresholds && input.dwellThresholds.length > 0) {
    return Array.from(new Set(input.dwellThresholds)).sort((a, b) => a - b);
  }
  return [input.minDwellMinutes ?? DEFAULT_DWELL_MIN];
}

function hasPendingDwellThreshold(
  thresholds: number[],
  prevNotified: number,
  currentDwellMin: number,
): boolean {
  return thresholds.some((t) => t > prevNotified && t <= currentDwellMin);
}

export function hydrateVisitState(raw: unknown): VisitState {
  if (!raw || typeof raw !== "object") return { status: "unknown" };
  const obj = raw as Record<string, unknown>;
  if (obj.status === "settled") {
    return obj as unknown as VisitState;
  }
  if (obj.status === "moving") {
    let lastMovingReport =
      obj.lastMovingReport && typeof obj.lastMovingReport === "object"
        ? (obj.lastMovingReport as { at: string; lat: number; lon: number })
        : null;
    if (
      !lastMovingReport &&
      typeof obj.lastMovingEventAt === "string" &&
      typeof obj.lastMovingLat === "number" &&
      typeof obj.lastMovingLon === "number"
    ) {
      lastMovingReport = {
        at: obj.lastMovingEventAt,
        lat: obj.lastMovingLat,
        lon: obj.lastMovingLon,
      };
    }
    return {
      status: "moving",
      anchorLat: Number(obj.anchorLat),
      anchorLon: Number(obj.anchorLon),
      anchorSince: String(obj.anchorSince),
      anchorSpeedMps: typeof obj.anchorSpeedMps === "number" ? obj.anchorSpeedMps : null,
      anchorGeo: obj.anchorGeo as GeoPlaceContext,
      departedFrom: (obj.departedFrom as Extract<VisitState, { status: "moving" }>["departedFrom"]) ?? null,
      lastMovingReport,
      lastKnownCountry: typeof obj.lastKnownCountry === "string" ? obj.lastKnownCountry : null,
    };
  }
  return { status: "unknown" };
}

export function computeDwellMinutes(
  state: VisitState,
  lat: number,
  lon: number,
  recordedAt: string,
  nowMs = Date.now(),
): number {
  const recordedMs = Date.parse(recordedAt);
  const refMs = Math.max(nowMs, Number.isFinite(recordedMs) ? recordedMs : nowMs);
  if (state.status === "settled") {
    return Math.max(0, Math.round((refMs - Date.parse(state.arrivedAt)) / 60_000));
  }
  if (
    state.status === "moving" &&
    haversineMeters(state.anchorLat, state.anchorLon, lat, lon) <= SETTLE_RADIUS_M
  ) {
    return Math.max(0, Math.round((refMs - Date.parse(state.anchorSince)) / 60_000));
  }
  return 0;
}

export function transitionVisit(state: VisitState, input: VisitInput): VisitTransitionResult {
  const thresholds = resolveThresholds(input);
  const minDwellMin = thresholds[0] ?? DEFAULT_DWELL_MIN;

  if (input.kind === "tick") {
    if (state.status === "settled") {
      const elapsedMs = Date.parse(input.nowIso) - Date.parse(state.arrivedAt);
      if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
        return { nextState: state, changed: false, emitted: [] };
      }
      const dwellMin = Math.floor(elapsedMs / 60_000);
      const prevNotified = state.highestNotifiedDwellMin ?? ALL_DWELL_NOTIFIED;
      if (!hasPendingDwellThreshold(thresholds, prevNotified, dwellMin)) {
        return { nextState: state, changed: false, emitted: [] };
      }
      return {
        nextState: { ...state, highestNotifiedDwellMin: dwellMin },
        changed: true,
        emitted: [
          {
            transition: "arrived",
            timestamp: input.nowIso,
            geo: state.geo,
            previousCity: null,
            previousCountry: null,
            countryChanged: false,
            dwellMinutes: dwellMin,
            prevNotifiedDwellMin: prevNotified,
          },
        ],
      };
    }
    if (state.status !== "moving") {
      return { nextState: state, changed: false, emitted: [] };
    }

    const elapsedMs = Date.parse(input.nowIso) - Date.parse(state.anchorSince);
    if (state.anchorSpeedMps != null && state.anchorSpeedMps > STATIONARY_MAX_SPEED_MPS) {
      if (
        Number.isFinite(elapsedMs) &&
        elapsedMs >= IDLE_MOVING_PRUNE_MS &&
        (state.departedFrom != null || state.lastMovingReport != null)
      ) {
        return {
          nextState: {
            ...state,
            departedFrom: null,
            lastMovingReport: null,
            lastKnownCountry: state.departedFrom?.country ?? state.lastKnownCountry,
          },
          changed: true,
          emitted: [],
        };
      }
      return { nextState: state, changed: false, emitted: [] };
    }
    if (!Number.isFinite(elapsedMs) || elapsedMs < minDwellMin * 60_000) {
      return { nextState: state, changed: false, emitted: [] };
    }
    const dwellMin = Math.floor(elapsedMs / 60_000);
    const prevCountry = state.departedFrom?.country ?? state.lastKnownCountry;
    const countryChanged = countriesDiffer(prevCountry, state.anchorGeo.country);
    return {
      nextState: {
        status: "settled",
        lat: state.anchorLat,
        lon: state.anchorLon,
        arrivedAt: state.anchorSince,
        geo: state.anchorGeo,
        highestNotifiedDwellMin: countryChanged ? ALL_DWELL_NOTIFIED : dwellMin,
      },
      changed: true,
      emitted: [
        {
          transition: "arrived",
          timestamp: input.nowIso,
          geo: state.anchorGeo,
          previousCity: state.departedFrom?.city ?? null,
          previousCountry: prevCountry,
          countryChanged,
          dwellMinutes: dwellMin,
          prevNotifiedDwellMin: 0,
        },
      ],
    };
  }

  if (state.status === "unknown") {
    return {
      nextState: {
        status: "moving",
        anchorLat: input.lat,
        anchorLon: input.lon,
        anchorSince: input.recordedAt,
        anchorSpeedMps: input.speedMps,
        anchorGeo: input.geo,
        departedFrom: null,
        lastMovingReport: { at: input.recordedAt, lat: input.lat, lon: input.lon },
        lastKnownCountry: input.geo.country,
      },
      changed: true,
      emitted: [],
    };
  }

  if (state.status === "settled") {
    const dist = haversineMeters(state.lat, state.lon, input.lat, input.lon);
    const countryChanged = countriesDiffer(state.geo.country, input.geo.country);
    const dwellMin = Math.max(
      0,
      Math.floor((Date.parse(input.recordedAt) - Date.parse(state.arrivedAt)) / 60_000),
    );

    if (countryChanged) {
      const emitted: VisitEmittedTransition[] = [];
      if (dist > DEPART_RADIUS_M) {
        emitted.push({
          transition: "departed",
          timestamp: input.recordedAt,
          geo: state.geo,
          previousCity: state.geo.city,
          previousCountry: state.geo.country,
          countryChanged: false,
          dwellMinutes: dwellMin,
        });
      }
      emitted.push({
        transition: "arrived",
        timestamp: input.recordedAt,
        geo: input.geo,
        previousCity: state.geo.city,
        previousCountry: state.geo.country,
        countryChanged: true,
        dwellMinutes: 0,
        prevNotifiedDwellMin: 0,
      });
      return {
        nextState: {
          status: "settled",
          lat: input.lat,
          lon: input.lon,
          arrivedAt: input.recordedAt,
          geo: input.geo,
          highestNotifiedDwellMin: ALL_DWELL_NOTIFIED,
        },
        changed: true,
        emitted,
      };
    }

    if (dist <= DEPART_RADIUS_M) {
      const prevNotified = state.highestNotifiedDwellMin ?? ALL_DWELL_NOTIFIED;
      const { merged, updated } = mergeGeo(state.geo, input.geo);
      if (dist <= SETTLE_RADIUS_M && hasPendingDwellThreshold(thresholds, prevNotified, dwellMin)) {
        return {
          nextState: {
            ...state,
            geo: merged,
            highestNotifiedDwellMin: dwellMin,
          },
          changed: true,
          emitted: [
            {
              transition: "arrived",
              timestamp: input.recordedAt,
              geo: merged,
              previousCity: null,
              previousCountry: null,
              countryChanged: false,
              dwellMinutes: dwellMin,
              prevNotifiedDwellMin: prevNotified,
            },
          ],
        };
      }
      if (updated) {
        return { nextState: { ...state, geo: merged }, changed: true, emitted: [] };
      }
      return { nextState: state, changed: false, emitted: [] };
    }

    return {
      nextState: {
        status: "moving",
        anchorLat: input.lat,
        anchorLon: input.lon,
        anchorSince: input.recordedAt,
        anchorSpeedMps: input.speedMps,
        anchorGeo: input.geo,
        departedFrom: {
          city: state.geo.city,
          country: state.geo.country,
        },
        lastMovingReport: { at: input.recordedAt, lat: input.lat, lon: input.lon },
        lastKnownCountry: input.geo.country ?? state.geo.country,
      },
      changed: true,
      emitted: [
        {
          transition: "departed",
          timestamp: input.recordedAt,
          geo: state.geo,
          previousCity: state.geo.city,
          previousCountry: state.geo.country,
          countryChanged: false,
          dwellMinutes: dwellMin,
        },
      ],
    };
  }

  const prevCountry = state.departedFrom?.country ?? state.lastKnownCountry;
  if (countriesDiffer(prevCountry, input.geo.country)) {
    return {
      nextState: {
        status: "settled",
        lat: input.lat,
        lon: input.lon,
        arrivedAt: input.recordedAt,
        geo: input.geo,
        highestNotifiedDwellMin: ALL_DWELL_NOTIFIED,
      },
      changed: true,
      emitted: [
        {
          transition: "arrived",
          timestamp: input.recordedAt,
          geo: input.geo,
          previousCity: state.departedFrom?.city ?? null,
          previousCountry: prevCountry,
          countryChanged: true,
          dwellMinutes: 0,
          prevNotifiedDwellMin: 0,
        },
      ],
    };
  }

  const distFromAnchor = haversineMeters(state.anchorLat, state.anchorLon, input.lat, input.lon);
  if (distFromAnchor <= SETTLE_RADIUS_M) {
    const elapsedMs = Date.parse(input.recordedAt) - Date.parse(state.anchorSince);
    const { merged, updated } = mergeGeo(state.anchorGeo, input.geo);
    const nextSpeed = input.speedMps ?? state.anchorSpeedMps;
    const speedChanged = nextSpeed !== state.anchorSpeedMps;

    if (Number.isFinite(elapsedMs) && elapsedMs >= minDwellMin * 60_000) {
      const dwellMin = Math.floor(elapsedMs / 60_000);
      return {
        nextState: {
          status: "settled",
          lat: state.anchorLat,
          lon: state.anchorLon,
          arrivedAt: state.anchorSince,
          geo: merged,
          highestNotifiedDwellMin: dwellMin,
        },
        changed: true,
        emitted: [
          {
            transition: "arrived",
            timestamp: input.recordedAt,
            geo: merged,
            previousCity: state.departedFrom?.city ?? null,
            previousCountry: prevCountry,
            countryChanged: false,
            dwellMinutes: dwellMin,
            prevNotifiedDwellMin: 0,
          },
        ],
      };
    }
    return {
      nextState: { ...state, anchorGeo: merged, anchorSpeedMps: nextSpeed },
      changed: updated || speedChanged,
      emitted: [],
    };
  }

  const refLat = state.lastMovingReport?.lat ?? state.anchorLat;
  const refLon = state.lastMovingReport?.lon ?? state.anchorLon;
  const movedFromLastReport = haversineMeters(refLat, refLon, input.lat, input.lon);
  const sinceLastMovingMs = state.lastMovingReport
    ? Date.parse(input.recordedAt) - Date.parse(state.lastMovingReport.at)
    : Infinity;

  const shouldEmitMoving =
    movedFromLastReport >= MOVING_MIN_DISTANCE_M && sinceLastMovingMs >= MOVING_COOLDOWN_MS;

  return {
    nextState: {
      ...state,
      anchorLat: input.lat,
      anchorLon: input.lon,
      anchorSince: input.recordedAt,
      anchorSpeedMps: input.speedMps,
      anchorGeo: input.geo,
      lastMovingReport: shouldEmitMoving
        ? { at: input.recordedAt, lat: input.lat, lon: input.lon }
        : state.lastMovingReport,
      lastKnownCountry: input.geo.country ?? state.lastKnownCountry,
    },
    changed: true,
    emitted: shouldEmitMoving
      ? [
          {
            transition: "moving",
            timestamp: input.recordedAt,
            geo: input.geo,
            previousCity: state.departedFrom?.city ?? null,
            previousCountry: prevCountry,
            countryChanged: false,
            dwellMinutes: 0,
          },
        ]
      : [],
  };
}

export interface GeofenceTransitionResult {
  nextState: GeofenceState;
  changed: boolean;
  fired: "entered" | "left" | null;
}

export function transitionGeofence(
  config: { radiusM: number; on: GeofenceTrigger },
  state: GeofenceState,
  distanceM: number,
): GeofenceTransitionResult {
  if (state.status === "outside") {
    if (distanceM > config.radiusM) {
      return { nextState: state, changed: false, fired: null };
    }
    return {
      nextState: { status: "inside" },
      changed: true,
      fired: config.on === "enter" ? "entered" : null,
    };
  }

  if (distanceM <= config.radiusM + GEOFENCE_EXIT_HYSTERESIS_M) {
    return { nextState: state, changed: false, fired: null };
  }
  return {
    nextState: { status: "outside" },
    changed: true,
    fired: config.on === "leave" ? "left" : null,
  };
}
