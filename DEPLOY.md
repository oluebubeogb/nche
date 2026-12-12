# Deploy Nche on Coolify

This is the production path for the VPS that already runs Coolify, Traefik, and Postgres 18. Nche adds Redis, the decision API, the dashboard, a queue worker, and the scheduler. It does not add another Postgres.

Launch hosts, both one level under `collab.name.ng` so the existing wildcard certificate can cover them:

- Dashboard: `nche.collab.name.ng`
- API: `nche-api.collab.name.ng`

Do not use a name like `api.nche.collab.name.ng`. That is two levels down and is usually outside the free wildcard certificate.

## Before you deploy: required env checklist

Checked against the code and config: `apps/dashboard/config/*.php`, `apps/dashboard/bootstrap/app.php`, `apps/dashboard/docker/entrypoint.sh`, `apps/api/src/server.ts`, `apps/api/src/crypto.ts`, `apps/api/src/face.ts`, and the compose files. Start from `.env.selfcontained.example` for `docker-compose.selfcontained.yml`, or `.env.example` for `docker-compose.yml`.

### Required: the stack does not work without these

| Variable | What it is | How to get it |
|---|---|---|
| `APP_KEY` | Laravel encryption key for sessions, cookies and signed links. If it is empty, pages fail with "No application encryption key has been specified". | `php -r 'echo "base64:".base64_encode(random_bytes(32)), "\n";'` (or `docker run --rm php:8.3-cli php -r '...'` if PHP is not installed). Keep it: changing it logs everyone out. |
| `NCHE_MASTER_KEY` | 32-byte key that encrypts API secrets and authenticator secrets. The API refuses to start without it; the dashboard fails when it creates keys or admins. | `php -r 'echo base64_encode(random_bytes(32)), "\n";'` (64 hex characters also work). Store a second copy outside the server. If it is lost or changed, encrypted secrets cannot be read. |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Login for Nche's own Postgres (self-contained deploy only). Compose stops with `set POSTGRES_PASSWORD` if one is missing. | `POSTGRES_USER=nche`, `POSTGRES_DB=nche`, `POSTGRES_PASSWORD` from `openssl rand -hex 24`. Letters and digits only. The compose file builds `DATABASE_URL` and `DB_*` from these. |
| `DATABASE_URL`, `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` | Connection to the shared Postgres 18. **Only for `docker-compose.yml`.** The API exits with "DATABASE_URL and REDIS_URL are required" if `DATABASE_URL` is missing. | From the `nche` database and `nche_app` role in step 1. Not needed with `docker-compose.selfcontained.yml`, which overrides them. |
| `APP_URL`, `NCHE_DASHBOARD_URL` | Public dashboard address. Used for payment redirects and links. | `https://nche.collab.name.ng` |
| `NCHE_API_BASE_URL` | Public API address shown to customers in install snippets. | `https://nche-api.collab.name.ng` |

### Required before customers can sign up or pay

The containers start without these, but the product is not usable for customers.

