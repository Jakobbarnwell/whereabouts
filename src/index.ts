import { fromBase64, signSessionToken, timingSafeEqualStr, verifySessionToken } from "./crypto";
import {
  AlreadyClaimedError,
  LOGIN_RATE_LIMIT,
  LOGIN_WINDOW_SEC,
  PUSH_VISIT_SUBSCRIPTION_ID,
  checkRateLimit,
  claimInstance,
  clearPushWebhook,
  deleteSubscriptionById,
  ensureSchema,
  getClientIp,
  getConfig,
  getCurrentLocation,
  isRateLimited,
  listActiveSubscriptions,
  markOnboardingCompleted,
  pruneExpiredData,
  rotateTokens,
  savePushWebhook,
  setPushWebhookVisits,
  setSharingMode,
  verifyPassphrase,
} from "./db";
import { McpEventError, dispatchEvents, sendBearerWebhookTest, validateCallbackUrl } from "./events";
import { evaluateVisitCronTick, ingestPing, parsePingPayload } from "./geo";
import { buildUserLocationPayload, handleMcpRequest } from "./mcp";
import {
  getCookie,
  handleAuthorizationServerMetadata,
  handleOAuthAuthorize,
  handleOAuthRegister,
  handleOAuthToken,
  handleProtectedResourceMetadata,
} from "./oauth";
import {
  buildOwnTracksConfig,
  describeSubscription,
  renderClaimPage,
  renderLoginPage,
  renderSetupPage,
} from "./ui";
import type { AppConfig, Env, EventSubscription, SharingMode } from "./types";

const SESSION_COOKIE = "whereabouts_session";
const MAX_PING_BODY_BYTES = 64 * 1024;
const PING_AUTH_FAIL_LIMIT = 30;
const PING_AUTH_FAIL_WINDOW_SEC = 15 * 60;
const PING_RATE_LIMIT = 120;
const PING_WINDOW_SEC = 60;

async function readBoundedText(request: Request, maxBytes: number): Promise<string | null> {
  const contentLength = Number(request.headers.get("Content-Length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return null;
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function buildPushWebhookSummary(
  config: AppConfig,
  subscriptions: EventSubscription[],
): { configured: boolean; host: string | null; watchVisits: boolean } {
  const configured = Boolean(config.pushWebhookUrl && config.pushWebhookKey);
  let host: string | null = null;
  if (configured && config.pushWebhookUrl) {
    try {
      host = new URL(config.pushWebhookUrl).host;
    } catch {
      host = null;
    }
  }
  return {
    configured,
    host,
    watchVisits: subscriptions.some((s) => s.id === PUSH_VISIT_SUBSCRIPTION_ID),
  };
}

function html(body: string, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...extraHeaders,
    },
  });
}

function noStoreJson(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function sessionCookieHeader(token: string, url: URL, maxAge = 60 * 60 * 24 * 30): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function isSameOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get("Origin");
  if (origin) return origin === url.origin;
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite) return fetchSite === "same-origin" || fetchSite === "none";
  return true;
}

