export type SharingMode = "normal" | "coarse" | "paused";

export type GeofenceTrigger = "enter" | "leave";

export type DeliveryMode = "mcp_webhook" | "bearer_webhook";

export type GeofenceState = { status: "outside" } | { status: "inside" };

export interface GeoPlaceContext {
  neighborhood: string | null;
  street: string | null;
  city: string | null;
  country: string | null;
  countryCode: string | null;
  timezone: string | null;
}

export interface MovingReport {
  at: string;
  lat: number;
  lon: number;
}

export type VisitState =
  | { status: "unknown" }
  | {
      status: "moving";
      anchorLat: number;
      anchorLon: number;
      anchorSince: string;
      anchorSpeedMps: number | null;
      anchorGeo: GeoPlaceContext;
      departedFrom: {
        lat: number;
        lon: number;
        city: string | null;
        country: string | null;
      } | null;
      lastMovingReport: MovingReport | null;
      lastKnownCountry: string | null;
    }
  | {
      status: "settled";
      lat: number;
      lon: number;
      arrivedAt: string;
      geo: GeoPlaceContext;
      highestNotifiedDwellMin?: number;
    };

export interface Env {
  DB: D1Database;

  ADMIN_PASSWORD?: string;

  ENCRYPTION_KEY?: string;

  ALLOW_TEST_WEBHOOK_HTTP?: string;

  GEOCODER_BASE_URL?: string;
}

export interface AppConfig {
  passwordHash: string;
  passwordSalt: string;
  sessionSecret: string;
  pingToken: string;
  mcpToken: string;
  sharingMode: SharingMode;
  lastMcpSeenAt: string | null;
  onboardingCompletedAt: string | null;
  pushWebhookUrl: string | null;
  pushWebhookKey: string | null;
  createdAt: string;
}

export interface NormalizedPing {
  lat: number;
  lon: number;
  accuracyM: number | null;
  speedMps: number | null;
  batteryPct: number | null;
  motion: string | null;
  source: string;
  recordedAt: string;
  neighborhoodHint: string | null;
  streetHint: string | null;
  cityHint: string | null;
  countryHint: string | null;
  countryCodeHint: string | null;
  timezoneHint: string | null;
}

export interface LocationSnapshot {
  id: number;
  lat: number;
  lon: number;
  accuracyM: number | null;
  speedMps: number | null;
  batteryPct: number | null;
  motion: string | null;
  source: string;
  neighborhood: string | null;
  street: string | null;
  city: string | null;
  country: string | null;
  countryCode: string | null;
  timezone: string | null;
  recordedAt: string;
  receivedAt: string;
}

export interface StopRecord {
  id: number;
  lat: number;
  lon: number;
  neighborhood: string | null;
  street: string | null;
  city: string | null;
  country: string | null;
  countryCode: string | null;
  timezone: string | null;
  arrivedAt: string;
  lastSeenAt: string;
  pingCount: number;
}

export interface GeofenceTarget {
  address: string;
  label: string | null;
  lat: number;
  lon: number;
  radiusM: number;
  on: GeofenceTrigger;
  state: GeofenceState;
}

interface SubscriptionBase {
  id: string;
  principal: string;
  deliveryMode: DeliveryMode;
  argumentsJson: string;
  callbackUrl: string;
  secret: string;
  prevSecret: string | null;
  prevSecretUntil: string | null;
  refreshBefore: string | null;
  stateVersion: number;
  createdAt: string;
  updatedAt: string;
}

export type EventSubscription =
  | (SubscriptionBase & { eventName: "location.visit" })
  | (SubscriptionBase & { eventName: "location.geofence"; geofence: GeofenceTarget });

export interface DomainEvent {
  eventId: string;
  name: "location.visit" | "location.geofence";
  timestamp: string;
  targetSubscriptionId?: string;
  prevNotifiedDwellMin?: number;
  data: Record<string, unknown>;
}