| Variable | Why | How to get it |
|---|---|---|
| `MAIL_MAILER=smtp`, `MAIL_HOST`, `MAIL_PORT`, `MAIL_SCHEME`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM_ADDRESS` | New accounts must verify their email, and password resets are emailed. With the default `MAIL_MAILER=log`, nothing is delivered. Also, with `LOG_LEVEL=info` the log mailer writes nothing at all, because it logs at debug level. | Your web host's mailbox. Port 465 with `MAIL_SCHEME=smtps`, or port 587 with `MAIL_SCHEME=smtp`. `MAIL_FROM_ADDRESS` should be that mailbox. An empty `MAIL_FROM_ADDRESS` falls back to `hello@example.com`, which most hosts reject. |
| `PAYMENT_PROVIDER=paystack`: `PAYSTACK_SECRET_KEY` | Starts and verifies checkouts. Without it checkout fails with "Paystack is not configured". | Paystack dashboard, API keys. |
| `PAYMENT_PROVIDER=paystack`: `PAYSTACK_WEBHOOK_SECRET` | Needed only if Paystack sends the newer `Paystack-Signature` header. Older `x-paystack-signature` webhooks are checked with `PAYSTACK_SECRET_KEY`. | Paystack dashboard, if shown. |
| `PAYMENT_PROVIDER=monnify`: `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE`, `MONNIFY_BASE_URL` | Starts checkouts and checks webhook signatures. Without the key or secret, checkout fails with "Monnify is not configured". `MONNIFY_BASE_URL` has no default. | Monnify dashboard. Base URL is their live or sandbox URL. |

Both webhook routes stay live, so you can fill in the other provider's keys too. Webhooks for a provider with no keys return 503.

### Required only when a feature is on

| Variable | Needed when | How to get it |
|---|---|---|
| `EDGE_SHARED_SECRET` | Proxy mode (a separate edge server). If it is blank or shorter than 24 characters, the API rejects every edge call and proxy mode stays off. | `openssl rand -hex 32`. Same value on the edge server. |
| `NCHE_EDGE_CNAME_TARGET` | Proxy mode. Shown to clients as the CNAME target. | `nche-edge.collab.name.ng` |
| `DEEPFACE_API_KEY` | Face gate (Elite) with `FACE_PROVIDER=deepface_dev`. If blank, the face gate is unavailable and fails closed. | deepface.dev account. |
| `FACE_SELF_HOSTED_URL` | Face gate with `FACE_PROVIDER=self_hosted`. | Your DeepFace server URL. |
| `WHATSAPP_PROVIDER=meta_cloud`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp alerts. If blank, WhatsApp alerts are skipped and logged; email alerts still go out. | Meta Business, WhatsApp Cloud API. |

### Check these settings before going live

| Variable | Example value | What to check |
|---|---|---|
| `APP_ENV` | `production` | Keep `production`. |
| `APP_DEBUG` | `false` | Keep `false`. `true` shows stack traces and config details to visitors. |
| `TRUSTED_PROXIES` | blank | Set `*` when the dashboard is reached only through Coolify's Traefik (no published ports, which is the case here). If it is blank, Laravel sees Traefik's address instead of the visitor's, so the login and sign-up rate limits (`throttle` per IP) are shared by all visitors, and audit-log IPs are wrong. |
| `SESSION_SECURE_COOKIE` | not set | Set `true` so the session cookie is only sent over HTTPS. When it is not set, the cookie has no `Secure` flag unless Laravel sees the request as HTTPS. |
| `SESSION_DOMAIN` | `null` | Leave it. The text `null` is read as no value. |
| `NCHE_DEMO` | `false` | Keep `false`. `true` turns on the `/demo/block` page. |
| `HASH_DRIVER` | `argon2id` | Keep `argon2id`. Laravel's own default is `bcrypt`. |
| `LOG_LEVEL` | `info` | Keep `info` or `warning`. `debug` writes more detail to the logs. |
| `MAIL_FROM_NAME` | `"${APP_NAME}"` | Fine as is. |

### Optional, with safe defaults

`APP_NAME`, `APP_TIMEZONE` (Africa/Lagos), `APP_LOCALE`, `LOG_CHANNEL`, `NCHE_KEY_ID` (`k1`), `UI_PREFIX` (`_s`), `SESSION_DRIVER`, `QUEUE_CONNECTION`, `CACHE_STORE` and `REDIS_*` (set by compose to the `redis` service), `BILLING_GRACE_DAYS` (5), `PLAN_*` prices and allowances, `PLAN_HARD_CEILING_MULTIPLIER` (5), `PLAN_ELITE_CHECKOUT` (`true`), `BOT_RANGE_SOURCES` (empty skips the nightly fetch), `FACE_PROVIDER`, `FACE_MODEL`, `FACE_DETECTOR`, `FACE_MATCH_THRESHOLD`, `FACE_MONTHLY_CAP`, `FACE_DAILY_SITE_CAP`, `FACE_CONSENT_VERSION`, `ALERT_MIN_INTERVAL_S` (600), `PAYSTACK_PUBLIC_KEY` (read into config but not used by the code).

`TRUSTED_PROXY_RANGES`, mentioned later in this file, is not read anywhere in the current code.

## 1. Create the database

On the existing Postgres 18, as a superuser, not as the role used by your other apps:

```sql
CREATE ROLE nche_app LOGIN PASSWORD 'choose-a-long-password';
CREATE DATABASE nche OWNER nche_app;
ALTER ROLE nche_app CONNECTION LIMIT 20;
ALTER DATABASE nche SET statement_timeout = '5s';
```

`DATABASE_URL` is `postgres://nche_app:choose-a-long-password@<postgres-host>:5432/nche`. From another Coolify container the host is usually the Postgres service name on the Coolify network, not `127.0.0.1`.

