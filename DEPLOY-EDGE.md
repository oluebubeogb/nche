# Deploy the edge (proxy mode)

Proxy mode lets a client protect a site without installing an SDK. They point a hostname at the edge with a CNAME; the edge checks every request against Nche and passes allowed traffic to their origin.

The edge is two containers: **Caddy** (TLS, on-demand certificates) and **edge** (Node 24). Run them on a **separate small VPS**, not on the main Coolify box. A shared IP with the dashboard would mix client traffic with your own apps, and Caddy needs ports 80 and 443 to itself.

Minimum: 1 vCPU, 1 GB RAM, Ubuntu 24.04, Docker with the compose plugin.

## 1. Give the edge a name

In Cloudflare DNS for `collab.name.ng`:

| Type | Name | Value | Proxy |
|---|---|---|---|
| A | `nche-edge` | the edge VPS IPv4 | **DNS only** (grey cloud) |
| AAAA | `nche-edge` | the edge VPS IPv6, if any | DNS only |

It must be DNS only. Caddy issues the certificate for each client hostname itself, which needs requests to reach it directly.

On the main stack, `NCHE_EDGE_CNAME_TARGET=nche-edge.collab.name.ng` (already in `.env.example`). The dashboard shows this target to clients on the **Proxy** tab.

## 2. Shared secret

Generate one value and use it on both servers:

```bash
openssl rand -hex 32
```

- Main stack (Coolify environment): `EDGE_SHARED_SECRET=<value>`, then redeploy the API.
- Edge VPS: the same value in `.env.edge`.

If the API has no `EDGE_SHARED_SECRET`, every `/internal/edge/*` call returns 401 and the edge refuses the hostname (421). It never forwards traffic it could not look up.

## 3. Put the code on the edge VPS

```bash
git clone <your repo URL> nche && cd nche
cp edge.env.example .env.edge
nano .env.edge        # NCHE_API_INTERNAL_URL, EDGE_SHARED_SECRET, ACME_EMAIL
docker compose -f docker-compose.edge.yml --env-file .env.edge up -d --build
```

Open the firewall for 80/tcp, 443/tcp and 443/udp only. Ports 8088 and 8089 are not published; only Caddy reaches them on the compose network.

## 4. Check it

```bash
curl -s http://nche-edge.collab.name.ng/healthz          # ok
docker compose -f docker-compose.edge.yml logs -f edge   # "edge listening"
```

Then in the dashboard: add a site, open **Proxy**, enter the origin URL (for example `https://origin.client.ng`), add a hostname such as `shop.client.ng`, and create the CNAME `shop.client.ng → nche-edge.collab.name.ng` in the client's DNS. Click **Verify**. Once verified, the first HTTPS request to `shop.client.ng` makes Caddy ask the edge `/tls-ask?domain=shop.client.ng`; the edge says yes only for verified hostnames, so nobody can make you issue certificates for random names.

`nche:hostnames-recheck` (daily, on the main stack's scheduler) re-checks every CNAME and unverifies hostnames that moved away.

## 5. What the edge does

- Only `http`/`https` origins, no credentials in the URL. The origin hostname is resolved once per request and the connection is pinned to that address; private, loopback, link-local, CGNAT and metadata ranges are refused (SSRF guard). `EDGE_ALLOW_PRIVATE_ORIGINS=true` turns this off for local testing only.
- Site config is cached for 15 seconds. If the API is unreachable, the edge keeps the last config it had and uses the site's fail mode for decisions.
- Gate pages (captcha, lock, face) can borrow the client's own look: a template with `<!--slot-->`, a layout URL, or automatic capture of the origin home page (head, header and footer kept, scripts removed, cached 10 minutes).
- Strips hop-by-hop headers, any `x-edge-*` header, and its own cookies before the origin. Sets `X-Forwarded-For`, `X-Forwarded-Host` and `X-Forwarded-Proto`. Removes `Server` and `X-Powered-By` from responses.
- WebSockets are passed through after the request is allowed.
- Bandwidth per site is metered and sent to the API every 30 seconds and on shutdown.

## 6. Memory

| Container | Cap |
|---|---|
| edge | 160 MB (`--max-old-space-size=112`) |
| caddy | 128 MB |

## 7. Update

```bash
cd nche && git pull
docker compose -f docker-compose.edge.yml --env-file .env.edge up -d --build
```

Certificates live in the `caddy_data` volume. Do not delete it, or Let's Encrypt rate limits can bite when every hostname re-issues at once.
