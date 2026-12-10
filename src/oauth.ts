import {
  randomToken,
  sha256Base64Url,
  sha256Hex,
  timingSafeEqualStr,
} from "./crypto";
import {
  checkRateLimit,
  consumeOAuthCode,
  getConfig,
  storeOAuthToken,
  validateOAuthToken,
  verifyPassphrase,
} from "./db";
import { sanitizePlaceField } from "./geocode";
import { renderOAuthConsentPage } from "./ui";
import type { Env } from "./types";

const ACCESS_TOKEN_TTL_SEC = 60 * 60 * 24 * 30;
const REFRESH_TOKEN_TTL_SEC = 60 * 60 * 24 * 180;
const AUTH_CODE_TTL_SEC = 60 * 5;
const OAUTH_REGISTER_LIMIT = 20;
const OAUTH_REGISTER_WINDOW_SEC = 3600;
const OAUTH_APPROVE_LIMIT = 10;
const OAUTH_APPROVE_WINDOW_SEC = 15 * 60;

function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
}

function noStoreJson(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

function noStoreHtml(
  body: string,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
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

function isSameOriginPost(request: Request, url: URL): boolean {
  const origin = request.headers.get("Origin");
  if (origin) return origin === url.origin;
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite) return fetchSite === "same-origin" || fetchSite === "none";
  return true;
}

export function getCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function handleProtectedResourceMetadata(url: URL): Response {
  const origin = url.origin;
  return noStoreJson({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: ["location:read"],
  });
}

export function handleAuthorizationServerMetadata(url: URL): Response {
  const origin = url.origin;
  return noStoreJson({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["location:read"],
  });
}

export async function handleOAuthRegister(request: Request, env: Env): Promise<Response> {
  const config = await getConfig(env.DB);
  if (!config) {
    return noStoreJson({ error: "server_not_initialized" }, 503);
  }
  const rl = await checkRateLimit(
    env.DB,
    `oauth_register:${clientIp(request)}`,
    OAUTH_REGISTER_LIMIT,
    OAUTH_REGISTER_WINDOW_SEC,
  );
  if (!rl.allowed) {
    return Response.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return noStoreJson({ error: "invalid_client_metadata" }, 400);
  }
  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((u): u is string => typeof u === "string")
    : [];
  if (redirectUris.length === 0 || redirectUris.length > 10) {
    return noStoreJson({ error: "invalid_redirect_uri" }, 400);
  }
  for (const uri of redirectUris) {
    try {
      const parsed = new URL(uri);
      const isAllowed =
        parsed.protocol === "https:" ||
        (parsed.protocol === "http:" &&
          (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"));
      if (!isAllowed) {
        return noStoreJson({ error: "invalid_redirect_uri" }, 400);
      }
    } catch {
      return noStoreJson({ error: "invalid_redirect_uri" }, 400);
    }
  }

  const clientId = `cli_${randomToken(12)}`;
  const clientName = sanitizePlaceField(body.client_name, 80) ?? "MCP Client";
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO oauth_clients (client_id, client_name, redirect_uris_json, created_at)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(clientId, clientName, JSON.stringify(redirectUris), now)
    .run();

  return noStoreJson(
    {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    201,
  );
}

async function resolveOAuthClient(
  db: D1Database,
  clientId: string,
  redirectUri: string,
): Promise<{ clientId: string; clientName: string; redirectHost: string } | null> {
  let redirUrl: URL;
  try {
    redirUrl = new URL(redirectUri);
  } catch {
    return null;
  }

  const row = await db
    .prepare(`SELECT client_id, client_name, redirect_uris_json FROM oauth_clients WHERE client_id = ?`)
    .bind(clientId)
    .first<{ client_id: string; client_name: string; redirect_uris_json: string }>();

  if (row) {
    const allowed = JSON.parse(row.redirect_uris_json) as string[];
    if (!allowed.includes(redirectUri)) return null;
    return { clientId: row.client_id, clientName: row.client_name, redirectHost: redirUrl.host };
  }

  try {
    const cidUrl = new URL(clientId);
    if (
      cidUrl.protocol === "https:" &&
      redirUrl.protocol === "https:" &&
      cidUrl.origin === redirUrl.origin
    ) {
      return { clientId, clientName: cidUrl.hostname, redirectHost: redirUrl.host };
    }
  } catch {
    return null;
  }
  return null;
}

export async function handleOAuthAuthorize(request: Request, env: Env, url: URL): Promise<Response> {
  const config = await getConfig(env.DB);
  if (!config) {
    return Response.redirect(`${url.origin}/`, 302);
  }

  const isPost = request.method === "POST";
  if (isPost && !isSameOriginPost(request, url)) {
    return new Response("Cross-origin POST forbidden.", { status: 403 });
  }
  const form = isPost ? await request.formData() : null;
  const getParam = (k: string) =>
    isPost ? String(form?.get(k) ?? "") : (url.searchParams.get(k) ?? "");

  const clientId = getParam("client_id");
  const redirectUri = getParam("redirect_uri");
  const responseType = getParam("response_type");
  const state = getParam("state");
  const codeChallenge = getParam("code_challenge");
  const codeChallengeMethod = getParam("code_challenge_method") || "S256";
  const scope = getParam("scope") || "location:read";

  if (
    responseType !== "code" ||
    !clientId ||
    !redirectUri ||
    !codeChallenge ||
    codeChallengeMethod !== "S256"
  ) {
    return new Response("Invalid OAuth authorization request (PKCE S256 required).", {
      status: 400,
    });
  }

  const client = await resolveOAuthClient(env.DB, clientId, redirectUri);
  if (!client) {
    return new Response("Unknown OAuth client or mismatched redirect_uri.", { status: 400 });
  }

  if (isPost) {
    const decision = String(form?.get("decision") ?? "approve");
    if (decision === "deny") {
      const denyUrl = new URL(redirectUri);
      denyUrl.searchParams.set("error", "access_denied");
      if (state) denyUrl.searchParams.set("state", state);
      return Response.redirect(denyUrl.toString(), 302);
    }

    const rl = await checkRateLimit(
      env.DB,
      `login:${clientIp(request)}`,
      OAUTH_APPROVE_LIMIT,
      OAUTH_APPROVE_WINDOW_SEC,
    );
    if (!rl.allowed) {
      return noStoreHtml(
        renderOAuthConsentPage({
          clientName: client.clientName,
          redirectHost: client.redirectHost,
          clientId,
          redirectUri,
          state,
          codeChallenge,
          codeChallengeMethod,
          scope,
          error: "Too many attempts. Please wait a few minutes and try again.",
        }),
        429,
        { "Retry-After": String(rl.retryAfterSec) },
      );
    }

    const passphrase = String(form?.get("passphrase") ?? "");
    const ok = await verifyPassphrase(config, passphrase);
    if (!ok) {
      return noStoreHtml(
        renderOAuthConsentPage({
          clientName: client.clientName,
          redirectHost: client.redirectHost,
          clientId,
          redirectUri,
          state,
          codeChallenge,
          codeChallengeMethod,
          scope,
          error: "Incorrect passphrase.",
        }),
        401,
      );
    }

    const code = randomToken(24);
    const codeHash = await sha256Hex(code);
    const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_SEC * 1000).toISOString();
    await env.DB.prepare(
      `INSERT INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, code_challenge_method, scope, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(codeHash, clientId, redirectUri, codeChallenge, codeChallengeMethod, scope, expiresAt)
      .run();

    const callback = new URL(redirectUri);
    callback.searchParams.set("code", code);
    if (state) callback.searchParams.set("state", state);
    return Response.redirect(callback.toString(), 302);
  }

  return noStoreHtml(
    renderOAuthConsentPage({
      clientName: client.clientName,
      redirectHost: client.redirectHost,
      clientId,
      redirectUri,
      state,
      codeChallenge,
      codeChallengeMethod,
      scope,
    }),
  );
}

export async function handleOAuthToken(request: Request, env: Env): Promise<Response> {
  const config = await getConfig(env.DB);
  if (!config) return noStoreJson({ error: "invalid_grant" }, 400);

  let params: URLSearchParams;
  const contentType = request.headers.get("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as Record<string, string>;
    params = new URLSearchParams(body);
  } else {
    params = new URLSearchParams(await request.text());
  }

  const grantType = params.get("grant_type");

  if (grantType === "authorization_code") {
    const code = params.get("code") ?? "";
    const redirectUri = params.get("redirect_uri") ?? "";
    const clientId = params.get("client_id") ?? "";
    const codeVerifier = params.get("code_verifier") ?? "";

    const row = await consumeOAuthCode(env.DB, await sha256Hex(code));

    if (!row || row.expires_at <= new Date().toISOString()) {
      return noStoreJson({ error: "invalid_grant" }, 400);
    }
    if (row.redirect_uri !== redirectUri || (clientId && row.client_id !== clientId)) {
      return noStoreJson({ error: "invalid_grant" }, 400);
    }
    const derivedChallenge = await sha256Base64Url(codeVerifier);
    if (!(await timingSafeEqualStr(derivedChallenge, row.code_challenge))) {
      return noStoreJson({ error: "invalid_grant" }, 400);
    }

    const accessToken = `at_${randomToken(32)}`;
    const refreshToken = `rt_${randomToken(32)}`;
    await storeOAuthToken(env.DB, accessToken, "access", row.client_id, row.scope, ACCESS_TOKEN_TTL_SEC);
    await storeOAuthToken(env.DB, refreshToken, "refresh", row.client_id, row.scope, REFRESH_TOKEN_TTL_SEC);

    return noStoreJson({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SEC,
      refresh_token: refreshToken,
      scope: row.scope,
    });
  }

  if (grantType === "refresh_token") {
    const refreshToken = params.get("refresh_token") ?? "";
    const existing = await validateOAuthToken(env.DB, refreshToken, "refresh");
    if (!existing) {
      return noStoreJson({ error: "invalid_grant" }, 400);
    }
    const accessToken = `at_${randomToken(32)}`;
    await storeOAuthToken(
      env.DB,
      accessToken,
      "access",
      existing.clientId,
      existing.scope,
      ACCESS_TOKEN_TTL_SEC,
    );
    return noStoreJson({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SEC,
      refresh_token: refreshToken,
      scope: existing.scope,
    });
  }

  return noStoreJson({ error: "unsupported_grant_type" }, 400);
}
