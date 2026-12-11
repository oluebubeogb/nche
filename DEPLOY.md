# Deploy Nche on Coolify

This is the production path for the VPS that already runs Coolify, Traefik, and Postgres 18. Nche adds Redis, the decision API, the dashboard, a queue worker, and the scheduler. It does not add another Postgres.

Launch hosts, both one level under `collab.name.ng` so the existing wildcard certificate can cover them:

- Dashboard: `nche.collab.name.ng`
- API: `nche-api.collab.name.ng`

Do not use a name like `api.nche.collab.name.ng`. That is two levels down and is usually outside the free wildcard certificate.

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
| `MAIL_FROM_ADDRESS` | an address you actually receive |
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

The command prints an authenticator secret once. Add it to an authenticator app before you close the terminal. Sign in at the dashboard host, then enter the current 6-digit code.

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