## 2. Connect the repository

In Coolify, create a project and a **Docker Compose** resource. Point it at this repository and set the compose file to `docker-compose.yml` (the production file, which has no Postgres).

Coolify builds four images from that file: `api`, `dashboard`, `worker`, and `scheduler`, plus the `redis` image.

## 3. Environment

Copy `.env.example` into the Coolify environment for the compose resource. Set every value. The ones that must not stay blank:

| Variable | What to put |
|---|---|
| `APP_KEY` | `php -r 'echo "base64:".base64_encode(random_bytes(32)), "\n";'` |
| `APP_URL` | `https://nche.collab.name.ng` |
| `NCHE_DASHBOARD_URL` | same as `APP_URL` |
| `NCHE_API_BASE_URL` | `https://nche-api.collab.name.ng` |
| `NCHE_EDGE_CNAME_TARGET` | `nche-edge.collab.name.ng` (unused until proxy mode) |
| `DATABASE_URL` and `DB_*` | the role from step 1 |
| `NCHE_MASTER_KEY` | `php -r 'echo base64_encode(random_bytes(32)), "\n";'` |
| `NCHE_KEY_ID` | `k1` |
| `PAYMENT_PROVIDER` | `paystack` or `monnify` |
| `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_WEBHOOK_SECRET` | from the Paystack dashboard |
| `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE`, `MONNIFY_BASE_URL` | from Monnify. Use their live or sandbox base URL. |
| `MAIL_MAILER` | `smtp` to send real email (`log` only writes to the log) |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_SCHEME` | your web host's SMTP server. `MAIL_SCHEME=smtps` for port 465, `smtp` for port 587 |
| `MAIL_USERNAME`, `MAIL_PASSWORD` | the mailbox login |
| `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` | the mailbox address, and `Nche` or `"${APP_NAME}"` |
| `HASH_DRIVER` | `argon2id` |
| `TRUSTED_PROXIES` | `*` only if Traefik is the only way into the container |
| `EDGE_SHARED_SECRET` | `openssl rand -hex 32`. Same value on the edge VPS. Leave blank until you run the edge; proxy mode stays off. |
| `DEEPFACE_API_KEY` | from deepface.dev, only if you sell Elite (face gate). Or set `FACE_PROVIDER=self_hosted` and `FACE_SELF_HOSTED_URL`. |
| `WHATSAPP_PROVIDER`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | `meta_cloud` and the values from Meta Business, or leave blank (email alerts only) |

Keep a copy of `APP_KEY` and `NCHE_MASTER_KEY` in your password manager. The master key cannot be recovered from the database.

`REDIS_URL` in production compose is overridden to `redis://redis:6379/0`. Leave Redis without a password on the internal network. Do not publish port 6379.

Prices and allowances are the `PLAN_*` variables. Change them and redeploy, then run `php artisan nche:sync-plans` if the containers are already up. The seeder also upserts them on each dashboard start.

## 4. Domains in Coolify

On the dashboard service, set the public domain to `nche.collab.name.ng` and the container port to **8080**.

On the API service, set the public domain to `nche-api.collab.name.ng` and the container port to **3100**.

Leave the worker, scheduler, and Redis without public domains.

Health checks:

- Dashboard and API use the image health checks (`/health`).
- Worker and scheduler run `php artisan nche:probe`.

## 5. Cloudflare DNS

In the `collab.name.ng` zone, add two proxied (orange-cloud) records:

| Type | Name | Target |
|---|---|---|
| A or CNAME | `nche` | the VPS address, or the name Coolify shows |
| A or CNAME | `nche-api` | the same target |

Both should be proxied. Add a WAF skip or configuration rule for the API host so Cloudflare's bot fight mode does not challenge the SDK's server-to-server calls.

Do not turn on HSTS `includeSubDomains` for `collab.name.ng`.

Traefik should be the only public listener. Real visitor IPs arrive as `CF-Connecting-IP` from Cloudflare. The API trusts that header only when `TRUSTED_PROXY_RANGES=cloudflare` and the socket peer is in the bundled Cloudflare range list (`apps/api` uses the snapshot shipped with the code). On this first deploy the SDK calls come from your clients' servers, and the dashboard sits behind Traefik, so start with `TRUSTED_PROXIES` set for the dashboard and leave the API's proxy list empty until you confirm the peer address is Cloudflare.

