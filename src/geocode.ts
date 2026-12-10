import { getCachedGeocode, setCachedGeocode } from "./db";
import type { Env, GeoPlaceContext, NormalizedPing, SharingMode } from "./types";

const DEFAULT_NOMINATIM_BASE = "https://nominatim.openstreetmap.org";
const MAX_PLACE_FIELD_LEN = 80;
const MAX_DISPLAY_NAME_LEN = 160;
export const DISALLOWED_CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const CONTROL_CHAR_GLOBAL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const TZ_CHARS_RE = /^[A-Za-z0-9_+\-/]{1,64}$/;
const COUNTRY_CODE_RE = /^[A-Z]{2}$/;

export function isValidCoord(lat: number, lon: number): boolean {
  return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

export function sanitizeSingleLine(value: unknown, maxLen = MAX_PLACE_FIELD_LEN): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(CONTROL_CHAR_GLOBAL_RE, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

export function isValidTimeZone(tz: string): boolean {
  if (!TZ_CHARS_RE.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function formatLocalTime(isoTimestamp: string, timezone: string | null): string | null {
  if (!timezone) return null;
  try {
    const d = new Date(isoTimestamp);
    if (Number.isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  } catch {
    return null;
  }
}

function emptyGeo(timezone: string | null): GeoPlaceContext {
  return {
    neighborhood: null,
    street: null,
    city: null,
    country: null,
    countryCode: null,
    timezone,
  };
}

function normalizeGeoContext(
  raw: {
    neighborhood?: unknown;
    street?: unknown;
    city?: unknown;
    country?: unknown;
    countryCode?: unknown;
    timezone?: unknown;
  },
  isCoarse: boolean,
  fallbackTz: string | null,
): GeoPlaceContext {
  const rawCode = typeof raw.countryCode === "string" ? raw.countryCode.trim().toUpperCase() : "";
  return {
    neighborhood: isCoarse ? null : sanitizeSingleLine(raw.neighborhood),
    street: isCoarse ? null : sanitizeSingleLine(raw.street),
    city: sanitizeSingleLine(raw.city),
    country: sanitizeSingleLine(raw.country),
    countryCode: COUNTRY_CODE_RE.test(rawCode) ? rawCode : null,
    timezone: typeof raw.timezone === "string" && isValidTimeZone(raw.timezone) ? raw.timezone : fallbackTz,
  };
}

export async function reverseGeocode(
  env: Env,
  ping: NormalizedPing,
  cfTimezone: string | null,
  sharingMode: SharingMode = "normal",
): Promise<GeoPlaceContext> {
  const validCfTz = cfTimezone && isValidTimeZone(cfTimezone) ? cfTimezone : null;
  const tz = ping.timezoneHint && isValidTimeZone(ping.timezoneHint) ? ping.timezoneHint : validCfTz;

  if (sharingMode === "paused") {
    return emptyGeo(tz);
  }

  const isCoarse = sharingMode === "coarse";
  const precision = isCoarse ? 2 : 4;
  const latStr = ping.lat.toFixed(precision);
  const lonStr = ping.lon.toFixed(precision);
  const key = `${isCoarse ? "rev-coarse" : "rev"}:${latStr},${lonStr}`;

  const cached = await getCachedGeocode<GeoPlaceContext>(env.DB, key);
  if (cached) {
    return normalizeGeoContext(cached, isCoarse, tz);
  }

  const base = (env.GEOCODER_BASE_URL || DEFAULT_NOMINATIM_BASE).replace(/\/$/, "");
  try {
    const zoom = isCoarse ? 10 : 16;
    const url = `${base}/reverse?format=jsonv2&lat=${encodeURIComponent(
      latStr,
    )}&lon=${encodeURIComponent(lonStr)}&zoom=${zoom}&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "whereabouts-mcp/0.2 (self-hosted personal location assistant)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      return emptyGeo(tz);
    }
    const data = (await res.json()) as { address?: Record<string, string> };
    const addr = data.address ?? {};
    const resolved = normalizeGeoContext(
      {
        neighborhood: addr.neighbourhood ?? addr.suburb ?? addr.quarter ?? addr.city_district,
        street: [addr.house_number, addr.road].filter(Boolean).join(" "),
        city: addr.city ?? addr.town ?? addr.village ?? addr.municipality ?? addr.county,
        country: addr.country,
        countryCode: addr.country_code,
        timezone: tz,
      },
      isCoarse,
      tz,
    );
    await setCachedGeocode(env.DB, key, resolved);
    return resolved;
  } catch {
    return emptyGeo(tz);
  }
}

export async function forwardGeocode(
  env: Env,
  address: string,
): Promise<{ lat: number; lon: number; displayName: string } | null> {
  const trimmed = address.trim();
  if (!trimmed) return null;

  const key = `fwd:${trimmed.toLowerCase()}`;
  const cached = await getCachedGeocode<{ lat: number; lon: number; displayName: string }>(
    env.DB,
    key,
  );
  if (cached) return cached;

  const base = (env.GEOCODER_BASE_URL || DEFAULT_NOMINATIM_BASE).replace(/\/$/, "");
  try {
    const url = `${base}/search?format=jsonv2&limit=1&q=${encodeURIComponent(trimmed)}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "whereabouts-mcp/0.2 (self-hosted personal location assistant)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
    const first = rows[0];
    if (!first?.lat || !first?.lon) return null;
    const lat = Number(first.lat);
    const lon = Number(first.lon);
    if (!isValidCoord(lat, lon)) return null;
    const displayName =
      sanitizeSingleLine(first.display_name, MAX_DISPLAY_NAME_LEN) ??
      sanitizeSingleLine(trimmed, MAX_DISPLAY_NAME_LEN) ??
      trimmed.slice(0, MAX_DISPLAY_NAME_LEN);
    const result = { lat, lon, displayName };
    await setCachedGeocode(env.DB, key, result);
    return result;
  } catch {
    return null;
  }
}
