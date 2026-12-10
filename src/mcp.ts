import { timingSafeEqualStr } from "./crypto";
import {
  deleteBearerGeofence,
  getConfig,
  getCurrentLocation,
  getVisitState,
  listBearerGeofences,
  touchMcpSeen,
  validateOAuthToken,
} from "./db";
import {
  EVENT_DEFINITIONS,
  GEOFENCE_INPUT_SCHEMA,
  McpEventError,
  createBearerGeofence,
  handleEventsSubscribe,
  handleEventsUnsubscribe,
} from "./events";
import { formatLocalTime } from "./geocode";
import { SETTLE_RADIUS_M, haversineMeters } from "./state-machines";
import type { Env, SharingMode } from "./types";

const SERVER_INFO = {
  name: "whereabouts",
  version: "0.2.0",
};

const SERVER_INSTRUCTIONS =
  "Private live location server (read-only, no location history). Call user_location for current neighborhood, street, city, country, timezone, and dwell time (raw coordinates stay hidden unless include_coordinates=true). Subscribe to location.visit for silent background arrived/departed nudges, or location.geofence({ address, on, radius_m }) for instant block-level proximity triggers (~300m walking, ~1000m driving/airports).";

const SERVER_INSTRUCTIONS_WEBHOOK =
  "Private live location server (no location history). Call user_location for current neighborhood, street, city, country, timezone, and dwell time (raw coordinates stay hidden unless include_coordinates=true). A push webhook is configured: use watch_place({ address, on, radius_m, label }) to add instant enter/leave reminders (~300m walking, ~1000m driving), list_watched_places to inspect active ones, and unwatch_place({ id }) to remove them once triggered.";

const USER_LOCATION_TOOL = {
  name: "user_location",
  description:
    "Get the user's current semantic whereabouts (neighborhood, street, city, country, timezone, local time, visit status, dwell time, motion, battery, freshness). Raw coordinates are omitted unless include_coordinates is true.",
  inputSchema: {
    type: "object",
    properties: {
      include_coordinates: {
        type: "boolean",
        description:
          "Set true only when exact lat/lon are needed (e.g. building a maps/directions link). Ignored in coarse or paused mode.",
      },
    },
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
};

const WEBHOOK_GEOFENCE_TOOLS = [
  {
    name: "watch_place",
    description:
      "Create a proximity reminder around an address that pushes to the configured webhook when the user enters or leaves (~300m walking, ~1000m driving). Call unwatch_place after a one-off errand fires.",
    inputSchema: GEOFENCE_INPUT_SCHEMA,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "list_watched_places",
    description: "List active place proximity reminders registered for the push webhook.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "unwatch_place",
    description: "Remove an active place proximity reminder by its id.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "The watched place id returned by watch_place or list_watched_places.",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

interface JsonRpcRequest {
  jsonrpc: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: string | number | null | undefined, result: unknown): Response {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, result });
}

function rpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
  data?: unknown,
): Response {
  const errObj: Record<string, unknown> = { code, message };
  if (data !== undefined) errObj.data = data;
  return Response.json({ jsonrpc: "2.0", id: id ?? null, error: errObj });
}

async function authenticateMcp(
  request: Request,
  env: Env,
  pathToken: string | null,
): Promise<{ principal: string; sharingMode: SharingMode; pushWebhookEnabled: boolean } | null> {
  const config = await getConfig(env.DB, env.ENCRYPTION_KEY);
  if (!config) return null;
  const pushWebhookEnabled = Boolean(config.pushWebhookUrl && config.pushWebhookKey);

  if (pathToken && (await timingSafeEqualStr(pathToken, config.mcpToken))) {
    return { principal: "owner:secret-url", sharingMode: config.sharingMode, pushWebhookEnabled };
  }

  const auth = request.headers.get("Authorization") ?? "";
  if (auth.startsWith("Bearer ")) {
    const raw = auth.slice("Bearer ".length).trim();
    if (await timingSafeEqualStr(raw, config.mcpToken)) {
      return { principal: "owner:bearer", sharingMode: config.sharingMode, pushWebhookEnabled };
    }
    const oauth = await validateOAuthToken(env.DB, raw, "access");
    if (oauth) {
      return {
        principal: `oauth:${oauth.clientId}`,
        sharingMode: config.sharingMode,
        pushWebhookEnabled,
      };
    }
  }

  return null;
}

