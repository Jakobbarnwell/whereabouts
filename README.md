# Whereabouts

Self-hosted live location MCP server for ChatGPT Dot on Cloudflare Workers Free (no credit card required), working on Android and iOS.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Jakobbarnwell/whereabouts)

[Setup guide and live preview](https://jakobbarnwell.github.io/whereabouts/)

## Capabilities

- **`user_location` (read-only tool):** Returns semantic whereabouts (`neighborhood`, `street`, `city`, `country`, `timezone`, `local_time`, `dwell_minutes`, `motion`) plus optional stop history and `country_days`. Raw coordinates are omitted unless Dot explicitly passes `include_coordinates: true` in Normal mode.
- **`location.visit` (MCP Event):** Fires once on `arrived` after settling for `min_dwell_minutes` (default 10m) or immediately on crossing into a new country, once on `departed` (>200m), and optionally rate-limited `moving` updates. Backed by a 5-minute Cloudflare Cron Trigger so arrivals still settle when phone stop-detection sleeps.
- **`location.geofence` (MCP Event):** The subscription itself is the geofence (`{ address, on: "enter" | "leave", radius_m, label }`). Geocoded once on subscribe, evaluated with a 35m exit buffer, and removed automatically on unsubscribe.

## Setup

1. Click **Deploy to Cloudflare** (provisions a free Worker, D1 SQLite database, and 5-minute Cron Trigger).
2. Open your `https://<your-worker>.workers.dev` URL and choose a passphrase.
3. Pair your phone on `/setup`:
   - **Traccar Client (Android & iOS, recommended):** Install Traccar Client, tap the QR icon, scan the code on `/setup`, and enable tracking.
   - **Also supported:** OwnTracks (QR / `.otrc`), Overland, iOS Shortcuts, and Tasker / MacroDroid.
4. Connect to ChatGPT Dot:
   - In a web browser (not the mobile app), open [chatgpt.com/plugins](https://chatgpt.com/plugins) -> **+** -> **Add custom MCP server**.
   - Paste `https://<your-worker>.workers.dev/mcp`, pick **OAuth**, approve with your passphrase, create the plugin, and install it (or use the `/mcp/<token>` URL with **No authentication**). Your Dot shares installed plugins automatically.

## Privacy and security

- **Sharing modes:** Switch between **Normal**, **City only** (hides coordinates, street, neighborhood, and suppresses geofences), and **Paused** (hides location and suppresses all events) anytime on `/setup`, with a live **"What Dot sees right now"** preview and 1-tap **Stop** for every active listener.
- **Geocoding:** Reverse geocoding and `location.geofence` address lookup call [OpenStreetMap Nominatim](https://nominatim.openstreetmap.org/) and cache results in your D1 database (~11m grid cells and normalized addresses) so repeat stationary pings and repeated addresses make no external calls.
- **Retention:** Raw pings auto-prune after 30 days. Passphrases use PBKDF2-SHA256 (100,000 iterations), OAuth uses PKCE `S256` with atomic single-use authorization codes, and webhook callbacks verify HMAC-SHA256 Standard Webhooks signatures and block private/loopback targets and redirects.

## Local development

```bash
npm install
npm run check
npm test
npm run dev
```