async function authenticatePing(
  request: Request,
  rawBody: unknown,
  formParams: URLSearchParams | null,
  config: AppConfig,
): Promise<boolean> {
  const paramToken = formParams?.get("token") ?? formParams?.get("id");
  if (paramToken && (await timingSafeEqualStr(paramToken, config.pingToken))) {
    return true;
  }

  if (rawBody && typeof rawBody === "object" && "device_id" in rawBody) {
    const devId = (rawBody as { device_id?: unknown }).device_id;
    if (typeof devId === "string" && (await timingSafeEqualStr(devId, config.pingToken))) {
      return true;
    }
  }

  const auth = request.headers.get("Authorization") ?? "";

  if (auth.startsWith("Bearer ")) {
    const token = auth.slice("Bearer ".length).trim();
    if (await timingSafeEqualStr(token, config.pingToken)) return true;
  }

  if (auth.startsWith("Basic ")) {
    try {
      const decoded = new TextDecoder().decode(fromBase64(auth.slice("Basic ".length).trim()));
      const idx = decoded.indexOf(":");
      if (idx !== -1) {
        const password = decoded.slice(idx + 1);
        if (await timingSafeEqualStr(password, config.pingToken)) return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

async function ensureBootstrapFromEnv(env: Env): Promise<AppConfig | null> {
  await ensureSchema(env.DB);
  let config = await getConfig(env.DB, env.ENCRYPTION_KEY);
  if (!config && env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.length >= 8) {
    config = await claimInstance(env.DB, env.ADMIN_PASSWORD);
  }
  return config;
}

async function requireSession(request: Request, config: AppConfig): Promise<boolean> {
  return verifySessionToken(config.sessionSecret, getCookie(request, SESSION_COOKIE));
}

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const config = await getConfig(env.DB, env.ENCRYPTION_KEY);
    if (!config) return;
    await pruneExpiredData(env.DB);
    const events = await evaluateVisitCronTick(env);
    if (events.length > 0) {
      ctx.waitUntil(dispatchEvents(env, events));
    }
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/health") {
      return noStoreJson({ ok: true });
    }

    if (path === "/manifest.json") {
      return Response.json({
        name: "Whereabouts",
        short_name: "Whereabouts",
        start_url: "/setup",
        display: "standalone",
        background_color: "#0e0e10",
        theme_color: "#0e0e10",
      });
    }

    if (
      path === "/.well-known/oauth-protected-resource" ||
      path === "/.well-known/oauth-protected-resource/mcp"
    ) {
      return handleProtectedResourceMetadata(url);
    }
    if (path === "/.well-known/oauth-authorization-server") {
      return handleAuthorizationServerMetadata(url);
    }

    if (path === "/oauth/register" && request.method === "POST") {
      return handleOAuthRegister(request, env);
    }
    if (path === "/oauth/authorize" && (request.method === "GET" || request.method === "POST")) {
      return handleOAuthAuthorize(request, env, url);
    }
    if (path === "/oauth/token" && request.method === "POST") {
      return handleOAuthToken(request, env);
    }

    if (path === "/mcp") {
      return handleMcpRequest(request, env, url, null);
    }
    if (path.startsWith("/mcp/")) {
      const pathToken = decodeURIComponent(path.slice("/mcp/".length));
      return handleMcpRequest(request, env, url, pathToken || null);
    }

    const config = await ensureBootstrapFromEnv(env);

    if (path === "/ping") {
      if (request.method !== "POST") {
        return new Response("Method Not Allowed (use POST)", { status: 405 });
      }
      if (!config) return noStoreJson({ error: "server_not_initialized" }, 503);

      const ip = getClientIp(request);
      const pingRl = await checkRateLimit(env.DB, `ping:${ip}`, PING_RATE_LIMIT, PING_WINDOW_SEC);
      if (!pingRl.allowed) {
        return noStoreJson({ error: "rate_limited" }, 429, {
          "Retry-After": String(pingRl.retryAfterSec),
        });
      }

      const failLock = await isRateLimited(
        env.DB,
        `ping_auth_fail:${ip}`,
        PING_AUTH_FAIL_LIMIT,
        PING_AUTH_FAIL_WINDOW_SEC,
      );
      if (failLock.limited) {
        return noStoreJson({ error: "rate_limited" }, 429, {
          "Retry-After": String(failLock.retryAfterSec),
        });
      }

      const text = await readBoundedText(request, MAX_PING_BODY_BYTES);
      if (text == null) {
        return noStoreJson({ error: "payload_too_large" }, 413);
      }

      let rawBody: unknown = null;
      let formParams: URLSearchParams | null = null;
      const ct = (request.headers.get("Content-Type") ?? "").toLowerCase();
      const trimmed = text.trim();
      if (ct.includes("application/x-www-form-urlencoded")) {
        formParams = new URLSearchParams(trimmed);
      } else if (ct.includes("application/json") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          rawBody = JSON.parse(trimmed);
        } catch {
          rawBody = null;
        }
      } else if (trimmed.includes("=")) {
        formParams = new URLSearchParams(trimmed);
      }

      if (!(await authenticatePing(request, rawBody, formParams, config))) {
        const failRl = await checkRateLimit(
          env.DB,
          `ping_auth_fail:${ip}`,
          PING_AUTH_FAIL_LIMIT,
          PING_AUTH_FAIL_WINDOW_SEC,
        );
        if (!failRl.allowed) {
          return noStoreJson({ error: "rate_limited" }, 429, {
            "Retry-After": String(failRl.retryAfterSec),
          });
        }
        return noStoreJson({ error: "unauthorized" }, 401, {
          "WWW-Authenticate": 'Basic realm="whereabouts"',
        });
      }

      const { ping, responseBody } = parsePingPayload(rawBody, url, formParams);
      if (!ping) {
        if (responseBody !== undefined) return noStoreJson(responseBody);
        return noStoreJson({ error: "invalid_location_payload" }, 400);
      }

      const cfTz = typeof request.cf?.timezone === "string" ? request.cf.timezone : null;
      const { snapshot, events, staleIgnored } = await ingestPing(env, ping, cfTz, config.sharingMode);
      if (events.length > 0) {
        ctx.waitUntil(dispatchEvents(env, events));
      }

      if (responseBody !== undefined) {
        return noStoreJson(responseBody);
      }
      return noStoreJson({
        ok: true,
        neighborhood: staleIgnored || config.sharingMode !== "normal" ? null : snapshot.neighborhood,
        city: staleIgnored || config.sharingMode === "paused" ? null : snapshot.city,
        country: staleIgnored || config.sharingMode === "paused" ? null : snapshot.country,
        stale_ignored: staleIgnored,
        events_emitted: events.length,
      });
    }

    if (!config) {
      if (path === "/claim" && request.method === "POST") {
        if (!isSameOrigin(request, url)) return noStoreJson({ error: "cross_origin_forbidden" }, 403);
        const form = await request.formData();
        const passphrase = String(form.get("passphrase") ?? "");
        if (passphrase.length < 8) {
          return html(renderClaimPage("Passphrase must be at least 8 characters."), 400);
        }
        try {
          const created = await claimInstance(env.DB, passphrase);
          const token = await signSessionToken(created.sessionSecret);
          return new Response(null, {
            status: 302,
            headers: {
              Location: "/setup",
              "Set-Cookie": sessionCookieHeader(token, url),
            },
          });
        } catch (err) {
          if (err instanceof AlreadyClaimedError) {
            return html(renderLoginPage("This server was already claimed. Sign in to continue."), 409);
          }
          return html(renderClaimPage("Could not initialize server. Please try again."), 500);
        }
      }
      return html(renderClaimPage());
    }

    if (path === "/login" && request.method === "POST") {
      if (!isSameOrigin(request, url)) return noStoreJson({ error: "cross_origin_forbidden" }, 403);
      const rl = await checkRateLimit(
        env.DB,
        `login:${getClientIp(request)}`,
        LOGIN_RATE_LIMIT,
        LOGIN_WINDOW_SEC,
      );
      if (!rl.allowed) {
        return html(
          renderLoginPage("Too many sign-in attempts. Please wait a few minutes and try again."),
          429,
          { "Retry-After": String(rl.retryAfterSec) },
        );
      }
      const form = await request.formData();
      const passphrase = String(form.get("passphrase") ?? "");
      if (!(await verifyPassphrase(config, passphrase))) {
        return html(renderLoginPage("Incorrect passphrase."), 401);
      }
      const token = await signSessionToken(config.sessionSecret);
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/setup",
          "Set-Cookie": sessionCookieHeader(token, url),
        },
      });
    }

    if (path === "/logout" && request.method === "POST") {
      if (!isSameOrigin(request, url)) return noStoreJson({ error: "cross_origin_forbidden" }, 403);
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/",
          "Set-Cookie": sessionCookieHeader("", url, 0),
        },
      });
    }

    const authed = await requireSession(request, config);
    if (!authed) {
      if (path.startsWith("/api/")) return noStoreJson({ error: "unauthorized" }, 401);
      return html(renderLoginPage());
    }

    if (request.method !== "GET" && path.startsWith("/api/") && !isSameOrigin(request, url)) {
      return noStoreJson({ error: "cross_origin_forbidden" }, 403);
    }

    if (path === "/" || path === "/setup") {
      const [latest, subscriptions, dotPreview] = await Promise.all([
        getCurrentLocation(env.DB),
        listActiveSubscriptions(env.DB),
        buildUserLocationPayload(env, config.sharingMode),
      ]);
      const pushWebhook = buildPushWebhookSummary(config, subscriptions);
      return html(
        renderSetupPage({
          origin: url.origin,
          pingToken: config.pingToken,
          mcpToken: config.mcpToken,
          sharingMode: config.sharingMode,
          latest,
          phonePaired: latest?.phonePaired ?? false,
          lastMcpSeenAt: config.lastMcpSeenAt,
          onboardingCompleted: config.onboardingCompletedAt != null,
          subscriptions,
          dotPreview,
          pushWebhook,
          forceGuide: url.searchParams.get("guide") === "1",
        }),
      );
    }

    if (path === "/api/owntracks.otrc" && request.method === "GET") {
      const otrc = buildOwnTracksConfig(url.origin, config.pingToken);
      return new Response(JSON.stringify(otrc, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": 'attachment; filename="whereabouts.otrc"',
          "Cache-Control": "no-store",
        },
      });
    }

    if (path === "/api/status" && request.method === "GET") {
      const [latest, subscriptions, dotPreview] = await Promise.all([
        getCurrentLocation(env.DB),
        listActiveSubscriptions(env.DB),
        buildUserLocationPayload(env, config.sharingMode),
      ]);
      return noStoreJson({
        sharingMode: config.sharingMode,
        latest,
        phonePaired: latest?.phonePaired ?? false,
        lastMcpSeenAt: config.lastMcpSeenAt,
        subscriptionCount: subscriptions.length,
        subscriptions: subscriptions.map((s) => ({ id: s.id, ...describeSubscription(s) })),
        dotPreview,
        pushWebhook: buildPushWebhookSummary(config, subscriptions),
      });
    }

    if (path === "/api/mode" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { mode?: unknown };
      const mode = body.mode;
      if (mode !== "normal" && mode !== "coarse" && mode !== "paused") {
        return noStoreJson({ error: "invalid_mode" }, 400);
      }
      await setSharingMode(env.DB, mode as SharingMode);
      return noStoreJson({ ok: true, mode });
    }

    if (path === "/api/test-ping" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const { ping } = parsePingPayload(body, url);
      if (!ping) return noStoreJson({ error: "invalid_location" }, 400);
      const cfTz = typeof request.cf?.timezone === "string" ? request.cf.timezone : null;
      const { snapshot, events } = await ingestPing(
        env,
        { ...ping, source: "browser" },
        cfTz,
        config.sharingMode,
      );
      if (events.length > 0) ctx.waitUntil(dispatchEvents(env, events));
      return noStoreJson({ ok: true, snapshot, events_emitted: events.length });
    }

    if (path.startsWith("/api/subscriptions/") && request.method === "DELETE") {
      const id = decodeURIComponent(path.slice("/api/subscriptions/".length));
      const deleted = await deleteSubscriptionById(env.DB, id);
      if (!deleted) return noStoreJson({ error: "subscription_not_found" }, 404);
      await markOnboardingCompleted(env.DB);
      return noStoreJson({ ok: true });
    }

    if (path === "/api/push-webhook" && request.method === "POST") {
      const raw = await request.json().catch(() => null);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return noStoreJson({ error: "Invalid JSON body" }, 400);
      }
      const body = raw as { url?: unknown; key?: unknown; watchVisits?: unknown };
      const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
      const suppliedKey = typeof body.key === "string" ? body.key.trim() : "";
      const watchVisits = body.watchVisits !== false;

      if (!rawUrl && !suppliedKey) {
        if (!config.pushWebhookUrl || !config.pushWebhookKey) {
          return noStoreJson({ error: "Webhook URL is required" }, 400);
        }
        const ok = await setPushWebhookVisits(env.DB, watchVisits);
        if (!ok) {
          return noStoreJson({ error: "Push webhook is no longer configured" }, 409);
        }
        return noStoreJson({
          ok: true,
          configured: true,
          host: new URL(config.pushWebhookUrl).host,
          watchVisits,
        });
      }

      if (!rawUrl || !suppliedKey) {
        return noStoreJson(
          { error: "Provide both Webhook URL and Bearer key to save or replace credentials" },
          400,
        );
      }
      const allowTestHttp = env.ALLOW_TEST_WEBHOOK_HTTP === "1";
      let parsed: URL;
      try {
        parsed = validateCallbackUrl(rawUrl, allowTestHttp);
      } catch (err) {
        const msg = err instanceof McpEventError ? err.message : "Invalid webhook URL";
        return noStoreJson({ error: msg }, 400);
      }
      await savePushWebhook(env.DB, env.ENCRYPTION_KEY || config.sessionSecret, {
        url: parsed.toString(),
        key: suppliedKey,
        watchVisits,
      });
      return noStoreJson({ ok: true, configured: true, host: parsed.host, watchVisits });
    }

    if (path === "/api/push-webhook/test" && request.method === "POST") {
      if (!config.pushWebhookUrl || !config.pushWebhookKey) {
        return noStoreJson({ error: "No push webhook configured" }, 400);
      }
      const res = await sendBearerWebhookTest(env, config.pushWebhookUrl, config.pushWebhookKey);
      return noStoreJson(res, res.ok ? 200 : 502);
    }

    if (path === "/api/push-webhook" && request.method === "DELETE") {
      await clearPushWebhook(env.DB);
      return noStoreJson({ ok: true, configured: false });
    }

    if (path === "/api/complete-setup" && request.method === "POST") {
      await markOnboardingCompleted(env.DB);
      return noStoreJson({ ok: true });
    }

    if (path === "/api/rotate" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { which?: unknown };
      const which =
        body.which === "ping" || body.which === "mcp" || body.which === "both" ? body.which : "both";
      await rotateTokens(env.DB, which);
      return noStoreJson({ ok: true });
    }

    return new Response("Not Found", { status: 404 });
  },
};