export async function buildUserLocationPayload(
  env: Env,
  sharingMode: SharingMode,
  args: { include_coordinates?: unknown } = {},
): Promise<Record<string, unknown>> {
  if (sharingMode === "paused") {
    return {
      status: "paused",
      sharing_mode: "paused",
      message: "Location sharing is currently paused by the user.",
    };
  }

  const [latest, visit] = await Promise.all([
    getCurrentLocation(env.DB),
    getVisitState(env.DB),
  ]);

  if (!latest) {
    return {
      status: "no_data",
      sharing_mode: sharingMode,
      message: "No location pings have been received yet.",
    };
  }

  const nowMs = Date.now();
  const recordedMs = Date.parse(latest.recordedAt);
  const refMs = Math.max(nowMs, Number.isFinite(recordedMs) ? recordedMs : nowMs);
  const staleMin = Math.max(0, Math.round((nowMs - recordedMs) / 60_000));
  let dwellMin = 0;
  if (visit.state.status === "settled") {
    dwellMin = Math.max(0, Math.round((refMs - Date.parse(visit.state.arrivedAt)) / 60_000));
  } else if (
    visit.state.status === "moving" &&
    haversineMeters(visit.state.anchorLat, visit.state.anchorLon, latest.lat, latest.lon) <=
      SETTLE_RADIUS_M
  ) {
    dwellMin = Math.max(0, Math.round((refMs - Date.parse(visit.state.anchorSince)) / 60_000));
  }

  if (sharingMode === "coarse") {
    return {
      status: "ok",
      sharing_mode: "coarse",
      city: latest.city,
      country: latest.country,
      country_code: latest.countryCode,
      timezone: latest.timezone,
      local_time: formatLocalTime(new Date(nowMs).toISOString(), latest.timezone),
      recorded_at: latest.recordedAt,
      stale_minutes: staleMin,
    };
  }

  return {
    status: "ok",
    sharing_mode: "normal",
    neighborhood: latest.neighborhood,
    street: latest.street,
    city: latest.city,
    country: latest.country,
    country_code: latest.countryCode,
    timezone: latest.timezone,
    local_time: formatLocalTime(new Date(nowMs).toISOString(), latest.timezone),
    visit_status: visit.state.status,
    dwell_minutes: dwellMin,
    motion: latest.motion,
    battery_pct: latest.batteryPct,
    recorded_at: latest.recordedAt,
    stale_minutes: staleMin,
    ...(args.include_coordinates === true ? { lat: latest.lat, lon: latest.lon } : {}),
  };
}

export async function handleMcpRequest(
  request: Request,
  env: Env,
  url: URL,
  pathToken: string | null,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed (use Streamable HTTP POST)", { status: 405 });
  }

  const auth = await authenticateMcp(request, env, pathToken);
  if (!auth) {
    return Response.json(
      { error: "unauthorized" },
      {
        status: 401,
        headers: {
          "WWW-Authenticate": `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource"`,
        },
      },
    );
  }

  let body: JsonRpcRequest;
  try {
    body = (await request.json()) as JsonRpcRequest;
  } catch {
    return rpcError(null, -32700, "Parse error");
  }

  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return rpcError(body?.id, -32600, "Invalid Request");
  }

  const params = body.params ?? {};

  if (body.id === undefined && body.method.startsWith("notifications/")) {
    if (body.method === "notifications/initialized") {
      await touchMcpSeen(env.DB);
    }
    return new Response(null, { status: 202 });
  }

  try {
    const instructions = auth.pushWebhookEnabled ? SERVER_INSTRUCTIONS_WEBHOOK : SERVER_INSTRUCTIONS;
    let result: unknown;
    switch (body.method) {
      case "initialize": {
        const requestedVersion =
          typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-03-26";
        result = {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false },
            events: {},
          },
          serverInfo: SERVER_INFO,
          instructions,
        };
        break;
      }

      case "server/discover":
        result = {
          resultType: "complete",
          supportedVersions: ["2026-07-28", "2025-03-26"],
          capabilities: {
            tools: { listChanged: false },
            events: {},
          },
          serverInfo: SERVER_INFO,
          instructions,
        };
        break;

      case "ping":
        result = {};
        break;

      case "tools/list":
        result = {
          tools: auth.pushWebhookEnabled
            ? [USER_LOCATION_TOOL, ...WEBHOOK_GEOFENCE_TOOLS]
            : [USER_LOCATION_TOOL],
        };
        break;

      case "tools/call": {
        const toolName = typeof params.name === "string" ? params.name : "";
        const toolArgs =
          params.arguments && typeof params.arguments === "object"
            ? (params.arguments as Record<string, unknown>)
            : {};
        let payload: unknown;
        if (toolName === "user_location") {
          payload = await buildUserLocationPayload(env, auth.sharingMode, toolArgs);
        } else if (auth.pushWebhookEnabled && toolName === "watch_place") {
          payload = await createBearerGeofence(env, toolArgs);
        } else if (auth.pushWebhookEnabled && toolName === "list_watched_places") {
          const items = await listBearerGeofences(env.DB);
          payload = {
            places: items.map((s) => ({
              id: s.id,
              address: s.geofence.address,
              label: s.geofence.label,
              on: s.geofence.on,
              radius_m: s.geofence.radiusM,
              ...(auth.sharingMode === "normal"
                ? { state: s.geofence.state.status }
                : { active_in_current_mode: false }),
            })),
          };
        } else if (auth.pushWebhookEnabled && toolName === "unwatch_place") {
          const id = typeof toolArgs.id === "string" ? toolArgs.id.trim() : "";
          if (!id) {
            throw new McpEventError(-32602, "id is required");
          }
          const removed = await deleteBearerGeofence(env.DB, id);
          payload = { id, removed };
        } else {
          return rpcError(body.id, -32601, `Unknown tool: ${toolName}`);
        }
        result = {
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          isError: false,
        };
        break;
      }

      case "events/list":
        result = { events: EVENT_DEFINITIONS };
        break;

      case "events/subscribe":
        result = await handleEventsSubscribe(env, auth.principal, params);
        break;

      case "events/unsubscribe":
        result = await handleEventsUnsubscribe(env, auth.principal, params);
        break;

      default:
        return rpcError(body.id, -32601, `Method not found: ${body.method}`);
    }

    await touchMcpSeen(env.DB);
    return rpcResult(body.id, result);
  } catch (err) {
    if (err instanceof McpEventError) {
      return rpcError(body.id, err.code, err.message, err.data);
    }
    const message = err instanceof Error ? err.message : "Internal error";
    return rpcError(body.id, -32603, message);
  }
}
