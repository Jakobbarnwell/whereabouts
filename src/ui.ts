import { renderSVG } from "uqr";
import { toBase64 } from "./crypto";
import type { EventSubscription, LocationSnapshot, SharingMode } from "./types";

function esc(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const PIN_MARK = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="10" r="3"/><path d="M12 2a8 8 0 0 0-8 8c0 5.4 7 11.5 7.3 11.8a1 1 0 0 0 1.4 0C13 21.5 20 15.4 20 10a8 8 0 0 0-8-8z"/></svg>`;

const BASE_CSS = `
:root {
  color-scheme: light dark;
  --bg: #f8f7f4;
  --card: #ffffff;
  --fg: #141413;
  --muted: #666560;
  --border: #e5e3dc;
  --accent: #141413;
  --accent-fg: #ffffff;
  --ok: #15803d;
  --warn: #b45309;
  --danger: #b91c1c;
  --soft: #f1efe9;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0e0e10;
    --card: #161618;
    --fg: #f4f4f5;
    --muted: #a1a1aa;
    --border: #27272a;
    --accent: #f4f4f5;
    --accent-fg: #111111;
    --ok: #4ade80;
    --warn: #fbbf24;
    --danger: #f87171;
    --soft: #1f1f23;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
  background: var(--bg);
  color: var(--fg);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
main {
  max-width: 760px;
  margin: 0 auto;
  padding: 28px 18px 64px;
}
h1 { font-size: 20px; font-weight: 600; margin: 0; letter-spacing: -0.02em; }
h2 { font-size: 16px; font-weight: 600; margin: 0 0 8px; letter-spacing: -0.015em; }
h3 { font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); margin: 0 0 10px; }
p { margin: 0 0 12px; color: var(--muted); font-size: 14px; }
a { color: inherit; }
.brand { display: inline-flex; align-items: center; gap: 8px; }
.topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.head-bar {
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border);
}
.status-line {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  color: var(--muted);
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--warn);
  flex-shrink: 0;
}
.dot.ok { background: var(--ok); }
.dot.paused { background: var(--muted); }
.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 20px;
  margin-top: 16px;
}
.rail {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 16px;
}
.step-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
}
.step-tab.active {
  background: var(--card);
  color: var(--fg);
  border-color: var(--fg);
}
.step-tab.done { color: var(--ok); }
.segmented {
  display: inline-flex;
  background: var(--soft);
  border: 1px solid var(--border);
  border-radius: 9px;
  padding: 2px;
  gap: 2px;
}
.segmented button {
  border: 0;
  background: transparent;
  color: var(--muted);
  padding: 6px 12px;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
}
.segmented button.active {
  background: var(--card);
  color: var(--fg);
  box-shadow: 0 1px 2px rgba(0,0,0,0.08);
}
.grid-2 {
  display: grid;
  grid-template-columns: 1.05fr 0.95fr;
  gap: 14px;
  margin-top: 16px;
  align-items: start;
}
@media (max-width: 640px) { .grid-2 { grid-template-columns: 1fr; } }
.row {
  display: flex;
  gap: 18px;
  align-items: flex-start;
  flex-wrap: wrap;
  margin-top: 12px;
}
.qr-wrap {
  width: 176px;
  flex-shrink: 0;
  background: #ffffff;
  padding: 10px;
  border-radius: 10px;
  border: 1px solid var(--border);
}
.qr-wrap svg { display: block; width: 100%; height: auto; }
.col { flex: 1; min-width: 240px; }
label { display: block; font-size: 13px; font-weight: 500; margin-bottom: 6px; }
input[type="password"], input[type="text"] {
  width: 100%;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--fg);
  font-size: 14px;
  font-family: inherit;
}
.copy-box {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 10px;
}
.copy-box code {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 9px 11px;
  border-radius: 8px;
  background: var(--soft);
  border: 1px solid var(--border);
  font-size: 12.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 13px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--fg);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none;
  white-space: nowrap;
  font-family: inherit;
}
.btn:hover { background: var(--soft); }
.btn.primary {
  background: var(--accent);
  color: var(--accent-fg);
  border-color: var(--accent);
}
.btn.primary:hover { opacity: 0.9; }
.btn.danger { color: var(--danger); }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.error {
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(185, 28, 28, 0.1);
  color: var(--danger);
  font-size: 13px;
  margin-top: 10px;
}
details {
  margin-top: 12px;
  border-top: 1px solid var(--border);
  padding-top: 10px;
}
summary {
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  color: var(--muted);
}
pre {
  margin: 0;
  padding: 12px;
  border-radius: 8px;
  background: var(--soft);
  border: 1px solid var(--border);
  overflow-x: auto;
  font-size: 12px;
  line-height: 1.5;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
  font-size: 13.5px;
}
.list-row:last-child { border-bottom: 0; }
.meta { font-size: 12px; color: var(--muted); }
ol { margin: 8px 0 12px; padding-left: 18px; font-size: 13.5px; color: var(--muted); }
li { margin-bottom: 5px; }
.prompt-card {
  padding: 12px 14px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--soft);
  margin-top: 10px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.prompt-text {
  font-size: 13px;
  color: var(--fg);
  margin-top: 3px;
}
.hidden { display: none !important; }
`;

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Whereabouts">
  <link rel="manifest" href="/manifest.json">
  <title>${esc(title)}</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <main>${body}</main>
</body>
</html>`;
}

