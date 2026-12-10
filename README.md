# Whereabouts

Self-hosted live location MCP server for ChatGPT Dot and Grok Bot on Cloudflare Workers Free (no credit card required), working on Android and iOS.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Jakobbarnwell/whereabouts)

[Setup guide and live preview](https://jakobbarnwell.github.io/whereabouts/)

## Capabilities

- **`user_location` (read-only tool):** Returns your current semantic whereabouts (`neighborhood`, `street`, `city`, `country`, `timezone`, `local_time`, `dwell_minutes`, `motion`). Raw coordinates are omitted unless explicitly requested with `include_coordinates: true` in Normal mode. No location history is stored.
- **`location.visit` (MCP Event & Push Webhook):** Fires once on `arrived` after settling for `min_dwell_minutes` (default 10m) or immediately on crossing into a new country, once on `departed` (>200m), and optionally rate-limited `moving` updates. Backed by a 5-minute Cloudflare Cron Trigger so arrivals still settle when phone stop-detection sleeps.
- **`location.geofence` (MCP Event) / `watch_place` (Push Webhook tools):** Block-level proximity triggers around an address (`{ address, on: "enter" | "leave", radius_m, label }`). Geocoded once on create and evaluated with a 35m exit buffer. For ChatGPT Dot, the MCP Event subscription itself is the geofence (`user_location` stays the only tool). When a Grok Bot push webhook is configured on `/setup`, `watch_place`, `list_watched_places`, and `unwatch_place` are also exposed.

## Setup

1. Click **Deploy to Cloudflare**, connect GitHub (or GitLab), leave the defaults as-is, and click **Deploy** (provisions a free Worker, D1 SQLite database, and 5-minute Cron Trigger — no credit card needed).
2. Open your `https://<your-worker>.workers.dev` URL and choose a passphrase.
3. Pair your phone on `/setup`:
   - **OwnTracks (iOS & Android, recommended):** Install OwnTracks (open source, zero analytics), scan the QR code or tap the setup link / `.otrc` file on `/setup`, and allow Always location. (Android 2.6+: enable *Preferences -> Advanced -> Allow external configuration* first.)
   - **Also supported:** Traccar Client (QR / manual URL), Overland, iOS Shortcuts, and Tasker / MacroDroid.
4. Connect your agent:
   - **ChatGPT Dot:** In a web browser (not the mobile app), open [chatgpt.com/plugins](https://chatgpt.com/plugins) -> **+** -> **Add custom MCP server**. Paste `https://<your-worker>.workers.dev/mcp`, pick **OAuth**, approve with your passphrase, create the plugin, and install it (or use `/mcp/<token>` with **No authentication**). It'll appear in your Dot automatically — then copy the starter prompt from `/setup` into your Dot to turn on proactive nudges.
   - **Grok Bot:** Ask Grok Bot in a private chat to add `https://<your-worker>.workers.dev/mcp` as a custom connector (or add it under **Connect apps -> Add a custom connector** on desktop / [grok.com/connectors](https://grok.com/connectors)). For proactive nudges and place reminders, create a Grok Bot routine with a **Webhook trigger**, save it as Active, and paste its URL and Bearer key under **Push webhook (Grok Bot)** on `/setup`.

## Privacy and security

- **Sharing modes:** Switch between **Normal**, **City only** (hides coordinates, street, neighborhood, rounds geocoding to ~1.1 km, and suppresses geofences), and **Paused** (hides location, skips geocoding, and suppresses all events) anytime on `/setup`, with a live **"What Dot sees right now"** preview and 1-tap **Stop** for every active listener.
- **Geocoding & input validation:** Place names are always resolved server-side from GPS coordinates via [OpenStreetMap Nominatim](https://nominatim.openstreetmap.org/) (client-supplied street/city text is ignored; results are sanitized, rounded to ~11m in Normal mode and ~1.1km in City-only mode, and reused on the single current-location row while you stay in the same spot). Geofence labels and addresses are capped to short single-line text, and `/ping` requires `POST` with token authentication in headers or body (never query strings).
- **Live-only storage & access control:** Whereabouts stores only a single `current_location` row (overwritten on each update, and skipped while Paused) plus `visit_state` for current dwell / active-trip detection (departure city and transit coordinates clear once settled or after ~2 hours idle while preserving the current country for international touchdown alerts) — no `pings`, `stops`, or `geocode_cache` history tables exist (Cloudflare D1 still keeps automatic point-in-time Time Travel backups in your own account for 7 days on Free / 30 days on Paid). Expired OAuth codes/tokens, callback verifications, and rate-limit buckets are pruned on the 5-minute Cron Trigger. Passphrases use PBKDF2-SHA256 (100,000 iterations) with D1-backed rate limiting on `/login`, `/oauth/register`, `/oauth/authorize`, and `/ping`; OAuth uses PKCE `S256` with origin-checked URL clients, passphrase confirmation on approval, and atomic single-use authorization codes; webhook callbacks verify HMAC-SHA256 Standard Webhooks signatures and block private/loopback targets and redirects; push webhook URLs/keys are AES-256-GCM encrypted in D1 (set an optional `ENCRYPTION_KEY` Worker secret to keep the cipher key outside D1).

## Local development

```bash
npm install
npm run check
npm test
npm run dev
```