## 6. Webhook URLs

Paste these into the provider dashboards. Both routes stay live no matter which provider `PAYMENT_PROVIDER` selects.

- Paystack: `https://nche.collab.name.ng/billing/webhook/paystack`
- Monnify: `https://nche.collab.name.ng/billing/webhook/monnify`

Paystack: if the account sends the newer `Paystack-Signature` header (`t=...,v1=...`), put that signing secret in `PAYSTACK_WEBHOOK_SECRET`. The older `x-paystack-signature` header is still checked, using `PAYSTACK_SECRET_KEY`, when the new header is absent. A bad signature is rejected. There is no test-mode bypass.

Monnify: the `monnify-signature` header is HMAC-SHA512 of the raw body with `MONNIFY_SECRET_KEY`. The sandbox often omits the header, so sign your own test requests. A missing signature is a 401, not a pass.

A provider with no keys configured returns 503.

## 7. First admin

After the dashboard is healthy:

```bash
docker compose exec dashboard php artisan nche:admin --email=you@example.com --password='a-long-password' --name='Oluebube Ogbonnaya'
```

By default the command prints no secret. Sign in at the dashboard host with the email and password: the QR setup page opens. Scan the QR code with an authenticator app (or open "Can't scan? Enter this key manually"), enter the 6-digit code, then save the 8 recovery codes from the next screen (Copy all or Download .txt) and tick "I've saved these recovery codes" to continue.

To set up the authenticator in the terminal instead, add `--with-totp`. It prints a QR code you can scan from the terminal, the key in groups of 4 as a fallback, and 8 recovery codes once, with a "Save these now" warning. Use a terminal with a dark-on-light or colour display wide enough for the QR (about 50 columns). See section 14 for the 2FA commands.

## 8. Smoke test

```bash
curl -fsS https://nche-api.collab.name.ng/health
curl -fsS -o /dev/null -w '%{http_code}\n' https://nche.collab.name.ng/login
```

You want `{"ok":true}` from the API and `200` from the login page.

Then, in the dashboard:

1. Create a site.
2. Add the "Block AI crawlers" template.
3. Create a secret key and copy it. It will not be shown again.
4. From a machine with the key, send a signed `POST /v1/decide` with user agent `GPTBot`. The JSON `decision` is `block` and `reason` is `ai_crawler`.

A normal browser user agent is allowed. A user agent containing `Googlebot` is checked with DNS. If the IP does not reverse-resolve to Google, the reason is `spoofed_crawler`.

Stop the API container and reload a client site that uses fail mode `open`. The site should still answer. Start the API again and the SDK resumes calls after the circuit closes.

## 9. Memory

The compose file caps containers so a leak does not starve the other apps on this box:

| Container | Cap |
|---|---|
| API | 192 MB |
| Dashboard | 256 MB |
| Queue worker | 128 MB |
| Scheduler | 96 MB |
| Redis | 128 MB, with `maxmemory 96mb` |

PHP-FPM is two workers at 64 MB each. Re-run `scripts/baseline.sh` on the VPS and keep the output in `docs/capacity.md`.

## 10. Backups

Nightly, dump only this database and store it off the VPS:

```bash
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file=nche.dump
```

The dump is useless for the encrypted secrets without `NCHE_MASTER_KEY`, and the key is useless without the dump. Keep both, in different places. Restore onto a throwaway database once before you rely on it.

## 11. What not to do

- Do not point this compose file at your other apps' databases.
- Do not commit `.env`.
- Do not put the product name in a client's prefix, cookie, or block-page copy.
- Do not skip webhook signature checks, including in sandbox.

## 12. Upgrading from Phase 1 (Phase 2 and 3)

1. Add the new variables from `.env.example` (section `Phase 2/3`) to the Coolify environment. All have safe defaults except the secrets, which you fill yourself: `EDGE_SHARED_SECRET`, `DEEPFACE_API_KEY`, `WHATSAPP_TOKEN`.
2. Redeploy. The API image is now `node:24-alpine`. The dashboard runs the two new migrations on start (`RUN_MIGRATIONS=true` on the dashboard service only). To run them by hand: `php artisan migrate --force` in the dashboard container.
3. Check the scheduler container is running `schedule:work`. It now also runs `nche:alerts` every minute (lock, duress, panic and face alerts) and `nche:hostnames-recheck` daily at 04:15.
4. Optional: deploy the edge on its own VPS. See `DEPLOY-EDGE.md`.
5. Sign in, open a site, and try the new tabs: the **Panic** button in the site header, **Access** (links, trusted devices), **Lock**, **Face gate**, **Decoy**, **Proxy**, **Alerts**. The **Audit** page lists every owner action.