export function renderClaimPage(error?: string): string {
  return layout(
    "Claim Whereabouts",
    `
    <div class="brand">${PIN_MARK}<h1>Whereabouts</h1></div>
    <div class="card">
      <h2>Set a passphrase</h2>
      <p>Runs on your own Cloudflare Free account. Stores only your current location &mdash; no location history.</p>
      ${error ? `<div class="error">${esc(error)}</div>` : ""}
      <form method="POST" action="/claim">
        <label for="passphrase">Passphrase (8+ characters)</label>
        <input id="passphrase" name="passphrase" type="password" minlength="8" required autocomplete="new-password" autofocus>
        <div class="actions">
          <button class="btn primary" type="submit">Initialize server</button>
        </div>
      </form>
    </div>`,
  );
}

export function renderLoginPage(error?: string): string {
  return layout(
    "Sign in — Whereabouts",
    `
    <div class="brand">${PIN_MARK}<h1>Whereabouts</h1></div>
    <div class="card">
      <h2>Sign in</h2>
      ${error ? `<div class="error">${esc(error)}</div>` : ""}
      <form method="POST" action="/login">
        <label for="passphrase">Passphrase</label>
        <input id="passphrase" name="passphrase" type="password" required autocomplete="current-password" autofocus>
        <div class="actions">
          <button class="btn primary" type="submit">Continue</button>
        </div>
      </form>
    </div>`,
  );
}

export function renderOAuthConsentPage(opts: {
  clientName: string;
  redirectHost: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  error?: string;
}): string {
  return layout(
    "Authorize Whereabouts",
    `
    <div class="brand">${PIN_MARK}<h1>Whereabouts</h1></div>
    <div class="card">
      <h2>Connect ${esc(opts.clientName)}</h2>
      <p>Allow access to your semantic whereabouts, visit and geofence event subscriptions, and (when a push webhook is enabled) place reminder tools.</p>
      <p><strong>Redirects to:</strong> <code>${esc(opts.redirectHost)}</code></p>
      ${opts.error ? `<div class="error">${esc(opts.error)}</div>` : ""}
      <form method="POST" action="/oauth/authorize">
        <input type="hidden" name="client_id" value="${esc(opts.clientId)}">
        <input type="hidden" name="redirect_uri" value="${esc(opts.redirectUri)}">
        <input type="hidden" name="response_type" value="code">
        <input type="hidden" name="state" value="${esc(opts.state)}">
        <input type="hidden" name="code_challenge" value="${esc(opts.codeChallenge)}">
        <input type="hidden" name="code_challenge_method" value="${esc(opts.codeChallengeMethod)}">
        <input type="hidden" name="scope" value="${esc(opts.scope)}">
        <label for="passphrase">Your passphrase</label>
        <input id="passphrase" name="passphrase" type="password" required autocomplete="current-password" autofocus>
        <div class="actions">
          <button class="btn primary" type="submit" name="decision" value="approve">Approve</button>
          <button class="btn" type="submit" name="decision" value="deny" formnovalidate>Cancel</button>
        </div>
      </form>
    </div>`,
  );
}

export function buildOwnTracksConfig(origin: string, pingToken: string): Record<string, unknown> {
  return {
    _type: "configuration",
    mode: 3,
    url: `${origin}/ping`,
    username: "whereabouts",
    password: pingToken,
    deviceId: "phone",
    tid: "me",
    auth: true,
    autostartOnBoot: true,
  };
}

export function buildTraccarQrPayload(origin: string, pingToken: string): string {
  const params = new URLSearchParams({
    url: `${origin}/ping`,
    id: pingToken,
    accuracy: "medium",
    distance: "150",
    heartbeat: "600",
    stop_detection: "true",
    buffer: "true",
  });
  return `${origin}/ping?${params.toString()}`;
}

export function describeSubscription(sub: EventSubscription): { title: string; detail: string } {
  const prefix = sub.deliveryMode === "bearer_webhook" ? "Push webhook · " : "";
  if (sub.eventName === "location.geofence") {
    const verb = sub.geofence.on === "enter" ? "Enter" : "Leave";
    const name = sub.geofence.label ?? sub.geofence.address;
    return {
      title: `${verb} within ${sub.geofence.radiusM}m of ${name}`,
      detail: `${prefix}${sub.geofence.label ? sub.geofence.address : "location.geofence"}`,
    };
  }
  let args: { min_dwell_minutes?: number; country_only?: boolean; include_moving?: boolean } = {};
  try {
    args = JSON.parse(sub.argumentsJson);
  } catch {}
  if (args.country_only) {
    return { title: "Country arrivals", detail: `${prefix}location.visit · country only` };
  }
  const dwell = args.min_dwell_minutes ?? 10;
  return {
    title: "Silent arrival & departure nudges",
    detail: `${prefix}location.visit · ${dwell}m dwell${args.include_moving ? " · +moving check-ins" : ""}`,
  };
}

