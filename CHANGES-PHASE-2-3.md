# Phase 2 and 3: what changed

Builds on Phase 1 (bot rules, rate limits, login lock, billing). Phase 1 behaviour is unchanged; all Phase 1 tests still pass.

## Look and brand

- New padlock logo (`apps/dashboard/public/brand/`: full logo, light variant, mark, 512 px icon) and favicons (`favicon.svg`, `favicon.ico`, 32 px PNG, Apple touch icon).
- Redesigned landing page and dashboard: Tailwind v4, dark and light modes, visible keyboard focus, no horizontal scroll down to 360 px.
- Visitor-facing pages (block, throttle, captcha, lock, face, decoy) are white-label. They never show the product name. A test fails the build if they do.

## Phase 2: differentiators

- **Lock gate**: a passphrase or code on any path or the whole site. Two rounds: an unknown device must also pass a second check, and the owner can approve it as trusted. Three wrong tries tolerated; then 15 min, 1 h, 24 h lockouts. Works without JavaScript.
- **Recovery codes** (5 per key, one-time) and a **duress code** that looks like success but alerts the owner.
- **Time windows** (open only on chosen days and hours, site timezone) and **allow-only** paths.
- **Access links**: one-time or limited-use links scoped to a path, with expiry. Opening one sets a sealed grant cookie.
- **Trusted devices** list with approve and revoke.
- **Panic switch**: one button blocks everyone or shows the decoy, and voids every grant at once.
- **Decoy pages** for suspicious visitors or panic. They look like a normal page.
- **Captcha** of our own: proof of work in a Web Worker plus a canvas puzzle. Difficulty rises with risk.
- **Visitor page languages**: English, French, Nigerian Pidgin, with per-site text overrides.
- **Alerts** by email, and WhatsApp when configured, rate-limited per site.
- **Audit log** of every owner action in the dashboard.
- SDKs: Node (Express/Fastify-style middleware), Next.js middleware and Laravel middleware all serve the gate pages themselves (`GateKit`), keep grants in an encrypted cookie, and share the same browser script. The PHP SDK opens cookies sealed by Node and the other way round (tested).

## Phase 3: proxy mode and face gate

- **Proxy mode** (`apps/edge`): clients point a CNAME at the edge; no SDK needed. Caddy issues certificates on demand, only for hostnames verified in the dashboard. SSRF guard, gate pages in the client's own look, WebSockets, bandwidth metering. Runs on a separate VPS from its own compose file.
- **Face gate** (Elite): enrol by invite link with versioned consent; check with a random head-turn prompt and a still photo. Embeddings only, no stored photos. Hosted or self-hosted DeepFace. Monthly and daily caps with an 80% alert. Fails closed.
- Elite checkout is on.

## New environment variables

Main stack (`.env.example`):

| Variable | Default | Notes |
|---|---|---|
| `EDGE_SHARED_SECRET` | blank | 24+ chars. Same on the edge. Blank = proxy mode off. |
| `PLAN_ELITE_CHECKOUT` | `true` | |
| `FACE_PROVIDER` | `deepface_dev` | or `self_hosted` |
| `DEEPFACE_API_KEY` | blank | blank = face gate unavailable (fails closed) |
| `DEEPFACE_BASE_URL` | `https://api.deepface.dev` | |
| `FACE_SELF_HOSTED_URL` | blank | for `self_hosted` |
| `FACE_MODEL` | `Facenet512` | |
| `FACE_DETECTOR` | `retinaface` | |
| `FACE_MATCH_THRESHOLD` | `0.30` | cosine distance |
| `FACE_MONTHLY_CAP` | `1000` | per site |
| `FACE_DAILY_SITE_CAP` | `200` | |
| `FACE_CONSENT_VERSION` | `2026-12` | |
| `ALERT_MIN_INTERVAL_S` | `600` | |
| `WHATSAPP_PROVIDER` | blank | `meta_cloud` to enable |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | blank | |

Edge VPS (`edge.env.example`, copy to `.env.edge`): `NCHE_API_INTERNAL_URL`, `EDGE_SHARED_SECRET`, `ACME_EMAIL`, `EDGE_ALLOW_PRIVATE_ORIGINS` (false). Fixed in compose: `EDGE_PORT=8088`, `EDGE_INTERNAL_PORT=8089`.

Laravel SDK users can also set `GUARD_CLOSED_PATHS` (comma-separated paths that stay locked if the API is unreachable).

## Containers

| Where | Container | Memory cap | Change |
|---|---|---|---|
| Main | api | 192 MB | image now `node:24-alpine` |
| Main | dashboard, worker, scheduler, redis | unchanged | scheduler runs two new commands |
| Edge VPS | edge | 160 MB | new (`docker-compose.edge.yml`) |
| Edge VPS | caddy | 128 MB | new |

## Database migrations

- `2026_12_12_000001_phase2_differentiators`: `lock_configs`, `lock_keys`, `lock_state`, `recovery_codes`, `access_links`, `trusted_devices`, `alert_outbox`; new columns on `sites` and `site_hostnames`.
- `2026_12_12_000002_phase3_proxy_and_face`: `face_subjects`, `face_templates`, `face_invites`; proxy columns on `sites` and `site_hostnames`.

Both run automatically when the dashboard starts.

## Scheduled commands

- `nche:alerts`: every minute. Sends queued alerts.
- `nche:hostnames-recheck`: daily 04:15. Unverifies proxy hostnames whose CNAME moved.

## Deploy

1. Add the new variables to Coolify and fill the secrets yourself.
2. Redeploy the main stack (migrations run on start).
3. Optional: set up the edge VPS with `DEPLOY-EDGE.md`.

## Left for Phase 4

- Certified liveness (the current check is a heuristic).
- A harder visual puzzle; today proof of work carries most of the captcha's weight.
- Edge horizontal scaling (shared certificate storage across more than one Caddy).
- WhatsApp templates approved by Meta for business-initiated alerts outside the 24-hour window.
- Per-site custom domains for the dashboard itself.