## 13. Self-contained deploy (own Postgres)

Use this path if you want Nche to bring its **own** Postgres, so removing Nche also removes its database. `docker-compose.selfcontained.yml` is a complete, standalone compose file: it contains every service from `docker-compose.yml` (redis, api, dashboard, worker, scheduler) plus a `postgres:18-alpine` container. Coolify does not merge override files, so point the resource at this one file only.

It does **not** use your shared Postgres 18, and nothing in it connects to or changes that server. Skip step 1 (creating the `nche` database and role there).

The proxy-mode edge is not part of this file. It stays on its own server (`docker-compose.edge.yml`, `DEPLOY-EDGE.md`).

### 13.1 Coolify steps

1. Push this repository to GitHub, including `docker-compose.selfcontained.yml` and `.env.selfcontained.example`.
2. In Coolify, create a project and a **Docker Compose** resource from the repository. Set the compose file (Docker Compose Location) to `/docker-compose.selfcontained.yml`.
3. In the resource's environment, add every variable from `.env.selfcontained.example` and fill in the values. The database section is new:
   - `POSTGRES_USER=nche`
   - `POSTGRES_DB=nche`
   - `POSTGRES_PASSWORD`: a long random password of **letters and digits only**, for example from `openssl rand -hex 24`. Symbols such as `@ : / ? # % $` break the `DATABASE_URL` the compose file builds from it.
4. Leave `DATABASE_URL`, `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME` and `DB_PASSWORD` unset. The compose file sets them for every container to host `postgres` with the `POSTGRES_*` values, and these settings override anything in `.env`. If you do add them, they are ignored.
5. Keep a copy of `POSTGRES_PASSWORD`, `APP_KEY` and `NCHE_MASTER_KEY` in your password manager.
6. Deploy. Postgres starts first; the API and dashboard wait until it is healthy. The dashboard runs the migrations and seeders once on start (`RUN_MIGRATIONS=true` on the dashboard only); the worker and scheduler wait for the dashboard.
7. Domains, DNS, webhooks, admin and smoke test: same as steps 4 to 8 above. Dashboard `nche.collab.name.ng` on port **8080**, API `nche-api.collab.name.ng` on port **3100**. Leave postgres, redis, worker and scheduler without domains.
8. Leave postgres without a public port. It publishes none and is reachable only on the resource's internal network.

### 13.2 Environment variables

Everything in section 3 applies, except the database. Instead of `DATABASE_URL` and `DB_*`, set:

| Variable | What to put |
|---|---|
| `POSTGRES_USER` | `nche` (letters, digits, underscores) |
| `POSTGRES_PASSWORD` | `openssl rand -hex 24`. Letters and digits only. Required. |
| `POSTGRES_DB` | `nche` (letters, digits, underscores) |

If any of the three is missing, `docker compose` stops with an error such as `set POSTGRES_PASSWORD` before anything starts.

The user, password and database name are written into the database only when the volume is first created. Changing `POSTGRES_PASSWORD` later in Coolify does not change the password inside Postgres, and the apps would then fail to log in. To change it later, open the postgres container's terminal in Coolify and run:

```bash
psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "ALTER ROLE \"$POSTGRES_USER\" PASSWORD 'the-new-password';"
```

then set the same value in Coolify and redeploy.

Mail: `.env.selfcontained.example` already lists every `MAIL_*` line. `MAIL_MAILER` starts as `log`, which delivers nothing, and new accounts must verify their email. To send real email, set `MAIL_MAILER=smtp` and fill in `MAIL_HOST`, `MAIL_PORT`, `MAIL_SCHEME`, `MAIL_USERNAME`, `MAIL_PASSWORD` and `MAIL_FROM_ADDRESS` from your web host's mailbox. See the checklist at the top.

### 13.3 First admin

After the dashboard is healthy, open the dashboard container's terminal in Coolify, or on the server run:

