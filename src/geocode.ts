import { getCachedGeocode, setCachedGeocode } from "./db";
import type { Env, GeoPlaceContext, NormalizedPing } from "./types";

const DEFAULT_NOMINATIM_BASE = "https://nominatim.openstreetmap.org";

export function isValidCoord(lat: number, lon: number): boolean {
  return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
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

function reverseGridKey(lat: number, lon: number): string {

  return `rev:${lat.toFixed(4)},${lon.toFixed(4)}`;
}

export async function reverseGeocode(
  env: Env,
  ping: NormalizedPing,
  cfTimezone: string | null,
): Promise<GeoPlaceContext> {
  const tz = ping.timezoneHint ?? cfTimezone ?? null;
  if (ping.cityHint || ping.countryHint || ping.streetHint || ping.neighborhoodHint) {
    return {
      neighborhood: ping.neighborhoodHint,
      street: ping.streetHint,
      city: ping.cityHint,
      country: ping.countryHint,
      countryCode: ping.countryCodeHint,
      timezone: tz,
    };
  }

  const key = reverseGridKey(ping.lat, ping.lon);
  const cached = await getCachedGeocode<GeoPlaceContext>(env.DB, key);
  if (cached) {
    return { ...cached, timezone: cached.timezone ?? tz };
  }

  const base = (env.GEOCODER_BASE_URL || DEFAULT_NOMINATIM_BASE).replace(/\/$/, "");
  try {
    const url = `${base}/reverse?format=jsonv2&lat=${encodeURIComponent(
      ping.lat.toFixed(5),
    )}&lon=${encodeURIComponent(ping.lon.toFixed(5))}&zoom=16&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "whereabouts-mcp/0.2 (self-hosted personal location assistant)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      return { neighborhood: null, street: null, city: null, country: null, countryCode: null, timezone: tz };
    }
    const data = (await res.json()) as { address?: Record<string, string> };
    const addr = data.address ?? {};
    const neighborhood =
      addr.neighbourhood ?? addr.suburb ?? addr.quarter ?? addr.city_district ?? null;
    const street = [addr.house_number, addr.road].filter(Boolean).join(" ") || null;
    const city =
      addr.city ?? addr.town ?? addr.village ?? addr.municipality ?? addr.county ?? null;
    const country = addr.country ?? null;
    const countryCode = addr.country_code ? addr.country_code.toUpperCase() : null;

    const resolved: GeoPlaceContext = {
      neighborhood,
      street,
      city,
      country,
      countryCode,
      timezone: tz,
    };
    await setCachedGeocode(env.DB, key, resolved);
    return resolved;
  } catch {
    return { neighborhood: null, street: null, city: null, country: null, countryCode: null, timezone: tz };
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
    const result = { lat, lon, displayName: first.display_name ?? trimmed };
    await setCachedGeocode(env.DB, key, result);
    return result;
  } catch {
    return null;
  }
}
