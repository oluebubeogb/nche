# Nche

Nche is a white-label website firewall. Client sites install a small SDK. Stateless rules run on the client server. Rate limits and login protection call a decision API. Block and throttle pages are rendered inside the client's own layout.

This repository covers Phases 1 to 3: middleware SDKs, the decision API, the dashboard, and Paystack plus Monnify billing (Phase 1); the captcha, decoy pages, lock gate, duress code, access links, panic switch, alerts and audit log (Phase 2); and proxy mode plus the face gate (Phase 3). The main stack runs on one VPS with Coolify. The proxy-mode edge runs on a separate small server. See `CHANGES-PHASE-2-3.md`.

## Layout

```text
apps/api            Fastify decision API
apps/dashboard      Laravel 12 + Inertia/Vue control plane
apps/edge           Proxy-mode reverse proxy (separate server, with Caddy)
packages/engine     Shared rule evaluation
packages/ui         Block and throttle HTML that inherits the host page
packages/sdk-node   Express middleware
packages/sdk-next   Next.js helper
packages/sdk-laravel  Laravel middleware and Blade helper
packages/snippet    Plain browser script (not a security boundary)
examples/           Copy-paste integrations
```

`docker-compose.yml` is the production file that uses the existing Postgres 18 through `DATABASE_URL`. `docker-compose.selfcontained.yml` is a standalone production file that brings Nche's own Postgres, so deleting the Coolify resource also removes its database. `docker-compose.dev.yml` is a local-only override that adds a throwaway Postgres for a full stack smoke test.

## Defaults chosen where the plan left a choice

| Topic | Choice |
|---|---|
| Dashboard | Laravel 12, Inertia, Vue |
| Country | The SDK sends a country code, usually from `CF-IPCountry`. No MaxMind database (that needs a paid-or-account download). |
| Search bots | Googlebot, Bingbot, and Applebot are checked with reverse DNS on the API. Other known search UAs are allowed on the user-agent and marked unverified. A claimed Googlebot that fails DNS is `spoofed_crawler`. |
| Login lock | 5 failures in 15 minutes locks that identifier for 15 minutes. 20 failures from one IP locks the IP too. |
| Fail mode | `open`. The site stays up if the API times out. |
| Remote call | 300 ms timeout. After 5 failures the circuit stays open for 15 seconds. |
| Ruleset cache | Refresh about every 45 seconds. ETag on `GET /v1/ruleset`. |
| UI prefix | `_s`. Cookie name `wk`. CSS prefix `x`. None of these are shown as a product name. |
| API secrets | Encrypted with AES-256-GCM (the API must be able to verify HMAC). A SHA-256 hash is stored as well. The secret is shown once. |
| Passwords | Argon2id. Tests use a low memory cost. Production example uses 32 MB and time cost 2. |
| Billing | Prepaid 1, 3, or 12 months. Twelve months cost the same as ten (two months included). Grace is 5 days, then the account returns to Free. |
| Prices | Free ₦0, Starter ₦7,500, Pro ₦25,000, Elite ₦75,000 per month, from env. Elite checkout is on (`PLAN_ELITE_CHECKOUT=true`) now that the face gate exists. |
| Overage | Protection keeps running past the allowance. Email at 80% and 100%. Past 5× the allowance the API returns `plan_ceiling` and the SDK fails open, so the VPS is protected and the client site stays up. |
| Logs | Every block and throttle. 1% of allows, plus per-minute rollups. Full IP kept 7 days on blocks and throttles, then cleared. |
| Alerts | Email always. WhatsApp only when `WHATSAPP_PROVIDER=meta_cloud`; otherwise logged. At most one alert per site every `ALERT_MIN_INTERVAL_S` (600 s), except duress and panic, which always go out. Sent by `nche:alerts` every minute. |
| Lock gate | Per path or whole site. Three wrong attempts are tolerated; the 4th locks that device. Lockouts step up: 15 minutes, 1 hour, then 24 hours. Works without JavaScript. |
| Recovery codes | 5 one-time codes per key, hashed, shown once. Using one sends an alert. |
| Duress code | A separate Argon2id code. The visitor sees normal success (or the decoy); the owner gets an alert immediately. |
| Access grants | AES-256-GCM sealed cookie, key from HKDF-SHA256(secret, site id, "grant"). Up to 6 grants per visitor. Grant life: 12 hours by default (per site setting); captcha passes last 30 minutes. Panic bumps the site epoch, which voids every grant at once. |
| Access links | One-time by default, 24 hours, scoped to the site or one path. Token shown once; only its hash is stored. |
| Trusted devices | Device cookie stored only as a hash (first 32 hex of SHA-256). A new device that opens a lock is listed as pending and alerts the owner; once approved it skips the second lock round. No expiry; revoke any time. |
| Panic | One button. Mode `block` (lock everyone out) or `decoy` (show the decoy page). Voids all grants. |
| Decoy | A plain page built from the site's own look, or the owner's HTML with scripts stripped. Looks like success, never says it is a decoy. |
| Captcha | Proof of work in a Web Worker (difficulty rises with risk), plus a canvas puzzle. The puzzle is weak against good bots; the proof-of-work cost is the main defence. |
| Face gate | Elite only. Facenet512 embeddings through DeepFace (hosted or self-hosted); no raw photos stored. Match threshold cosine 0.30. Consent text versioned (`FACE_CONSENT_VERSION`). Liveness is a heuristic (random head-turn prompt plus frame differences), not a certified check. Caps: 1,000 checks per site per month (alert at 80%), per day: 200 per site, 6 per device, 12 per IP. Over a cap the face gate fails closed: the visitor gets the decoy, never the protected page. |
| Visitor page languages | English, French, Nigerian Pidgin, chosen from `Accept-Language`. Owners can override any text per language. |
| Proxy mode | Separate VPS with Caddy on-demand TLS; certificates only for verified hostnames. Site config cached 15 s; captured site look cached 10 min. Private origins refused unless `EDGE_ALLOW_PRIVATE_ORIGINS=true`. Edge on 8088, TLS-ask and health on 8089 (not published). Usage flushed every 30 s. |
| Fail mode with gates | Bot rules follow the site fail mode (`open` by default). Lock, face, closed paths and panic always fail closed: if the API is down, a locked path stays locked. |
| Badge | Off by default. When on, a small neutral "Secured" mark with no product name and no link. Visitor pages never show the product name (tested). |

## Run the tests

```bash
npm ci
npm test
cd apps/dashboard && composer install && npm ci && npm run build && php artisan test
```

## Smoke the stack

```bash
cp .env.example .env
# fill APP_KEY, NCHE_MASTER_KEY, and leave the dev database overrides in docker-compose.dev.yml
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

The API answers on port 3100 and the dashboard on port 8080. Production deploy steps are in [DEPLOY.md](DEPLOY.md).

## What a visitor sees

Nothing from this product. The SDK returns a fragment. The client's layout wraps it. CSS uses `font: inherit`, `currentColor`, and optional theme variables. Scripts and CSS are served from the client's own prefix.