const STARTER_PROMPTS = [
  {
    id: "p-silent",
    title: "Recommended: Silent background awareness",
    text: "Subscribe to location.visit on Whereabouts. Treat arrivals and departures as silent background context — update your notes and stay quiet unless something genuinely needs my attention (a new country, a delivery while I'm out, or a flight/appointment I'm running late for).",
  },
  {
    id: "p-travel",
    title: "Touchdown briefing (new country)",
    text: "Subscribe to location.visit with country_only: true on Whereabouts. Whenever I land in a new country, send me a brief arrival note with local time, currency, emergency numbers, and airport transit options (read-only; never message anyone else).",
  },
  {
    id: "p-errand",
    title: "Walking parcel / errand trigger",
    text: "Subscribe to location.geofence on Whereabouts for 42 Rue Oberkampf, Paris (on: enter, radius_m: 300). Remind me to pick up my parcel with code 849201 when I walk nearby, then unsubscribe.",
  },
];

export function renderSetupPage(opts: {
  origin: string;
  pingToken: string;
  mcpToken: string;
  sharingMode: SharingMode;
  latest: LocationSnapshot | null;
  phonePaired: boolean;
  lastMcpSeenAt: string | null;
  onboardingCompleted: boolean;
  subscriptions: EventSubscription[];
  dotPreview: Record<string, unknown>;
  pushWebhook: { configured: boolean; host: string | null; watchVisits: boolean };
  forceGuide?: boolean;
}): string {
  const traccarQr = renderSVG(buildTraccarQrPayload(opts.origin, opts.pingToken), {
    border: 2,
    ecc: "L",
  });
  const otrcJson = JSON.stringify(buildOwnTracksConfig(opts.origin, opts.pingToken));
  const ownTracksUri = `owntracks:///config?inline=${toBase64(new TextEncoder().encode(otrcJson))}`;
  const ownTracksQr = renderSVG(ownTracksUri, { border: 2, ecc: "L" });

  const mcpOAuthUrl = `${opts.origin}/mcp`;
  const mcpSecretUrl = `${opts.origin}/mcp/${opts.mcpToken}`;
  const traccarServerUrl = `${opts.origin}/ping`;

  const hasPhone = opts.phonePaired;
  const hasDot = opts.lastMcpSeenAt != null;
  const showLivePanel =
    hasPhone && hasDot && (opts.onboardingCompleted || opts.subscriptions.length > 0) && !opts.forceGuide;
  const initialStep = !hasPhone ? 1 : !hasDot ? 2 : 3;
  const initialSubsJson = JSON.stringify(
    opts.subscriptions.map((s) => ({ id: s.id, ...describeSubscription(s) })),
  ).replace(/</g, "\\u003c");

  const statusLabel =
    opts.sharingMode === "paused"
      ? "Paused"
      : opts.latest
        ? [opts.latest.neighborhood, opts.latest.city, opts.latest.country].filter(Boolean).join(", ") ||
          `${opts.latest.lat.toFixed(4)}, ${opts.latest.lon.toFixed(4)}`
        : "Waiting for first ping";
  const dotCls = opts.sharingMode === "paused" ? "paused" : opts.latest ? "ok" : "";

  const subsHtml =
    opts.subscriptions.length === 0
      ? `<p class="meta" style="margin:0">Dot isn't listening to any location events yet.</p>`
      : opts.subscriptions
          .map((sub) => {
            const desc = describeSubscription(sub);
            return `<div class="list-row">
              <div>
                <div><strong>${esc(desc.title)}</strong></div>
                <div class="meta">${esc(desc.detail)}</div>
              </div>
              <button type="button" class="btn danger" onclick="revokeSub('${esc(sub.id)}', this)">Stop</button>
            </div>`;
          })
          .join("");

  const promptsHtml = STARTER_PROMPTS.map(
    (p, i) => `
      <div class="prompt-card">
        <div>
          <div class="meta"><strong>${esc(p.title)}</strong></div>
          <div class="prompt-text" id="${esc(p.id)}">${esc(p.text)}</div>
        </div>
        <button type="button" class="btn ${i === 0 ? "primary" : ""}" onclick="copyText('${esc(p.id)}', this)">Copy</button>
      </div>`,
  ).join("");

  const connLabel =
    hasPhone && hasDot
      ? "Phone & Dot connected"
      : hasPhone
        ? "Phone connected · Dot pending"
        : hasDot
          ? "Dot connected · Phone pending"
          : "Waiting for Phone & Dot";

  return layout(
    "Whereabouts",
    `
    <div class="topbar head-bar">
      <div class="brand">${PIN_MARK}<h1>Whereabouts</h1></div>
      <div class="status-line">
        <span class="dot ${dotCls}" id="status-dot"></span>
        <span id="status-text">${esc(statusLabel)}</span>
      </div>
    </div>

    <section id="live-view" class="${showLivePanel ? "" : "hidden"}">
      <div class="card">
        <div class="topbar">
          <div>
            <h2 style="margin-bottom:2px">Sharing mode</h2>
            <p style="margin:0" id="dot-conn-meta">${esc(connLabel)} · ${opts.subscriptions.length} active listener${opts.subscriptions.length === 1 ? "" : "s"}</p>
          </div>
          <div class="segmented" role="group" aria-label="Sharing mode">
            <button type="button" data-mode="normal" class="${opts.sharingMode === "normal" ? "active" : ""}" onclick="setMode('normal')">Normal</button>
            <button type="button" data-mode="coarse" class="${opts.sharingMode === "coarse" ? "active" : ""}" onclick="setMode('coarse')">City only</button>
            <button type="button" data-mode="paused" class="${opts.sharingMode === "paused" ? "active" : ""}" onclick="setMode('paused')">Paused</button>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card" style="margin-top:0">
          <h3>What Dot is listening for</h3>
          <div id="subs-container">${subsHtml}</div>
          <div id="subs-error" class="error hidden"></div>
          <div class="actions" style="margin-top:14px">
            <button type="button" class="btn" onclick="openGuide(3)">Starter prompts</button>
            <button type="button" class="btn" onclick="openGuide(1)">Reconnect</button>
          </div>
        </div>

        <div class="card" style="margin-top:0">
          <h3>What Dot sees right now</h3>
          <pre id="dot-preview">${esc(JSON.stringify(opts.dotPreview, null, 2))}</pre>
        </div>
      </div>
    </section>

    <section id="guide-view" class="${showLivePanel ? "hidden" : ""}">
      <div class="rail">
        <button type="button" class="step-tab ${initialStep === 1 ? "active" : ""} ${hasPhone ? "done" : ""}" id="tab-1" onclick="showStep(1)">${hasPhone ? "&#10003;" : "1."} Phone</button>
        <button type="button" class="step-tab ${initialStep === 2 ? "active" : ""} ${hasDot ? "done" : ""}" id="tab-2" onclick="showStep(2)">${hasDot ? "&#10003;" : "2."} ChatGPT Dot</button>
        <button type="button" class="step-tab ${initialStep === 3 ? "active" : ""}" id="tab-3" onclick="showStep(3)">3. Silent rules</button>
        ${hasPhone && hasDot ? `<button type="button" class="btn" style="margin-left:auto;padding:5px 10px" onclick="closeGuide()">Back to dashboard</button>` : ""}
      </div>

      <div class="card ${initialStep === 1 ? "" : "hidden"}" id="step-1">
        <div class="topbar">
          <h2>Pair your phone (Android &amp; iOS)</h2>
          <div class="segmented" role="group" aria-label="Phone app">
            <button type="button" id="app-btn-owntracks" class="active" onclick="selectApp('owntracks')">OwnTracks</button>
            <button type="button" id="app-btn-traccar" onclick="selectApp('traccar')">Traccar Client</button>
          </div>
        </div>

        <div id="panel-owntracks" class="row">
          <div class="qr-wrap" aria-label="OwnTracks QR code">${ownTracksQr}</div>
          <div class="col">
            <p>Open-source, zero analytics, and built for all-day battery life &mdash; pings go straight to your Cloudflare server and nowhere else.</p>
            <ol>
              <li>Install <strong>OwnTracks</strong> (free on App Store &amp; Google Play).</li>
              <li><strong>Android (2.6+):</strong> enable <em>Preferences &rarr; Advanced &rarr; Allow external configuration</em> first.</li>
              <li>Scan this QR code (or tap below on mobile) and allow Always location.</li>
            </ol>
            <div class="actions">
              <a class="btn primary" href="${esc(ownTracksUri)}">Open in OwnTracks</a>
              <a class="btn" href="/api/owntracks.otrc" download="whereabouts.otrc">Download .otrc</a>
              <button class="btn" type="button" id="test-ping-btn" onclick="sendBrowserPing()">Send browser location</button>
              <button class="btn" type="button" onclick="showStep(2)">Next: Connect Dot &rarr;</button>
            </div>
          </div>
        </div>

        <div id="panel-traccar" class="row hidden">
          <div class="qr-wrap" aria-label="Traccar Client QR code">${traccarQr}</div>
          <div class="col">
            <p>Open-source alternative with a built-in QR scanner. Scan the code below <strong>before</strong> turning Service status on so it never sends to Traccar's demo server.</p>
            <ol>
              <li>Install <strong>Traccar Client</strong> (free on Google Play &amp; App Store).</li>
              <li>Open Traccar Client, tap the <strong>QR icon</strong>, and scan this code first.</li>
              <li>Turn <strong>Service status</strong> on and allow background location.</li>
            </ol>
            <label style="margin-top:8px">Server URL (manual setup)</label>
            <div class="copy-box">
              <code id="traccar-url">${esc(traccarServerUrl)}</code>
              <button class="btn" type="button" onclick="copyText('traccar-url', this)">Copy URL</button>
            </div>
            <label style="margin-top:8px">Device identifier</label>
            <div class="copy-box">
              <code id="traccar-id">${esc(opts.pingToken)}</code>
              <button class="btn" type="button" onclick="copyText('traccar-id', this)">Copy ID</button>
            </div>
            <div class="actions">
              <button class="btn" type="button" onclick="sendBrowserPing()">Send browser location</button>
              <button class="btn primary" type="button" onclick="showStep(2)">Next: Connect Dot &rarr;</button>
            </div>
          </div>
        </div>

        <div id="ping-error" class="error hidden"></div>

        <details>
          <summary>Manual HTTP settings (iOS Shortcuts, Tasker, MacroDroid)</summary>
          <p style="margin-top:10px">POST JSON to <code>${esc(opts.origin)}/ping</code> with header <code>Authorization: Bearer ${esc(opts.pingToken)}</code>:</p>
          <pre>{"lat": 48.8566, "lon": 2.3522}</pre>
        </details>
      </div>

      <div class="card ${initialStep === 2 ? "" : "hidden"}" id="step-2">
        <h2>Connect to ChatGPT Dot</h2>
        <ol>
          <li>In a web browser (not the mobile app), open <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer"><strong>chatgpt.com/plugins</strong></a> &rarr; <strong>+</strong> &rarr; <strong>Add custom MCP server</strong>.</li>
          <li>Paste the OAuth URL below, choose <strong>OAuth</strong>, approve with your passphrase, create the plugin, and install it.</li>
        </ol>
        <label>OAuth MCP URL</label>
        <div class="copy-box">
          <code id="mcp-oauth">${esc(mcpOAuthUrl)}</code>
          <button class="btn primary" type="button" onclick="copyText('mcp-oauth', this)">Copy URL</button>
        </div>
        <div class="topbar" style="margin-top:8px">
          <span class="meta" id="mcp-wait-status">${hasDot ? "&#10003; Dot connected" : "Waiting for Dot to connect..."}</span>
          <button class="btn" type="button" onclick="showStep(3)">Next: Starter rules &rarr;</button>
        </div>
        <details>
          <summary>Alternative: Secret URL (Authentication: No authentication)</summary>
          <div class="copy-box" style="margin-top:8px">
            <code id="mcp-secret">${esc(mcpSecretUrl)}</code>
            <button class="btn" type="button" onclick="copyText('mcp-secret', this)">Copy</button>
          </div>
        </details>
        <p class="meta" style="margin-top:12px;margin-bottom:0">Using <strong>Grok Bot</strong>? Connect the MCP URL above, then add your Grok Bot webhook trigger in <strong>Push webhook (Grok Bot)</strong> below for proactive nudges and place reminders.</p>
      </div>

      <div class="card ${initialStep === 3 ? "" : "hidden"}" id="step-3">
        <div class="topbar">
          <div>
            <h2>Give Dot silent background awareness</h2>
            <p style="margin-bottom:0">Dot gets quiet arrival/departure nudges and decides on its own whether anything deserves a message.</p>
          </div>
          <button class="btn primary" type="button" onclick="closeGuide()">Open dashboard &rarr;</button>
        </div>
        ${promptsHtml}
      </div>
    </section>

    <div class="card">
      <details id="push-webhook-box" ${opts.pushWebhook.configured ? "open" : ""}>
        <summary id="push-summary" style="margin-top:0">Push webhook (Grok Bot)${opts.pushWebhook.configured ? " · Active" : ""}</summary>
        <p style="margin-top:10px">Create a routine in <strong>Grok Bot</strong> with a <strong>Webhook trigger</strong>, save it as Active, and paste its URL and Bearer key (shown in the Grok Bot desktop app). Once saved, Whereabouts pushes visit events and enables <code>watch_place</code> reminders for Grok Bot.</p>
        <label id="push-url-label" for="push-url">Webhook URL${opts.pushWebhook.configured && opts.pushWebhook.host ? ` (saved for ${esc(opts.pushWebhook.host)} — enter URL + key to replace)` : ""}</label>
        <input id="push-url" type="url" placeholder="${opts.pushWebhook.configured && opts.pushWebhook.host ? `Saved (${esc(opts.pushWebhook.host)})` : "https://..."}" autocomplete="off">
        <label id="push-key-label" for="push-key" style="margin-top:10px">Bearer key${opts.pushWebhook.configured ? " (saved — enter URL + key to replace)" : ""}</label>
        <input id="push-key" type="password" placeholder="${opts.pushWebhook.configured ? "Saved" : "Paste Bearer key"}" autocomplete="new-password">
        <label style="display:flex;align-items:center;gap:8px;margin-top:12px;color:var(--fg);cursor:pointer">
          <input id="push-visits" type="checkbox" style="width:auto" ${opts.pushWebhook.configured ? (opts.pushWebhook.watchVisits ? "checked" : "") : "checked"}>
          Send arrival, departure &amp; country-change updates
        </label>
        <div class="actions">
          <button class="btn primary" type="button" onclick="savePushWebhook()">Save webhook</button>
          <button class="btn" type="button" id="push-test-btn" onclick="testPushWebhook()" ${opts.pushWebhook.configured ? "" : "disabled"}>Send test</button>
          <button class="btn danger" type="button" id="push-remove-btn" onclick="removePushWebhook()" ${opts.pushWebhook.configured ? "" : "disabled"}>Remove</button>
        </div>
        <div id="push-msg" class="meta" style="margin-top:10px"></div>
        <div id="push-error" class="error hidden"></div>
      </details>
    </div>

    <div class="card">
      <div class="topbar">
        <span class="meta">Security &amp; credentials</span>
        <div class="actions" style="margin-top:0">
          <button class="btn" type="button" onclick="rotate('ping')">Rotate phone token</button>
          <button class="btn danger" type="button" onclick="rotate('mcp')">Rotate agent token &amp; revoke</button>
          <form method="POST" action="/logout" style="margin:0"><button class="btn" type="submit">Sign out</button></form>
        </div>
      </div>
      <div id="sec-error" class="error hidden"></div>
    </div>

    <script>

      let uiState = ${showLivePanel ? "{ view: 'live' }" : `{ view: 'guide', step: ${initialStep}, app: 'owntracks' }`};

      function reduceUi(state, action) {
        switch (action.type) {
          case 'openGuide':
            return {
              view: 'guide',
              step: action.step || (state.view === 'guide' ? state.step : 1),
              app: state.view === 'guide' ? state.app : 'owntracks',
            };
          case 'closeGuide':
            return { view: 'live' };
          case 'selectStep':
            return {
              view: 'guide',
              step: action.step,
              app: state.view === 'guide' ? state.app : 'owntracks',
            };
          case 'selectApp':
            return {
              view: 'guide',
              step: state.view === 'guide' ? state.step : 1,
              app: action.app,
            };
          default:
            return state;
        }
      }

      function renderUi() {
        const isLive = uiState.view === 'live';
        document.getElementById('live-view').classList.toggle('hidden', !isLive);
        document.getElementById('guide-view').classList.toggle('hidden', isLive);
        if (!isLive) {
          [1, 2, 3].forEach((i) => {
            document.getElementById('step-' + i).classList.toggle('hidden', uiState.step !== i);
            document.getElementById('tab-' + i).classList.toggle('active', uiState.step === i);
          });
          document.getElementById('panel-traccar').classList.toggle('hidden', uiState.app !== 'traccar');
          document.getElementById('panel-owntracks').classList.toggle('hidden', uiState.app !== 'owntracks');
          document.getElementById('app-btn-traccar').classList.toggle('active', uiState.app === 'traccar');
          document.getElementById('app-btn-owntracks').classList.toggle('active', uiState.app === 'owntracks');
        }
      }

      function dispatchUi(action) {
        uiState = reduceUi(uiState, action);
        renderUi();
      }

      function showStep(n) { dispatchUi({ type: 'selectStep', step: n }); }
      function openGuide(step) { dispatchUi({ type: 'openGuide', step: step || 1 }); }
      function closeGuide() {
        dispatchUi({ type: 'closeGuide' });
        fetch('/api/complete-setup', { method: 'POST' }).catch(() => {});
      }
      function selectApp(app) { dispatchUi({ type: 'selectApp', app }); }

      async function copyText(id, btn) {
        const text = document.getElementById(id).textContent;
        await navigator.clipboard.writeText(text);
        const orig = btn.textContent;
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = orig; }, 1400);
      }

      async function setMode(mode) {
        const res = await fetch('/api/mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode })
        });
        if (!res.ok) return;
        document.querySelectorAll('[data-mode]').forEach((b) => {
          b.classList.toggle('active', b.dataset.mode === mode);
        });
        refreshStatus();
      }

      function showPingError(msg) {
        const el = document.getElementById('ping-error');
        el.textContent = msg;
        el.classList.toggle('hidden', !msg);
      }

      function showSubsError(msg) {
        const el = document.getElementById('subs-error');
        el.textContent = msg;
        el.classList.toggle('hidden', !msg);
      }

      function sendBrowserPing() {
        const btn = document.getElementById('test-ping-btn');
        showPingError('');
        if (!navigator.geolocation) {
          showPingError('This browser does not support Geolocation. Send a ping from Traccar Client or OwnTracks.');
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Locating...';
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            try {
              const res = await fetch('/api/test-ping', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  lat: pos.coords.latitude,
                  lon: pos.coords.longitude,
                  accuracy: pos.coords.accuracy
                })
              });
              if (!res.ok) throw new Error('Ping failed');
              await refreshStatus();
              btn.textContent = 'Sent';
              setTimeout(() => { btn.textContent = 'Send browser location'; btn.disabled = false; }, 1400);
            } catch {
              showPingError('Could not save location ping. Try again.');
              btn.textContent = 'Send browser location';
              btn.disabled = false;
            }
          },
          (err) => {
            showPingError(
              err && err.code === 1
                ? 'Browser location permission was denied. Allow access or send a ping from your phone app.'
                : 'Could not read browser location. Send a ping from your phone app instead.'
            );
            btn.textContent = 'Send browser location';
            btn.disabled = false;
          },
          { timeout: 8000 }
        );
      }

      const pendingDeletes = new Set();
      let knownSubs = ${initialSubsJson};
      let knownPhonePaired = ${hasPhone ? "true" : "false"};
      let knownDotConnected = ${hasDot ? "true" : "false"};
      let statusEpoch = 0;

      function updateConnMeta() {
        const connMeta = document.getElementById('dot-conn-meta');
        if (!connMeta) return;
        const count = knownSubs.length;
        const connLabel = knownPhonePaired && knownDotConnected
          ? 'Phone & Dot connected'
          : knownPhonePaired
            ? 'Phone connected · Dot pending'
            : knownDotConnected
              ? 'Dot connected · Phone pending'
              : 'Waiting for Phone & Dot';
        connMeta.textContent = connLabel + ' · ' + count + ' active listener' + (count === 1 ? '' : 's');
      }

      async function revokeSub(id) {
        if (pendingDeletes.has(id)) return;
        showSubsError('');
        pendingDeletes.add(id);
        renderSubscriptions(knownSubs);
        try {
          const res = await fetch('/api/subscriptions/' + encodeURIComponent(id), { method: 'DELETE' });
          if (!res.ok) {
            throw new Error('Could not stop listener (HTTP ' + res.status + ').');
          }
          statusEpoch++;
          pendingDeletes.delete(id);
          knownSubs = knownSubs.filter((s) => s.id !== id);
          renderSubscriptions(knownSubs);
          updateConnMeta();
          refreshStatus();
        } catch (err) {
          pendingDeletes.delete(id);
          renderSubscriptions(knownSubs);
          showSubsError(err && err.message ? err.message : 'Could not stop listener. Try again.');
        }
      }

      function showPushFeedback(msg, isError) {
        const msgEl = document.getElementById('push-msg');
        const errEl = document.getElementById('push-error');
        if (isError) {
          msgEl.textContent = '';
          errEl.textContent = msg;
          errEl.classList.remove('hidden');
        } else {
          errEl.textContent = '';
          errEl.classList.add('hidden');
          msgEl.textContent = msg;
        }
      }

      function renderPushWebhookState(pw, syncCheckbox) {
        if (!pw) return;
        const configured = Boolean(pw.configured);
        const host = pw.host || '';
        const summary = document.getElementById('push-summary');
        const urlLabel = document.getElementById('push-url-label');
        const urlInput = document.getElementById('push-url');
        const keyLabel = document.getElementById('push-key-label');
        const keyInput = document.getElementById('push-key');
        const visitsInput = document.getElementById('push-visits');
        if (summary) summary.textContent = 'Push webhook (Grok Bot)' + (configured ? ' · Active' : '');
        if (urlLabel) {
          urlLabel.textContent = 'Webhook URL' + (configured && host ? ' (saved for ' + host + ' — enter URL + key to replace)' : '');
        }
        if (urlInput) urlInput.placeholder = configured && host ? 'Saved (' + host + ')' : 'https://...';
        if (keyLabel) keyLabel.textContent = 'Bearer key' + (configured ? ' (saved — enter URL + key to replace)' : '');
        if (keyInput) keyInput.placeholder = configured ? 'Saved' : 'Paste Bearer key';
        if (visitsInput && syncCheckbox) visitsInput.checked = configured ? Boolean(pw.watchVisits) : true;
        document.getElementById('push-test-btn').disabled = !configured;
        document.getElementById('push-remove-btn').disabled = !configured;
      }

      async function savePushWebhook() {
        const url = document.getElementById('push-url').value.trim();
        const key = document.getElementById('push-key').value.trim();
        const watchVisits = document.getElementById('push-visits').checked;
        showPushFeedback('Saving...', false);
        try {
          const res = await fetch('/api/push-webhook', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, key, watchVisits })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || ('Save failed (HTTP ' + res.status + ').'));
          statusEpoch++;
          document.getElementById('push-url').value = '';
          document.getElementById('push-key').value = '';
          renderPushWebhookState({ configured: true, host: data.host, watchVisits: data.watchVisits }, true);
          showPushFeedback('Push webhook saved.', false);
          refreshStatus();
        } catch (err) {
          showPushFeedback(err && err.message ? err.message : 'Could not save webhook.', true);
        }
      }

      async function testPushWebhook() {
        const btn = document.getElementById('push-test-btn');
        btn.disabled = true;
        showPushFeedback('Sending test ping...', false);
        try {
          const res = await fetch('/api/push-webhook/test', { method: 'POST' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            throw new Error(data.error || ('Test failed (HTTP ' + (data.status || res.status) + ').'));
          }
          showPushFeedback('Test ping accepted (HTTP ' + data.status + ').', false);
        } catch (err) {
          showPushFeedback(err && err.message ? err.message : 'Test ping failed.', true);
        } finally {
          btn.disabled = false;
        }
      }

      async function removePushWebhook() {
        if (!confirm('Remove the push webhook and its watched places?')) return;
        showPushFeedback('Removing...', false);
        try {
          const res = await fetch('/api/push-webhook', { method: 'DELETE' });
          if (!res.ok) throw new Error('Remove failed (HTTP ' + res.status + ').');
          statusEpoch++;
          document.getElementById('push-url').value = '';
          document.getElementById('push-key').value = '';
          renderPushWebhookState({ configured: false, host: null, watchVisits: false }, true);
          showPushFeedback('Push webhook removed.', false);
          refreshStatus();
        } catch (err) {
          showPushFeedback(err && err.message ? err.message : 'Could not remove webhook.', true);
        }
      }

      async function rotate(which) {
        const errEl = document.getElementById('sec-error');
        errEl.classList.add('hidden');
        const msg = which === 'ping'
          ? 'Rotate phone token? Existing phone senders will need the new config.'
          : 'Rotate agent MCP credentials and remove any saved push webhook and watched places? Existing clients will need to reconnect.';
        if (!confirm(msg)) return;
        try {
          const res = await fetch('/api/rotate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ which })
          });
          if (!res.ok) throw new Error('Rotation failed (HTTP ' + res.status + ').');
          location.reload();
        } catch (err) {
          errEl.textContent = err && err.message ? err.message : 'Could not rotate credentials.';
          errEl.classList.remove('hidden');
        }
      }

      function renderSubscriptions(subs) {
        const container = document.getElementById('subs-container');
        if (!container) return;
        container.textContent = '';
        if (!Array.isArray(subs) || subs.length === 0) {
          const p = document.createElement('p');
          p.className = 'meta';
          p.style.margin = '0';
          p.textContent = "Dot isn't listening to any location events yet.";
          container.appendChild(p);
          return;
        }
        for (const sub of subs) {
          const row = document.createElement('div');
          row.className = 'list-row';
          const info = document.createElement('div');
          const titleLine = document.createElement('div');
          const strong = document.createElement('strong');
          strong.textContent = sub.title || sub.eventType || 'Listener';
          titleLine.appendChild(strong);
          const detailLine = document.createElement('div');
          detailLine.className = 'meta';
          detailLine.textContent = sub.detail || '';
          info.appendChild(titleLine);
          info.appendChild(detailLine);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn danger';
          const isPending = pendingDeletes.has(sub.id);
          btn.disabled = isPending;
          btn.textContent = isPending ? 'Stopping...' : 'Stop';
          btn.addEventListener('click', () => revokeSub(sub.id));
          row.appendChild(info);
          row.appendChild(btn);
          container.appendChild(row);
        }
      }

      async function refreshStatus() {
        const epoch = statusEpoch;
        try {
          const res = await fetch('/api/status');
          if (!res.ok || epoch !== statusEpoch) return;
          const data = await res.json();
          if (epoch !== statusEpoch) return;
          const dot = document.getElementById('status-dot');
          const txt = document.getElementById('status-text');
          const preview = document.getElementById('dot-preview');
          if (preview && data.dotPreview) {
            preview.textContent = JSON.stringify(data.dotPreview, null, 2);
          }
          if (data.sharingMode === 'paused') {
            dot.className = 'dot paused';
            txt.textContent = 'Paused';
          } else if (data.latest) {
            dot.className = 'dot ok';
            const label = [data.latest.neighborhood, data.latest.city, data.latest.country].filter(Boolean).join(', ')
              || (data.latest.lat.toFixed(4) + ', ' + data.latest.lon.toFixed(4));
            const agoMin = Math.max(0, Math.round((Date.now() - Date.parse(data.latest.receivedAt)) / 60000));
            txt.textContent = label + ' · ' + (agoMin < 1 ? 'just now' : agoMin + 'm ago');
          } else {
            dot.className = 'dot';
            txt.textContent = 'Waiting for first ping';
          }
          knownPhonePaired = Boolean(data.phonePaired);
          knownDotConnected = Boolean(data.lastMcpSeenAt);
          if (Array.isArray(data.subscriptions)) {
            knownSubs = data.subscriptions;
            renderSubscriptions(knownSubs);
          }
          if (data.pushWebhook) {
            renderPushWebhookState(data.pushWebhook, false);
          }
          updateConnMeta();
          if (knownPhonePaired) {
            const t1 = document.getElementById('tab-1');
            t1.classList.add('done');
            t1.textContent = '\u2713 Phone';
          }
          if (knownDotConnected) {
            const t2 = document.getElementById('tab-2');
            t2.classList.add('done');
            t2.textContent = '\u2713 ChatGPT Dot';
            const waitEl = document.getElementById('mcp-wait-status');
            if (waitEl) waitEl.textContent = '\u2713 Dot connected';
          }
        } catch {}
      }
      renderUi();
      setInterval(refreshStatus, 4000);
    </script>`,
  );
}