```bash
docker compose -f docker-compose.selfcontained.yml exec dashboard php artisan nche:admin --email=you@example.com --password='a-long-password' --name='Oluebube Ogbonnaya'
```

By default it prints no secret: sign in on the dashboard and the QR setup page opens, followed by the recovery codes screen. `--with-totp` sets up the authenticator in the terminal instead and prints a QR code, the grouped key and 8 recovery codes. See section 14.

### 13.4 Memory

| Container | Cap |
|---|---|
| Postgres (own) | 256 MB, tuned with `shared_buffers=64MB`, `max_connections=40`, `work_mem=4MB`, `maintenance_work_mem=32MB`, `effective_cache_size=128MB` |
| API | 192 MB |
| Dashboard | 256 MB |
| Queue worker | 128 MB |
| Scheduler | 96 MB |
| Redis | 128 MB, with `maxmemory 96mb` |

That is about 1,056 MB of caps in total, against about 800 MB for the shared-Postgres setup. The caps are ceilings, not what is used all the time, but check free memory on the VPS after the first deploy (`free -m`).

Redis keeps the same settings as before: no persistence, because it only holds cache, sessions, queues and counters. Data that must survive lives in Postgres.

### 13.5 Backups

The database lives in the Docker volume `nche_pgdata`. A dump from inside the postgres container:

```bash
docker compose -f docker-compose.selfcontained.yml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner' > nche-$(date +%F).dump
```

Copy the dump off the VPS. Restore into an empty database with:

```bash
docker compose -f docker-compose.selfcontained.yml exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' < nche-YYYY-MM-DD.dump
```

Coolify scheduled backups: if your Coolify version offers scheduled backups for a database **inside** a Docker Compose resource, set one up on the `postgres` service and send it to S3-compatible storage. If it only offers backups for databases created as Coolify database resources, use a Coolify **Scheduled Task** on the postgres container that runs the `pg_dump` command above on a nightly schedule, or a cron job on the VPS.

The dump is useless for the encrypted secrets without `NCHE_MASTER_KEY`, and the key is useless without the dump. Keep both, in different places. Restore onto a throwaway stack once before you rely on it.

### 13.6 Deleting Nche

Deleting the Nche resource in Coolify **and its volumes** removes the `nche_pgdata` volume and with it all Nche data, permanently. Take a dump first if you might need the data. Your shared Postgres 18 and your other apps are not affected.

If you delete the resource but keep its volumes, the data stays on disk as an unused volume.

## 14. Two-factor authentication commands

Use `docker compose -f docker-compose.selfcontained.yml exec dashboard ...` for the self-contained deploy, or `docker compose exec dashboard ...` with `docker-compose.yml`. In Coolify you can also open the dashboard container's terminal and run the `php artisan` part.

### Set up 2FA with a QR code

- Web (default): sign in with email and password. Owners and admins without 2FA are sent to `/two-factor/setup`, which shows a QR code generated on the server (no third-party QR service), a "Can't scan? Enter this key manually" option with the key in groups of 4 and a copy button, and a 6-digit code input. After confirming, the recovery codes screen shows 8 one-time codes with Copy all, Download .txt, and an "I've saved these recovery codes" checkbox.
- Terminal: `php artisan nche:admin --email=you@example.com --password='a-long-password' --with-totp` prints a scannable terminal QR code, the grouped key and 8 recovery codes.

### Redo 2FA (for example after losing the authenticator entry)

```bash
docker compose -f docker-compose.selfcontained.yml exec dashboard php artisan nche:2fa-reset --email=you@example.com
```

It asks for confirmation; add `--force` to skip the prompt. It clears the authenticator secret, the confirmation and all recovery codes. Sign out if you are signed in, then sign in with your password: the QR setup page opens, then the new recovery codes screen. Delete the old entry in the authenticator app.

If you are signed in when the reset runs, the next dashboard page sends you to the QR setup page directly.

### New recovery codes

```bash
docker compose -f docker-compose.selfcontained.yml exec dashboard php artisan nche:recovery-codes --email=you@example.com
```

Prints 8 new one-time recovery codes once, with a "Save these now" warning. All old recovery codes stop working. It asks for confirmation unless `--force` is given. It only works when 2FA is already set up.

In the dashboard, **Security** (left menu) shows how many recovery codes are left. **Regenerate recovery codes** asks for the current 6-digit code, then shows the new codes on the recovery codes screen.
