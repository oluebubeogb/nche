---
title: "Nche: Build Plan"
subtitle: "Firewall, captcha and access-gate API for client sites"
author: "Prepared for Oluebube Ogbonnaya (One)"
date: "December 2026"
---

# 0. How to use this document

**Nche** is Igbo for *watchman* or *guard*. It is a security service your clients plug into their websites. The client switches on the protection they need, such as AI-bot blocking, rate limits, IP rules, a same-URL decoy page, a multi-key lock or a face gate. Nche enforces it.

This plan is for you (One) and also for an AI coding agent. Section 20 is a short brief you can paste to an agent to start Phase 0 and Phase 1.

Reading guide:

- Sections 1 to 3: what we build, the stack and the architecture.
- Sections 4 to 8: the look-and-feel rule, data model, API, feature specs and billing.
- Section 9 onward: roadmap, security, servers, pricing, legal, risks and the migration to `nche.dev`.

**Honesty rules used in this plan.**

- Anything marked **(estimate)** is my guess, not a measured number. Measure it on your VPS before relying on it.
- Anything marked **(suggestion)** is a product or pricing choice for you to confirm.
- Third-party facts (deepface.dev, Paystack, Monnify, Caddy) were read from their docs in December 2026. Re-check them when you build, because docs change.
- Prices for third-party services that were not given to me are not stated. Check them.

## 0.1 One-page summary

| Topic | Decision |
|---|---|
| Stack | **Data plane** (decision API, captcha, lock, face, later proxy edge): Node.js + TypeScript + **Fastify**. **Control plane** (dashboard, accounts, billing, alerts): **Laravel 12 + Inertia/Vue**. **Redis** for counters and caches. **Postgres** (a new database `nche` on your existing Postgres 18) for config, logs and security state. |
| Launch hosts | `nche.collab.name.ng` (dashboard), `nche-api.collab.name.ng` (API). Move to `nche.dev` and `api.nche.dev` later. Everything is env-configurable. |
| MVP (Phase 1) | Middleware mode (Node/Express, Laravel, Next.js) with IP and country rules, rate limits, login brute-force protection, AI-bot blocking, themed block page, dashboard with live logs, API keys, usage, Paystack and Monnify billing. |
| Phase 2 | Captcha (proof-of-work + puzzle fallback), honeypots, same-URL decoy, multi-key lock, duress code, panic switch, alerts, the full white-label UI kit. |
| Phase 3 | Proxy mode with custom hostnames and TLS, face gate through the deepface.dev API. |
| Phase 4 | Self-hosted DeepFace, move to `nche.dev`, scale to a second server. |
| Golden rule | **Nche must never look like Nche inside a client's site.** Every challenge takes the host site's look and is served from the client's own domain (Section 4). |

# 1. Product scope

## 1.1 Agreed features

1. **Bot and traffic protection.**
    - Block AI crawlers and agents (GPTBot and similar) and headless browsers. Signals: user agent, published crawler IP ranges, fingerprinting, behaviour.
    - Rate limits per client and per page.
    - Login brute-force protection.
    - Honeypot fields.
    - Nche's own captcha: an invisible proof-of-work first, with a puzzle as fallback.
2. **Access rules.**
    - Block IPs or countries per page or sitewide.
    - Allow-only (listed IPs, devices or countries) per page or sitewide.
    - Time windows.
    - Device binding and passkeys.
    - One-time, expiring access links.
3. **Same-URL decoy.** An unapproved visitor gets believable alternate content at the same URL, with HTTP 200 and no redirect. The decision is made on the server. Protected pages are marked `noindex`.
4. **Face gate (high-end tier).** Only enrolled, consenting faces open the site. Live selfie with anti-spoofing. deepface.dev API at launch, self-hosted DeepFace later.
5. **Multi-key lock.** Two or more unlabeled boxes, each tied to its own TOTP secret. Two rounds, silent lockout, no cues.
6. **Duress and owner controls.** Duress code, panic switch, WhatsApp and email alerts, audit log.
7. **Platform.** Middleware mode and proxy mode, fail-open setting, dashboard, Paystack and Monnify billing.

## 1.2 What Nche is not (set expectations with clients)

- It is **application-layer protection**. It does not absorb large volumetric DDoS attacks. Your own API and dashboard sit behind Cloudflare, but client domains in proxy mode point straight at your edge server (see Section 12.4).
- Detecting AI agents that drive a real, normal-looking browser is hard. Nche will catch the honest crawlers (those that announce themselves or come from published IP ranges), headless automation and most scrapers. It will not catch everything. Say so on the pricing page.
- Facial similarity is not proof of identity on its own. deepface.dev's own docs say a passing anti-spoofing image alone cannot prove a person was present. The face gate therefore adds its own live-capture challenge (Section 8.4).

# 2. Recommended stack

## 2.1 The decision

Use **two small services that share Postgres and Redis**:

| Part | Choice | Why |
|---|---|---|
| **Data plane**: decision API, captcha, multi-key lock, face gate, access links, later the proxy edge | **Node.js 22 + TypeScript + Fastify** | You already ship Node on 1venue. Fastify handles thousands of simple requests per second on a small VPS **(estimate)**. The Node, Express and Next.js SDKs share types and code with it. The proxy edge needs streaming HTTP and WebSockets, which Node does well. |
| **Control plane**: dashboard, sign-up, API keys, rules UI, usage, billing, alerts, admin | **Laravel 12 + Inertia + Vue** | You just built the Red Star on this. Auth, queues, scheduler, mail, policies, validation and tests come built in, and that is most of a dashboard. Billing webhooks and retries fit Laravel queues well. |
| **Counters and caches** | **Redis 7** (new container, `maxmemory` set) | Rate limits, short-lived decision caches, captcha challenges, pub/sub for "config changed". |
| **Config, logs, security state** | **Postgres 18**: a separate database `nche` with its own role on your existing instance | You already run it in Coolify. Do not use the superuser or share a database with 1venue. pgvector is not needed at first. |

## 2.2 Why not the alternatives

- **Go for the decision API.** Faster and leaner, but you would learn a new language for a solo product. Node is fast enough for years of growth. If one hot path ever needs it, rewrite just that part later. The request/response contract in Section 6 stays the same.
- **Next.js for the dashboard.** One language across everything is attractive, and Next.js is a reasonable choice. I recommend Laravel because billing, queues, scheduled jobs and notifications are the boring bulk of the control plane, and Laravel already has them. If you would rather have a single TypeScript codebase, Next.js works. Just budget extra time for auth, queues and billing glue.
- **One Laravel app for everything.** Possible for the MVP. PHP-FPM is a poor fit for the proxy edge (long-lived connections) and for very low-latency decisions. Keep the data plane separate from day one.
- **ClickHouse or Kafka for logs.** Too heavy for this box. Partitioned Postgres tables are enough to start (Section 5).

## 2.3 How the two services talk

- They do not call each other over HTTP for normal work. **Laravel writes config to Postgres. Fastify reads it.**
- After a config change, Laravel publishes `config:changed:{site_id}` on Redis. Fastify drops that site from its in-memory cache and reloads it on the next request. Each site has a `config_version` number that increases on every change.
- Fastify writes decision events in batches to Postgres. Laravel reads them for the live log and usage pages.
- **Security state** (last used TOTP step, lock levels, one-time link use, recovery codes) lives in **Postgres as the source of truth**, with atomic updates. Redis may be wiped and nothing important is lost. Redis only holds counters and caches.
- Shared contracts (decision schema, config schema) live in a `contracts/` folder as JSON Schema. Both sides test against it.

## 2.4 Repository layout (monorepo, one Git repo)

```text
nche/
  apps/
    dashboard/        Laravel 12 + Inertia/Vue (control plane, billing)
    api/              Fastify + TypeScript (data plane)
    edge/             Phase 3: proxy edge (Fastify, same codebase style)
  packages/
    ui/               Themed challenge UI kit (web components + plain HTML renderers)
    sdk-node/         Express/Node middleware
    sdk-next/         Next.js middleware + components
    sdk-laravel/      Laravel package (published from a split repo for Composer)
    snippet/          Plain-site JS snippet
    contracts/        JSON Schemas shared by all
  infra/
    compose.dev.yml   Local Postgres, Redis, mail catcher
    caddy/            Phase 3 edge Caddyfile
  docs/
```

Composer needs a package at the repository root, so `sdk-laravel` is mirrored to its own repository (a simple split script or GitHub Action).

# 3. Architecture

## 3.1 Components

```mermaid
flowchart TB
  subgraph Visitor
    B["Visitor browser"]
  end
  subgraph ClientSite["Client site"]
    APP["Client app with Nche SDK"]
  end
  subgraph VPS["Nche on your VPS (Coolify)"]
    CFN["Cloudflare proxy for nche hosts"]
    API["Decision API (Fastify)"]
    EDGE["Proxy edge (Phase 3)"]
    DASH["Dashboard (Laravel)"]
    RDS[("Redis")]
    PG[("Postgres: nche db")]
    Q["Queue worker and scheduler"]
  end
  DF["deepface.dev API"]
  PAY["Paystack and Monnify"]
  B --> APP
  APP -->|"signed server-to-server calls"| CFN
  CFN --> API
  B -->|"proxy mode: client domain CNAME"| EDGE
  EDGE --> ORG["Client origin server"]
  API --> RDS
  API --> PG
  EDGE --> API
  DASH --> PG
  DASH -->|"config changed"| RDS
  Q --> PG
  API --> DF
  DASH <--> PAY
  Q -->|"alerts"| ALERT["WhatsApp and email"]
```

## 3.2 Request flow, middleware mode

```mermaid
sequenceDiagram
  participant V as Visitor
  participant C as Client app with SDK
  participant N as Nche API
  participant R as Redis
  participant P as Postgres
  V->>C: GET /admin (same URL always)
  C->>C: Local checks from cached ruleset (IP list, country, user agent)
  alt local rules decide
    C-->>V: allow, block page, or decoy rendered in the site's own layout
  else needs shared state (rate limit, lock, grant)
    C->>N: POST /v1/decide (HMAC signed, 300 ms timeout)
    N->>R: counters, lock state
    N-->>C: decision JSON
    C-->>V: allow, block, decoy or challenge in the site's own layout
  end
  C-)N: batched events (async, never blocks the visitor)
  N-)P: write events in batches
```

Key points:

- The SDK downloads a **ruleset** (`GET /v1/ruleset`, with ETag) every 30 to 60 seconds and evaluates stateless rules **locally**. Most requests never leave the client's server. This is what keeps latency low for Nigerian clients whose users are far from your VPS.
- The SDK calls `/v1/decide` only for rules that need shared state. Examples: rate limits, lockouts, access-link use, grant verification of a new device.
- If the call fails or times out, the SDK applies the site's **fail mode** (Section 8.7).
- Everything a visitor sees is rendered **by the SDK inside the client's own app**, on the client's own domain (Section 4).

## 3.3 Request flow, proxy mode (Phase 3)

```mermaid
sequenceDiagram
  participant V as Visitor
  participant K as Caddy (TLS, on-demand certs)
  participant E as Nche edge (Fastify)
  participant O as Client origin
  V->>K: GET https://client-site.com/admin
  K->>E: forward with Host header
  E->>E: Decide in-process (config in memory, Redis counters)
  alt allowed
    E->>O: proxied request (clean headers, real IP in X-Forwarded-For)
    O-->>E: response
    E-->>V: response
  else decoy, block or challenge
    E-->>V: page built in the client's own HTML shell (200 for decoy)
  end
```

In proxy mode the visitor never receives the secret page unless allowed, because the origin is never contacted for unapproved visitors.

## 3.4 Latency budget (all numbers are estimates, measure them)

| Step | Budget |
|---|---|
| SDK local rule check (cached ruleset) | under 1 ms |
| SDK decision-cache hit (for example, a recently blocked IP) | under 1 ms |
| Network round trip, client server to Nche API | **Unknown until you pick the VPS location.** Lagos to Europe is often 150 to 250 ms **(estimate, measure with `ping` and `curl -w`)**. Keep-alive connections avoid repeating the TLS handshake. |
| Nche server time per decision (auth from memory, config from memory, 2 to 3 Redis calls) | target **p95 at or under 15 ms** |
| SDK remote-call timeout | **300 ms default**, configurable per site, then apply the fail mode |
| Proxy mode, in-process decision | target under 5 ms, plus one extra network hop to the origin |
| Proof-of-work captcha on the visitor's device | target 200 to 800 ms, with adaptive difficulty |
| Face check (deepface.dev call, plus capture) | deepface.dev's own example shows about 0.5 s of compute for one verify call. Plan for **1 to 3 seconds** end to end and show a progress state. It happens once per session. |

Design consequences:

- **At least 90% of requests should be decided locally** in the SDK. Static assets (images, CSS, JS) are excluded by the SDK matcher and never reach Nche.
- Choose a VPS region close to most clients if you can. Ask Contabo which locations your plan offers. I did not verify whether they have an African location.
- A circuit breaker in the SDK stops calling Nche for 10 to 30 seconds after 5 consecutive failures, so a Nche outage does not slow down client sites.

# 4. The look-and-feel rule: Nche must disappear into the client's site

**Rule:** a visitor should never feel they were sent to a "security page" or a third-party sandbox. Every challenge and every message must look like part of the client's own site: multi-key lock boxes, captcha, face check, decoy page, block and rate-limit pages. The lock page must look like a normal page of that site.

This is a core design constraint, not a polish item. It shapes the SDKs, the edge, the API and the UI kit, so it is built in from Phase 0.

## 4.1 Principles

1. **Render in the site's own page.** No branded iframes, popups or redirects. Challenges are plain HTML plus a small script, or light web components, placed in the client's own DOM and layout.
2. **Inherit, don't impose.** Our styles use `font: inherit`, `color: inherit`, `currentColor`, and `background: transparent` wherever possible, so a challenge takes the host's fonts and colours without being told.
3. **Same-origin only.** Every URL the visitor's browser touches is on the client's own domain: the page, the scripts, the API calls, the camera upload. No `nche.collab.name.ng` (or `nche.dev`) in the address bar, network tab, popups or console where we can avoid it.
4. **White-label by default.** No Nche logo, name or wording in anything a visitor sees. The only exception is an optional small "Protected by" badge on the Free tier.
5. **The client owns the words.** All copy and language is editable per site.
6. **Decoy and lock look like normal pages.** They use the client's header, footer and layout.

## 4.2 Rendering inside the site's own DOM

The UI kit (`packages/ui`) ships two forms of the same components:

- **Server-side renderers** (functions that return an HTML string) used by the Node, Next.js and Laravel SDKs and by the proxy edge. The result is plain HTML that goes straight into the client's page.
- **Tiny client scripts** for behaviour only: the proof-of-work worker, the lock-box input handling, the camera capture. They are small, have no brand strings and are served from the client's own domain.

Component choice, in order of preference:

1. **Plain HTML + scoped CSS using CSS variables.** Best for inheriting the site's look. This is the default.
2. **Light-DOM web components** (custom elements without Shadow DOM) when we need behaviour, for example `<x-lock>`. They still inherit everything from the page.
3. **Shadow DOM** only where a client's CSS would break a component (rare). CSS variables and inherited properties like `font` and `color` still pass through the shadow boundary, so the look still follows the host.
4. **Iframes: avoided.** The only allowed case is a payment or third-party capture the browser forces into a frame. We have none planned. If a client's page already loads in an iframe, that is their business.

Element and class names are **neutral and configurable** (`ui.prefix`, default something short and meaningless). No `nche` in markup, filenames or cookie names.

## 4.3 Auto-inheriting the site's style

Our CSS follows a fixed order. Every property has a fallback that inherits from the page:

```css
.x-field {
  font: inherit;                       /* site font, size, weight */
  color: var(--x-text, inherit);       /* site text colour */
  background: var(--x-field-bg, transparent);
  border: 1px solid var(--x-border, color-mix(in srgb, currentColor 25%, transparent));
  border-radius: var(--x-radius, inherit);
  padding: var(--x-space, .6em .8em);  /* em units scale with the site's font size */
  accent-color: var(--x-accent, currentColor);
}
.x-button {
  font: inherit;
  color: var(--x-accent-text, Canvas);
  background: var(--x-accent, currentColor);
  border-radius: var(--x-radius, .4em);
}
```

Where the tokens come from, highest priority first:

1. **Per-site theme tokens set in the dashboard** (font family, text, background, accent, border, error colour, radius, spacing, input height, button style).
2. **The site's own CSS variables.** In the dashboard the owner can map our tokens to their variables, for example `accent = var(--primary)` or `radius = var(--bs-border-radius)`. The kit simply writes `--x-accent: var(--primary)`.
3. **Inherited values** (`inherit`, `currentColor`, `Canvas`/`CanvasText` system colours). Zero configuration, good for most sites.

Extra options for a native feel:

- **"Use my classes."** The owner can give class names for inputs, buttons, cards and headings (for example `form-control`, `btn btn-primary` for Bootstrap, or a Tailwind class string). The renderer then outputs the site's own classes, so the challenge is styled by the site's own CSS. This is the strongest option and works well in middleware mode.
- **Dark mode** follows the site (`color-scheme: inherit`, or the site's own class or attribute), not our own setting.
- **CSP.** The renderers accept a nonce for inline styles and scripts, so they work on sites with a strict Content-Security-Policy.
- **Accessibility.** Lock boxes have no visible labels by design, so give them neutral, non-revealing `aria-label`s ("Field 1", "Field 2") and document the trade-off for clients that must meet accessibility rules.

## 4.4 Middleware mode: inside the client's own layout

The SDK does not return a stand-alone Nche page. It gives the client's framework the **fragment**, and the client's own template wraps it.

| Framework | How the challenge is rendered |
|---|---|
| **Laravel** | `@nche('lock')` Blade directive and a `<x-gate />` Blade component. The package also provides a middleware that renders the fragment inside the site's own layout (`@extends('layouts.app')` is configurable), so the header, footer and fonts come from the site. |
| **Express/Node** | `nche.render(res, 'lock', { layout: (html) => yourTemplate(html) })`. Works with EJS, Handlebars, Pug or plain template strings. |
| **Next.js** | Server components: `<NcheGate kind="lock" />` placed inside the site's own layout, plus a middleware helper that rewrites to a route the site controls. |
| **Plain sites with no server code** | The JS snippet can show a themed **captcha or honeypot** in the page. It **cannot** safely do gates or decoys, because the real content is already in the browser. For those sites recommend proxy mode, or a CNAME on the client's own subdomain pointing at Nche so URLs still show the client's domain. |

The client can also **override the page entirely** with a callback. For example `onDecoy(req) => res.render('news')` lets a site show one of its real, ordinary pages as the decoy. `onBlock`, `onChallenge` and `onThrottle` work the same way.

## 4.5 Proxy mode: inside the client's own HTML shell

In proxy mode the edge builds the page itself, so it needs the client's look. Three ways to get the client's shell, in order of reliability:

1. **Client-supplied template.** The owner uploads or points to an HTML template containing a slot marker, for example `<!--slot-->`. Their own CSS, fonts, header and footer are in it. Most reliable.
2. **Shell URL.** The owner names a lightweight page on their origin (for example `/shell`). The edge fetches it without cookies, caches it for a short time (about 5 minutes **(suggestion)**), and fills the slot. It never includes user-specific data.
3. **Auto-capture (best effort).** The edge fetches the site's public home page, keeps `<head>` (stylesheets, fonts, meta) plus the header and footer, and replaces the main content with the challenge. This is a heuristic and will not suit every site. Offer it as a quick start, not a promise.

The decoy in proxy mode can also be **another real page on the client's own origin**. For example, requests to `/admin` from an unapproved visitor can be served the content of `/about`, fetched by the edge, with a 200 status and the URL unchanged.

## 4.6 Same-origin URLs only

Everything the browser requests goes to **the client's own domain** under a configurable path prefix (default is neutral and short, set per site, for example `/_s/`).

- **Middleware mode:** the SDK mounts a small handler at that prefix on the client's own server. It serves the UI scripts and CSS from the package itself (no CDN), and relays lock submissions, captcha solves and face captures to the Nche API **server-to-server with an HMAC signature**. The browser never talks to Nche.
- **Proxy mode:** the edge answers the same prefix on the client's domain itself.
- **Hashed, neutral asset names** (`/_s/a3f9c1.js`), with no "nche" strings in the files. Dev-mode logging only. Production JS writes nothing to the console.
- **Neutral cookie names** (configurable) set on the client's domain.
- **Headers:** the SDK and the edge do not send `Server: nche` or any `X-Nche-*` header to visitors. Internal request IDs stay internal.
- **Face check:** the browser's camera permission prompt shows the origin of the page asking. Because capture happens on the client's own domain, the prompt will show the **site's own domain**, not ours. The selfie goes to the client's server (or edge) and is relayed to Nche, then to deepface.dev. This extra hop must be in the client's data-processing agreement (Section 14).
- **Plain snippet sites:** if the snippet needs to call an API, the client adds a CNAME such as `n.client-site.com` to a Nche endpoint, so calls still stay on their domain.

**Honest limits.** This is best-effort white-labelling, not invisibility. A technical person can still spot Nche through the CNAME target in DNS (proxy mode), the IP address owner, or behavioural patterns. Do not promise otherwise.

## 4.7 White-label and copy

- **No Nche logos, badges or wording by default** on any paid tier.
- **Free tier only:** a small "Protected by Nche" badge or text link. It is the price of Free **(suggestion)**. Paid tiers turn it off. It is never shown on lock, decoy, face or block pages, only where a captcha widget sits on a form.
- **Copy and language are editable per site.** A `site_messages` table holds keys such as `block.title`, `block.body`, `captcha.prompt`, `face.consent`, `face.camera_hint`, `throttle.body`, per locale. Defaults are plain, neutral English. The owner can add other languages. Messages support a few safe placeholders (`{retry_after}`, `{site_name}`).
- The lock page has **no copy at all by design** (no labels, no hints, no error text). Only the page chrome comes from the client's layout, and the owner can add their own heading text.

## 4.8 Where this shows up in the build

| Phase | What ships for the look-and-feel rule |
|---|---|
| **0** | Decide the prefix, token names and class-name rules. Create the `packages/ui` skeleton. Ruleset and env include `UI_PREFIX`, no brand strings in any output. |
| **1** | SDKs render the **block page and throttle page** using the client's layout via callback and fragment, themed from inherited styles. Same-origin handler skeleton mounted at the prefix. Dashboard has a preview of the block page with the site's own look. |
| **2** | Full UI kit: captcha widget, honeypot, lock boxes, decoy rendering, theme tokens, "use my classes", CSS-variable mapping, per-site copy and languages, free-tier badge. |
| **3** | Proxy-mode shell handling (template, shell URL, auto-capture), same-origin face capture and camera UI. |
| **4** | Theming polish, a visual preview inside the dashboard against the client's real page, an automated check that no brand strings leak into responses. |

Add to the **definition of done** for every visitor-facing screen: *it is tested on a plain site, a Bootstrap site and a Tailwind site, and no request to an Nche hostname appears in the browser's network tab.*

# 5. Data model

Postgres, database `nche`. Names are suggestions. All IDs are prefixed ULIDs (`acc_`, `site_`, `rul_`). All times `timestamptz`. Money is stored in **kobo** (integer).

## 5.1 Accounts and billing (owned by Laravel)

| Table | Main columns |
|---|---|
| `accounts` | id, name, status, plan_code, created_at |
| `users` | id, account_id, email, password_hash (Argon2id), role (owner, admin, viewer), totp_secret_enc, recovery_codes_hash |
| `plans` | code (free, starter, pro, elite), limits jsonb, price_kobo_monthly |
| `subscriptions` | id, account_id, plan_code, status, current_period_end, grace_until |
| `payments` | id, account_id, **provider** (`paystack` or `monnify`), provider_reference (unique with provider), amount_kobo, currency, status, paid_at, raw jsonb |
| `billing_events` | id, provider, event_id (unique with provider), type, received_at, processed_at, payload jsonb. Used for idempotency. |
| `usage_counters` | site_id, period (month), decisions, captcha_solves, face_checks, bytes_proxied |

## 5.2 Sites and keys

| Table | Main columns |
|---|---|
| `sites` | id, account_id, name, mode (`middleware`, `proxy`), origin_url (proxy), fail_mode (`open`, `closed`), panic_locked_at, config_version, ui_prefix, theme jsonb, ui_classes jsonb, shell_mode, shell_ref, status |
| `site_hostnames` | id, site_id, hostname (unique), verify_token, verified_at, tls_status |
| `api_keys` | id, site_id, key_id (public id), kind (`public`, `secret`), secret_enc (AES-GCM), last_used_at, revoked_at |
| `site_messages` | site_id, locale, key, value |

## 5.3 Rules and access

| Table | Main columns |
|---|---|
| `rules` | id, site_id, type (`ip`, `country`, `ua`, `rate_limit`, `login_guard`, `time_window`, `allow_only`, `honeypot`, `captcha`, `lock`, `face`, `device`), scope (`site` or path pattern), action (`allow`, `block`, `throttle`, `challenge`, `decoy`), config jsonb, priority, enabled |
| `lists` / `list_entries` | list_id, kind (`ip`, `cidr`, `country`, `asn`), value |
| `decoys` | id, site_id, kind (`html`, `origin_path`), body or path, status_code (200), headers jsonb |
| `devices` | id, site_id, token_hash, label, trusted, passkey_credential jsonb, last_seen_at |
| `access_links` | id, site_id, token_hash, path_scope, max_uses, uses, expires_at, created_by |
| `bot_signatures` | id, name, category (`ai_crawler`, `ai_agent`, `headless`, `scraper`, `search_good`), ua_pattern, ip_ranges_source, verify_method |

## 5.4 Multi-key lock and face

| Table | Main columns |
|---|---|
| `lock_configs` | id, site_id, scope, window_seconds (default 120, max 300), min_boxes, max_failures (4), lock_steps jsonb (`[900, 3600, 86400]`), duress_hash |
| `lock_keys` | id, lock_config_id, position, owner_label (dashboard only), secret_enc, **last_used_step**, active |
| `lock_state` | site_id, subject_hash (device token + IP), failures, lock_level, locked_until, updated_at |
| `recovery_codes` | id, lock_config_id, key_id, code_hash, used_at |
| `face_subjects` | id, site_id, display_name, consent_at, consent_version, consent_evidence jsonb, status, deleted_at |
| `face_templates` | id, subject_id, provider, model, detector, embedding_enc, dims, created_at |

## 5.5 Logs and audit

| Table | Main columns |
|---|---|
| `events` (partitioned by month) | id, site_id, ts, kind, decision, reason, rule_id, path (no query string), ip_trunc, ip_hmac, ip_full (nulled after 7 days), country, ua_class, latency_ms, request_id |
| `event_rollups` | site_id, minute, decisions by type. Counts allowed requests without storing each one. |
| `alert_channels` / `alert_log` | channel (email, whatsapp), target, rules, sent_at, status |
| `audit_log` | id, account_id, user_id, action, target, ip_trunc, ts. For dashboard actions. |

**Logging policy to keep Postgres small:** store every block, challenge, decoy, lock and face event. For plain allowed requests store only per-minute rollups plus a 1% sample **(suggestion)**. Retention is set by plan. A nightly job drops old partitions.

# 6. API design

## 6.1 Hosts and versioning

- Base URL comes from env: `NCHE_API_BASE_URL` (launch: `https://nche-api.collab.name.ng`). SDKs read `NCHE_API_BASE_URL` too, and default to the value baked into their release. See Section 16.
- All routes under `/v1`. Breaking changes only in `/v2`.
- JSON in and out. Errors: `{ "error": { "code": "...", "message": "..." } }` with a request ID.

## 6.2 Authentication

Two key kinds per site:

- **Public key** `pk_live_...`: identifies the site. Safe in HTML. Used by the plain snippet and the captcha widget. It can do nothing sensitive.
- **Secret key** `sk_live_...` with a **key ID**: used by server SDKs. It is shown **once** at creation. Requests are signed with HMAC.

Signed request headers:

```text
X-Key-Id: key_01J...
X-Timestamp: 1765459200
X-Signature: hex(HMAC_SHA256(secret, timestamp + "." + METHOD + "." + path + "." + sha256(body)))
```

Rules:

- Reject if the timestamp is more than **300 seconds** off server time.
- Compare signatures in constant time.
- The server needs the secret to verify, so it is stored **encrypted** (AES-256-GCM, Section 10), never in plain text. Cache the decrypted key in memory only.
- For Phase 0 or very simple tools, `Authorization: Bearer sk_...` can be allowed on a few non-sensitive routes. Do not allow it for lock, face or grant routes.
- Revocation is instant: dashboard action invalidates the in-memory entry over Redis pub/sub.
- Pre-auth rate limit on IP (cheap), post-auth limit per key (Section 10).

## 6.3 Key endpoints

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /v1/ruleset` | secret (ETag) | Rules, lists and bot signatures for local SDK evaluation. |
| `POST /v1/decide` | secret | Decide for one request. Body: IP, method, path (no query), selected headers (UA, Accept-Language, Referer), device token, country if known, optional login identifier hash. |
| `POST /v1/events` | secret | Batch of events (login failures, SDK decisions made locally). |
| `POST /v1/login/report` | secret | Report a failed or successful login for brute-force counting. |
| `POST /v1/captcha/challenge` | public | Issue a proof-of-work challenge (relayed through the client's own domain). |
| `POST /v1/captcha/solve` | public | Verify the solution, return a short-lived single-use token. |
| `POST /v1/captcha/verify` | secret | Client server confirms a token. |
| `POST /v1/lock/attempt` | secret (via SDK relay) | Submit round 1 or round 2 of the multi-key lock. |
| `POST /v1/grant/verify` | secret | Verify a signed access grant (also verifiable locally by SDK). |
| `POST /v1/links` / `POST /v1/links/redeem` | secret | Create and redeem one-time access links. |
| `POST /v1/face/enroll` | secret | Enroll a consenting person (needs a consent record). |
| `POST /v1/face/verify` | secret | Live-capture check against enrolled faces. |
| `DELETE /v1/face/subjects/{id}` | secret | Delete a person's templates. Also available in the dashboard. |
| `GET /v1/decoys/{id}` | secret | Fetch decoy content for caching by the SDK. |
| `POST /v1/panic` | secret | Panic switch (also in the dashboard). |
| `GET /health`, `GET /ready` | none | Health checks for Coolify. |

The dashboard (Laravel) writes configuration directly to Postgres. There is **no public management API** in the MVP. Add one in Phase 4 if clients ask for infrastructure-as-code.

## 6.4 Example decision

Request:

```json
POST /v1/decide
{
  "ip": "102.89.34.10",
  "method": "GET",
  "path": "/admin/reports",
  "headers": { "user-agent": "Mozilla/5.0 (compatible; GPTBot/1.1)", "accept-language": "en" },
  "device_token": "d_9f2c...",
  "country": "NG"
}
```

Response (blocked AI crawler):

```json
{
  "request_id": "req_01JF3Z8K...",
  "decision": "block",
  "status": 403,
  "reason": "ai_crawler",
  "rule_id": "rul_01JF...",
  "ttl_s": 60,
  "cache_scope": "ip",
  "config_version": 42,
  "signals": { "bot_category": "ai_crawler", "bot_name": "GPTBot", "verified_ip": true }
}
```

Response (same-URL decoy, with a 200):

```json
{
  "request_id": "req_01JF3Z9A...",
  "decision": "decoy",
  "status": 200,
  "reason": "ip_not_in_allowlist",
  "ttl_s": 30,
  "decoy": {
    "id": "dcy_01JF...",
    "kind": "html",
    "headers": { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "private, no-store", "Vary": "Cookie" }
  },
  "config_version": 42
}
```

Possible `decision` values: `allow`, `block`, `throttle` (429 with `retry_after_s`), `challenge` (with `kind`: `captcha`, `lock`, `face`, `passkey`), `decoy`. The `reason` and `signals` fields are for the client's own logs and are **never shown to the visitor**.

## 6.5 Webhooks into Laravel

- `POST /billing/webhook/paystack` and `POST /billing/webhook/monnify`. Both are always live (Section 7).
- Do not use `/v1` for these. They are on the dashboard host, not the API host.

# 7. Billing: Paystack and Monnify, switchable from env

## 7.1 The switch

```text
PAYMENT_PROVIDER=paystack        # or: monnify

PAYSTACK_SECRET_KEY=sk_...
PAYSTACK_WEBHOOK_SECRET=whsec_...   # new signing secret, see 7.4
PAYSTACK_PUBLIC_KEY=pk_...

MONNIFY_API_KEY=...
MONNIFY_SECRET_KEY=...
MONNIFY_CONTRACT_CODE=...
MONNIFY_BASE_URL=...              # sandbox or live, from Monnify's docs
```

`PAYMENT_PROVIDER` only decides which provider handles **new checkouts**. It never affects payments already started or webhooks.

## 7.2 One billing adapter interface

The rest of the app calls only the interface. One adapter class per provider.

```php
interface PaymentProvider
{
    public function name(): string;                                   // 'paystack' | 'monnify'
    public function startCheckout(Account $a, Plan $p, int $months): CheckoutSession; // returns redirect URL + reference
    public function verifyPayment(string $reference): PaymentResult;  // server-to-server lookup
    public function verifyWebhook(string $rawBody, array $headers): ?WebhookEvent; // null if signature bad
    public function refund(Payment $p, ?int $amountKobo = null): RefundResult;
}
```

A `BillingManager` picks the adapter:

- For **new checkouts**: the adapter named by `PAYMENT_PROVIDER`.
- For **verifying, refunding and receipts**: the adapter named in `payments.provider` for that payment. This is why each payment record stores its provider.

## 7.3 Billing model: prepaid periods (recommendation)

- Plans are paid for **1, 3 or 12 months** at a time. Nche stores `current_period_end`.
- Email reminders go out 7, 3 and 1 days before expiry with a "renew" link. After expiry there is a short grace period **(suggestion: 5 days)**, then the account drops to Free. Protections beyond Free limits stop, with a warning in the dashboard first.
- Why: card auto-renewals fail often in Nigeria, bank-transfer payment through Monnify does not support card-style recurring charges in the same way **(check Monnify docs before assuming otherwise)**, and one model works the same on both providers. You can add Paystack card auto-renewal later without changing the rest.

## 7.4 Webhooks (both always live)

Routes on the dashboard host: `POST /billing/webhook/paystack` and `POST /billing/webhook/monnify`.

Common rules for both:

1. Read the **raw body** before any JSON parsing. Verify the signature. Reject with 401 if bad.
2. Insert into `billing_events` with a unique key `(provider, event_id)`. If it already exists, return 200 and do nothing (idempotent).
3. Return **200 immediately**. Do the real work in a queue job.
4. In the job, **do not trust the webhook body alone**. Call the provider's transaction lookup (`verifyPayment`) and compare reference, amount and currency with what you expected. Then mark the payment paid and extend the subscription.
5. Log the event without storing card or bank details.

**Paystack specifics (from Paystack's docs, December 2026):**

- Newer integrations get a header `Paystack-Signature: t=<unix>,v1=<keyid>:<hex>`. The signature is HMAC-SHA512 over `t + "." + rawBody` using the webhook signing secret (starts with `whsec_`). Reject if `t` is more than 300 seconds from your server time. An event can carry more than one `v1`, so check each one, using a constant-time compare.
- The docs say that if events do not yet carry this header, keep verifying the older `x-paystack-signature` header (HMAC-SHA512 of the raw body using your secret key) until they do. **Implement both**, prefer the new one when present, and check the Paystack dashboard to see which your account sends.
- Paystack retries unacknowledged events (every 3 minutes for the first 4 tries in live mode, then hourly for up to 72 hours). Amounts are in the lowest currency unit (kobo).

**Monnify specifics (from Monnify's docs and support pages):**

- Header `monnify-signature`: lowercase hex HMAC-SHA512 of the raw body, keyed with your Monnify **client secret key**. (The docs describe it as a SHA-512 hash, but the code samples and published test values match HMAC-SHA512. Write a unit test with a known vector.)
- Monnify says notifications come from the IP `35.242.133.146`. If you check it, remember that your dashboard sits behind Cloudflare, so use the real client IP header only from Cloudflare's published ranges.
- The sandbox does not send a signature header, so test verification with your own signed requests. **Never add a "skip verification in test" bypass.**
- Retries every 5 minutes up to 12 times if you do not return 200. Deduplicate on the transaction reference. Amounts in the payload are naira decimals (for example `5000.00`), not kobo, so convert carefully.

## 7.5 Switching providers safely

- Both webhook routes stay registered at all times. A route whose provider has no keys configured returns 503 and logs a warning.
- Switch the env value, redeploy. Old pending payments still verify through their stored provider.
- A test in CI creates a payment with each provider (mocked) and flips `PAYMENT_PROVIDER` mid-test to prove nothing breaks.
- Refunds and receipts always go through `payments.provider`.

## 7.6 Billing done checklist (used in Phase 1)

- [ ] Checkout works on Paystack test mode and Monnify sandbox.
- [ ] Both webhook signatures verified with unit tests, including bad signatures and replays.
- [ ] Idempotency proven: the same event sent twice credits once.
- [ ] Amount mismatch is rejected and flagged.
- [ ] Subscription extends, reminders send, expiry and grace work (scheduler).
- [ ] Switching `PAYMENT_PROVIDER` does not break pending payments.
- [ ] Receipts and an invoice list in the dashboard.

# 8. Feature specs

## 8.1 Bot and traffic protection

**Layers, cheapest first:**

1. **User-agent signatures** (`bot_signatures`): categories `ai_crawler` (for example GPTBot, ClaudeBot, CCBot, PerplexityBot, Bytespider and similar), `headless` (HeadlessChrome, Puppeteer, Playwright defaults), `scraper` (curl, python-requests, scrapy and similar), and `search_good`.
2. **Published IP ranges.** Where a vendor publishes crawler IP lists, a nightly job downloads them. A request that claims to be a known crawler but comes from outside its published ranges is flagged as **spoofed**. Googlebot and Bingbot are verified by reverse-DNS plus forward-DNS, not by a list. Only verified good search bots are allowed through.
3. **Fingerprinting and behaviour** (in the captcha script and snippet, Phase 2): `navigator.webdriver`, missing languages or plugins, impossible screen sizes, timing of form fills, no mouse or touch events, request rate patterns per device token. Each signal adds to a risk score.
4. **TLS fingerprint (JA3/JA4)** is only visible in **proxy mode**, because the edge terminates TLS. Treat as a Phase 4 extra.

**What each mode can see:**

| Signal | Middleware mode | Proxy mode |
|---|---|---|
| Headers and IP | Yes | Yes |
| Client-side signals | Only with the snippet or captcha script | Only with the injected script |
| TLS fingerprint | No | Yes |
| Full request body | No (never sent to Nche) | Yes, in memory only, never stored |

**Rate limits.** Token bucket in Redis, keyed `site:rule:subject` where the subject is the device token or the IP. Configure per site and per path pattern, for example "60 per minute on `/search`, 5 per minute on `/login`". Action on exceed: `throttle` (429 with `Retry-After`) or `challenge` (captcha). The 429 page uses the site's own look (Section 4).

**Login brute-force protection.** The client app reports failures with `report login failure(identifier_hash, ip)`. Nche counts per identifier and per IP. After N failures (default 5) in a window, the next login attempts get a captcha, then a temporary block. Identifiers are hashed on the client side, so Nche never sees raw usernames or emails.

**Honeypots.** The renderer adds a hidden field, named like a real one (`website`, `phone2`), hidden with CSS and `tabindex=-1`. If it comes back filled, the submission is a bot. The field name is rotated per site.

**Captcha** (Phase 2):

- **Invisible proof-of-work first.** The server issues a signed challenge (`challenge_id`, `salt`, difficulty). The browser finds a nonce so that `sha256(salt + nonce)` starts with N zero bits, in a Web Worker. Difficulty rises with the risk score. The solution is verified and exchanged for a single-use token, valid for about 5 minutes **(suggestion)**, bound to the site key.
- **Puzzle fallback** when the risk is high or the proof-of-work fails: start with a simple, accessible choice such as "type the characters" or "pick the odd one". Keep it simple and themed.
- Be honest with clients: proof-of-work makes bulk abuse more expensive. It does not stop a determined attacker with a real browser. The risk signals and the rate limits do the rest.

## 8.2 Access rules

- **Block** and **allow-only** lists of IPs, CIDR ranges and countries, per path pattern or sitewide. Allow-only means: if the visitor is not on the list, the action is `decoy` or `block`, as configured.
- **Country** comes from, in order: a header the client already has (for example `CF-IPCountry` when the client is behind Cloudflare), otherwise Nche's own lookup. For the lookup, MaxMind GeoLite2 is a common free database but needs a free MaxMind account and has licence and update terms **(check before use)**. Treat country as approximate.
- **Time windows:** open only on set days and hours in the site's time zone (for example Africa/Lagos).
- **Device binding and passkeys:** a device becomes trusted after a successful gate (lock or face) and owner approval, and is stored by hash. Passkeys use WebAuthn; the relying party ID is the client's own domain, which fits the same-origin rule.
- **One-time access links:** `https://client-site.com/path?k=...` or a path token. Stored hashed, with `max_uses` and `expires_at`. Redemption is an atomic database update so two people cannot both use a single-use link.
- **IP caveat to tell clients:** Nigerian mobile networks share and rotate IPs. Allow-only rules should accept a trusted device token or a face or lock pass as well. Pure IP allow-lists suit offices and VPNs.

## 8.3 Same-URL decoy

- The decision is made on the **server** before any real content is sent. In middleware mode the SDK does not call the real route handler. In proxy mode the origin is never contacted.
- Status **200**, no redirect, same URL. The decoy uses the **client's own layout** (Section 4). Content kinds: HTML written for the site, or `origin_path` (another real page of the same site).
- Always send `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store` and `Vary: Cookie`. This stops a CDN in front of the client from caching the decoy under the real URL and stops search engines from indexing it.
- **Cloaking and SEO caveat:** showing search engines different content from what some visitors see can break search engine rules. Rules: protected pages are never indexable, the decoy is never served to a *verified* good search bot as a way to rank, and the dashboard says this clearly when a client turns the decoy on. See Section 14.
- The decoy should be neutral and harmless. It is a privacy tool, not a way to mislead people into harm.

## 8.4 Face gate (Elite tier)

**Flow:**

1. **Enrol.** The site owner invites a person. The person sees a consent screen in the site's own look, takes 2 to 5 selfies, and consent is recorded (Section 14).
2. **Store.** The embedding (a vector of numbers from the face model) is stored **encrypted**. By default **do not keep the raw photos** after the embedding is made.
3. **Check.** A visitor gets the face page. The browser captures a live sequence of frames. Nche runs checks, then asks deepface.dev for an embedding and compares it to enrolled embeddings. A match opens the site (a signed grant). Anything else gets the decoy.

**deepface.dev at launch (from their docs, December 2026):**

- REST API at `https://api.deepface.dev`, key in the header `x-api-key`. Endpoints: `POST /verify` (two images), `POST /represent` (one image to embedding), `POST /compare` (image or vector against vectors). `GET /capabilities` lists the models and detectors allowed. Keep the key on the server only.
- Price: **50 free calls per month** (100 with a saved card). Standard image calls start at about **$2 per 1,000**, with volume discounts that can bring it down to about $1 per 1,000. A photo compared with saved vectors counts as one image call. Failed or invalid requests are not charged, but completed no-face and non-match results are.
- **Anti-spoofing is optional:** use `anti_spoofing=true` only when `/capabilities` shows it is available. Their docs warn that a passing still image does not prove a person was present. A spoof returns HTTP 422 `spoof_detected`.
- Rate limits and queue timeouts exist. Handle 429 and 503 with backoff and a total time budget.
- The vector comparison is simple maths, so Nche can compare the new embedding with stored ones **locally**, instead of paying for extra calls. Use `/represent` once per attempt.

**Nche's own extra liveness layer (needed because a single still is weak):**

- The server issues a random challenge for each attempt (for example "turn your head left", "blink", or "read these two digits"). The browser captures several frames during it. Nche checks that the frames differ in the expected way, then sends the best frame to deepface.dev with `anti_spoofing=true`. This is an extra layer built by you. Plan time for it and test it against printed photos and phone screens.
- Rate limit face attempts hard: per device, per IP and per site per day. **Every attempt costs money**, so an attacker must not be able to burn your deepface.dev quota. Require the proof-of-work captcha **before** any face call.

**Moving to self-hosted (Phase 4):**

- Self-host DeepFace in Docker (`pip install deepface` in a small Python API) with **Facenet512** and `anti_spoofing` enabled, memory-capped around **2 GB** (estimate), model loaded once at startup.
- **Embeddings from different models do not compare to each other.** Before launch, call `/capabilities` and choose the model deepface.dev and your self-hosted version can both run (ideally Facenet512). Store `provider`, `model` and `detector` with every template. If the models differ later, people must **re-enrol**, unless you kept their encrypted photos with their consent. Decide this before you enrol the first real person.
- Use a `FaceProvider` interface (`represent`, `compare`) in the code. The deepface.dev and self-hosted versions are two adapters, and an env var `FACE_PROVIDER=deepface_dev|self_hosted` switches them.

**Privacy rules for faces:** see Section 14. Short version: explicit consent, encrypted templates, deletion on request, no mass use, small enrolled lists.

## 8.5 Multi-key lock

**Setup.** A protected site or path has `n >= 2` boxes (**3 for the top tier**). Each box has its own independent TOTP secret (standard 30-second steps, 6 digits), shown as a QR code once to the person who will own it. One person can own several boxes, or each box can belong to a different person.

**Page.** Unlabeled, plain input boxes in the **site's own layout and style** (Section 4). No `maxlength`, no placeholder, no length hint, no progress, no error text, no colour change. Users can type any number of characters. The server trims whitespace, then compares the exact string.

**Round 1.** For each box *i*, the submitted text must equal the TOTP code for some step `s1_i` in the window `[now_step - W/30, now_step + 1]`. `W` is the window in seconds: **120 by default, 300 at most**. The step must also be greater than `last_used_step_i`.

**Round 2.** The page always moves on to round 2, whatever happened in round 1. The state is carried in a server-side session (or signed, encrypted token), so nothing leaks. For each box *i*, the new code must come from a step `s2_i` that is **strictly greater than `s1_i`** and **close to now** (current step ±1). So the users must wait for the authenticator to show the next code, and type the new codes.

**Result.**

- All boxes right in both rounds: success. Nche issues a signed **grant** (cookie on the client's domain, with expiry and device binding). The SDK verifies it locally, so there is no extra call on later requests.
- Anything else: the page looks exactly as before and returns to round 1. There is no sign of which box, which round or whether the attempt was counted.
- The only visible difference between success and failure is that on success the real site opens. That cannot be hidden.

**Replay protection.** When a code matches, store its step as `last_used_step` for that box using one atomic SQL update (`UPDATE ... SET last_used_step = $s WHERE id = $id AND last_used_step < $s`). A code can never be used twice, even by two requests at the same instant.

**Constant time.** Always check all boxes and both rounds without early exit. Pad every response to a fixed minimum time (for example 300 ms) plus a little random jitter, so timing reveals nothing.

**Failure counting and lockout.**

- An **attempt** is a completed round 1 plus round 2 pair. The **4th failed attempt** triggers a lock. Make the number configurable (`max_failures`, default 4). *Open decision: confirm "4th failed attempt locks" means three failures are tolerated.*
- Failures are counted per **device token + IP**, so one person failing on purpose only locks themselves out.
- Also keep a coarser counter per **IP alone** (higher limit, for example 12 per hour **(suggestion)**), so deleting cookies does not give unlimited tries.
- Lock durations escalate: **15 minutes, then 1 hour, then 24 hours**, for repeat lockouts of the same subject. Reset the escalation after a clean period **(suggestion: 7 days)**.
- The lock is **silent**: the boxes still accept input and always fail, with no "locked" message.
- **Trusted bypass:** a trusted IP, a trusted device or a passed face check skips the *counter*. It still needs the correct codes.
- **Site-wide lock is never triggered by failures.** Only the owner's panic switch locks the whole site. If failures spike across a site, Nche adds the proof-of-work captcha in front of the page and alerts the owner.

**Guess odds (estimate, for 6-digit codes and a window of 120 s).** Round 1 accepts about 6 codes per box, so for 2 boxes the chance of guessing both is about (6/1,000,000)² ≈ 3.6×10⁻¹¹. Round 2 accepts about 3 codes per box, so (3/1,000,000)² ≈ 9×10⁻¹². One full attempt is roughly 3×10⁻²² and three attempts before lock is still around 10⁻²¹. With W = 300 s it is still around 10⁻²⁰ to 10⁻²¹. These assume honest random guessing. The main real-world risks are phishing, a stolen phone and weak recovery. They are not the maths.

**Recovery codes (offline).** A set of one-time, long recovery strings per key, shown once and stored hashed. A recovery code typed into box *i* satisfies that box in both rounds of one attempt, and is burned when that attempt succeeds. Owners can also **re-enrol a lost authenticator** from the dashboard after logging in with their own account 2FA. *Open decision: confirm this recovery behaviour.*

## 8.6 Duress and owner controls

- **Duress code.** A static string set by the owner (stored as an Argon2id hash). Typing it into any box in the lock **appears to succeed**, but the grant is marked `mode=duress`. The visitor sees the decoy, and Nche sends a silent alert. It never shows a different screen that hints at duress. *Open decision: static code versus a second TOTP per person (more work, more secure against shoulder-surfing).*
- **Panic switch.** One button (and one signed API call) that puts the whole site into decoy or block mode and revokes all grants. Only the owner can turn it on or off.
- **Alerts** by email and WhatsApp on lockouts, new devices, duress use, panic use and blocked attacks above a threshold. Alerts are rate-limited and batched so they do not flood the owner. For WhatsApp, use the WhatsApp Business Cloud API or a Nigerian messaging provider **(choose later, and check their pricing)**. Start with email.
- **Audit log** of every decision (Section 5.5) and every dashboard action, with export to CSV.

## 8.7 Platform behaviours

**Fail mode (per site, and overridable per rule group).**

- `open` (default): if Nche cannot be reached, the SDK allows the request, so the client's site stays up.
- `closed`: for gated areas. If the lock, face or allow-only rules cannot be checked, show the decoy. **Default for lock and face paths is `closed`**, because opening them on failure defeats the purpose.
- A grant cookie that the SDK can verify locally keeps already-unlocked users working during a Nche outage.

**Dashboard (Laravel):**

- Sign-up with email verification, owner 2FA, team members.
- Sites: add a site, pick the mode, copy install snippets for Laravel, Express, Next.js and the plain snippet.
- **API keys:** create, rotate, revoke. Secret shown once.
- **Rule toggles** with templates ("Block AI crawlers", "Protect /admin", "Protect login") plus a custom rule editor.
- **Look and feel:** theme tokens, CSS-variable mapping, class names, shell template, copy and languages, with a preview (Section 4).
- **Live logs** with filters (decision, rule, country, path), 5-second refresh at first (polling, simple), upgrade to server-sent events later.
- Usage vs plan limits, billing history, panic switch, alert settings, face subjects and consent records, lock keys and recovery codes.

# 9. Phased roadmap

Time estimates are for one person working part-time with an AI coding agent **(estimate)**. Treat them as planning numbers, not promises.

## Phase 0: Setup on nche.collab.name.ng (about 3 to 5 days)

**Deliverables**

- Monorepo created (Section 2.4), CI running lint and tests on every push.
- Coolify project `nche` with: Postgres database `nche` and role (on the existing Postgres 18), a new Redis container with a memory cap, Fastify `api` service, Laravel `dashboard` service, a queue worker and the scheduler.
- DNS in Cloudflare: `nche.collab.name.ng` (dashboard) and `nche-api.collab.name.ng` (API), proxied. Both are one level under `collab.name.ng` so the existing wildcard certificate covers them. A name like `api.nche.collab.name.ng` has two levels and is usually **not** covered by Cloudflare's free universal certificate, so avoid it. **(verify in your Cloudflare dashboard)**.
- Cloudflare settings: a WAF skip rule for the API host so Cloudflare's bot protections do not challenge your own SDK calls. Real client IP handling set up in Traefik (trust Cloudflare's ranges only).
- All hostnames, prefixes and keys read from env (Section 17). **No hard-coded domain anywhere.**
- Secrets in Coolify env only. A master encryption key generated and stored in two places (Coolify, plus your password manager).
- `packages/ui` skeleton, token names, `UI_PREFIX` rule, "no brand strings" test (Section 4).
- Health checks (`/health`, `/ready`) wired to Coolify. Backups of the `nche` database to storage off the VPS.

**Done checklist**

- [ ] `https://nche.collab.name.ng` shows the Laravel login, `https://nche-api.collab.name.ng/health` returns OK.
- [ ] Changing `APP_URL` and `NCHE_API_BASE_URL` in env moves every generated link (tested once).
- [ ] CI is green, and a deploy from `main` works in Coolify.
- [ ] A backup was restored successfully on a test database.
- [ ] `free -h` and `docker stats` recorded as a **baseline** before Nche goes live.

## Phase 1: MVP, the smallest sellable set (about 4 to 6 weeks)

**Scope:** middleware mode only, the rules that most clients will pay for first.

**Deliverables**

1. **Decision API:** `/v1/ruleset`, `/v1/decide`, `/v1/events`, `/v1/login/report`, HMAC auth, in-memory config cache, Redis counters.
2. **Rules:** IP and CIDR block lists, country block lists, **allow-only** for IPs and countries (per path and sitewide), **per-client and per-page rate limits**, **login brute-force protection**, **AI-crawler and headless-browser blocking** (user agent plus published ranges).
3. **Responses:** block (403) and throttle (429) pages that **take the site's own look** (Section 4): rendered by the SDK inside the client's layout, with editable copy, same-origin only.
4. **SDKs:** Node/Express, Laravel (middleware and Blade helper) and Next.js (middleware plus server component), each with ruleset cache, decision cache, circuit breaker and fail-open.
5. **Dashboard:** sign-up and email verification, owner 2FA, sites, API keys, rule templates and editor, live log (polling), usage vs limits, panic switch (simple version: site-wide block or decoy).
6. **Billing:** Free, Starter and Pro on Paystack **and** Monnify, with `PAYMENT_PROVIDER` switch, both webhooks live, prepaid periods, reminders (Section 7).
7. **Docs site** (can be a few pages in the dashboard): quick start for each SDK, a copy-paste snippet, a troubleshooting page.
8. **Terms of service, privacy policy, acceptable-use policy** published (Section 14).

**Not in Phase 1:** captcha, decoy, multi-key lock, face gate, proxy mode, WhatsApp alerts.

**Done checklist**

- [ ] A real client site (use 1venue or the Red Star as the first test client) is protected end to end through each SDK.
- [ ] Bot test suite passes: GPTBot user agent blocked, spoofed Googlebot flagged, normal browsers allowed.
- [ ] Load test: the decision API holds target throughput with p95 under 15 ms server time on your VPS, while 1venue and the Red Star stay healthy. Record results.
- [ ] With the Nche API stopped, the client site stays up (fail-open) and recovers automatically.
- [ ] Every visitor-facing screen passes the look-and-feel check (plain, Bootstrap and Tailwind sites; no request to an Nche hostname in the network tab).
- [ ] Billing checklist (Section 7.6) is complete.
- [ ] No PII in logs (Section 10.5), verified by a test that greps the logs.
- [ ] You can onboard a new client in under 15 minutes using only the docs.

## Phase 2: The differentiators (about 6 to 8 weeks)

**Deliverables**

- **Full white-label UI kit** (Section 4): theme tokens, CSS-variable mapping, "use my classes", per-site copy and languages, free-tier badge, CSP nonce support, same-origin handler on all SDKs.
- **Captcha:** invisible proof-of-work and puzzle fallback, honeypots, risk scoring, snippet for plain sites.
- **Same-URL decoy:** decoy editor, `origin_path` decoys, noindex headers, dashboard warning about search engines.
- **Time windows, one-time access links, device binding** (passkeys last).
- **Multi-key lock** exactly as in Section 8.5, with the dashboard enrolment (QR codes, recovery codes, re-enrolment).
- **Duress code**, panic switch with grant revocation, **email alerts** first, then WhatsApp.
- **Audit log** export.

**Done checklist**

- [ ] Lock: automated tests for replay, strict-newer round 2, per-device counting, 4th-failure lock, 15 min / 1 h / 24 h escalation, trusted bypass, recovery code, duress, and constant response time (measured spread under a few milliseconds).
- [ ] A manual test: two people with two phones unlock a page together, and a wrong code gives no visible difference in any round.
- [ ] The lock page and decoy look like an ordinary page of the host site (test on 3 different templates).
- [ ] Captcha solves in under about 1 second on a mid-range Android phone **(estimate)**, and a scripted headless browser gets challenged.
- [ ] Decoy returns 200, same URL, no redirect, with noindex and no-store headers, and is never cached by a CDN in front.
- [ ] Alerts arrive, are rate-limited, and never contain secrets.

## Phase 3: Proxy mode and the face gate (about 8 to 10 weeks)

**Deliverables**

- **Proxy edge** (Section 12): hostname onboarding with DNS TXT verification, Caddy on-demand TLS with an `ask` endpoint, the Fastify edge with in-process decisions, WebSocket passthrough, safe header handling, SSRF protection.
- **Shell handling for the client's look:** template with slot, shell URL, auto-capture (Section 4.5).
- **Face gate with deepface.dev:** consent flow and records, enrolment, live-capture challenge, anti-spoofing flag, local embedding comparison, deletion, `FaceProvider` interface, strict attempt limits, same-origin camera UI where the prompt shows the client's domain.
- **Elite tier** billing and limits.

**Done checklist**

- [ ] A test domain with a CNAME to the edge gets a valid certificate automatically, and an unverified domain does **not**.
- [ ] Unapproved visitors never receive any byte of the real origin (inspect with `curl` and a packet capture).
- [ ] Proxy-mode pages in the client's shell pass the look-and-feel check.
- [ ] Face gate: enrolled person passes, a stranger and a printed photo and a phone-screen photo fail, a deletion request really removes all templates (verified in the database and backups policy).
- [ ] deepface.dev spend alert and a monthly cap are set; attempt limits stop a quota-burning attack in a test.
- [ ] Browser camera prompt shows the client's own domain.

## Phase 4: Self-hosted face, new domain, scale (ongoing)

**Deliverables**

- **Self-hosted DeepFace** (Facenet512 + anti-spoofing, Docker, about 2 GB cap) on its own container, or on a second server, behind the `FaceProvider` interface. Run both providers side by side for a while and compare results before switching.
- **Re-enrolment** flow if models differ (Section 8.4).
- **Move to `nche.dev`** (Section 16).
- **Second server** for the edge and face service when triggers hit (Section 11).
- Extras if clients ask: management API, JA3/JA4 fingerprinting, auto-capture polish, a preview inside the dashboard against the client's real page, a brand-string leak test in CI.

**Done checklist**

- [ ] Self-hosted face accuracy is compared against deepface.dev on a consented test set, and the threshold is calibrated.
- [ ] Cutover and rollback tested. The old provider remains available for at least one billing cycle.
- [ ] Domain migration checklist (Section 16) fully ticked and old hostnames still answer.
- [ ] Capacity numbers re-measured after the move.

# 10. Security of Nche itself

Nche sits in the path of other people's sites and holds secrets for them, so it is a high-value target.

## 10.1 Key and secret storage

- **Secrets only in env or Coolify secrets**, never in Git, images or logs. Commit `.env.example` only.
- **Encryption at rest:** AES-256-GCM for TOTP secrets, API secret keys, face embeddings and webhook secrets. Use a master key from env and derive a separate key per purpose with HKDF. Store a **key ID** with each ciphertext so keys can be rotated.
- **Passwords:** Argon2id. **Recovery codes, duress codes, access-link tokens, device tokens:** store only hashes.
- API secret keys are shown once. TOTP QR codes are shown once. Neither can be read back.
- Back up the master key separately from the database backups. Losing it makes all encrypted data unreadable. A stolen backup without the key is useless.
- Database backups are encrypted before leaving the VPS.

## 10.2 Protecting the Nche API

- **Rate limit everything.** Pre-auth limit per IP (cheap and early), post-auth per key, and stricter limits on captcha, lock, face and login-report routes.
- Request size limits (small JSON bodies; larger limits only on face routes) and strict timeouts.
- Schema validation on every request (JSON Schema or Zod). Unknown fields rejected.
- HMAC with a 300-second timestamp window, constant-time comparison, and key revocation over Redis pub/sub.
- Security headers on the dashboard, a CSP, secure cookies, CSRF protection (Laravel default) and email verification before a site can be created.
- Mandatory 2FA for dashboard owners. Rate limit and lock dashboard logins.

## 10.3 Abuse prevention

- **Free-tier abuse:** email verification, one free account per verified email, tight limits, and **proxy mode only on paid plans** with DNS ownership proof. A free anonymous reverse proxy is a gift to phishers.
- **Acceptable-use policy** bans phishing, malware, illegal content, harassment, and using decoys to deceive people into harm. Provide an abuse contact and the right to suspend.
- Block known-bad destinations in proxy mode (private IP ranges, cloud metadata addresses, your own hosts) to prevent SSRF and proxy loops.
- Cap what one account can enrol: sites, hostnames, face subjects.

## 10.4 Supply chain and operations

- Lockfiles, Dependabot or Renovate, 2FA on GitHub, npm and Packagist accounts, and signed or provenance-published SDK releases.
- Run services as non-root, read-only file systems where possible, only needed ports open, UFW on the VPS, SSH keys only, `fail2ban` or equivalent.
- Keep Coolify and the OS updated. Subscribe to security notices for Fastify, Laravel, Caddy, Redis and Postgres.

## 10.5 Logging without leaking PII

- **Never log:** request bodies, TOTP or duress inputs, selfies, embeddings, API secrets, cookies, or query strings (store the path only).
- **IP addresses are personal data.** Store a truncated IP (`/24` for IPv4, `/48` for IPv6) and a per-site **HMAC** of the full IP for counting. The full IP is kept for **7 days** at most in blocked and lockout events, then set to null by a nightly job **(suggestion)**.
- Login identifiers arrive as client-side hashes only.
- Application logs use request IDs and rule IDs, not user data. Add a CI test that fails if known secret patterns or raw IPs appear in log output.
- Retention by plan (Section 13). A nightly job drops old partitions.

# 11. VPS resources and when to add a second server

## 11.1 What shares the box

The VPS (hostname `vmi3541295`) already runs Coolify, Traefik, Postgres 18 with pgvector, 1venue and the Red Star. Nche adds:

| Nche component | Extra RAM **(estimate)** | Notes |
|---|---|---|
| Fastify API | 150 to 300 MB | Grows with the number of sites cached in memory. |
| Laravel dashboard (PHP-FPM) + queue worker + scheduler | 300 to 500 MB | Keep PHP-FPM workers to 2 or 3 at first. |
| Redis | 128 to 256 MB | Set `maxmemory` and an eviction policy. |
| Postgres share for the `nche` database | 100 to 300 MB | Depends on cache and connections. Use a pooler if connections grow. |
| **Phase 1 to 2 total** | **about 0.7 to 1.4 GB** | |
| Caddy + Fastify edge (Phase 3) | 100 to 300 MB | Better on a second server (below). |
| Self-hosted DeepFace (Phase 4) | about 2 GB cap, 1 to 2 CPU cores busy during checks | Facenet512 + anti-spoofing. Do not run this on the shared box once other apps are busy. |

**Before Phase 0 ends**, run `free -h`, `nproc`, `df -h` and `docker stats`, and write the numbers into `docs/capacity.md`. I do not know your VPS size, so these estimates must be checked against it.

## 11.2 Rules for living on a shared box

- Put **memory limits** on every Nche container in Coolify so a bug cannot starve 1venue.
- Give Nche's Postgres role a connection limit and statement timeout.
- Keep Redis `maxmemory` small and do not use Redis for anything that must survive.
- Run heavy jobs (partition drops, rollups, range-list downloads) at night.
- Set an alert on free memory and swap use.

## 11.3 Triggers for a second server

Buy a second server when **any** of these is true for a week:

- Free RAM stays below about 1.5 GB, or swap is in use regularly.
- CPU is above about 60% on average, or the decision API p95 server time is above 50 ms.
- 1venue or the Red Star slows down at the same time as Nche traffic spikes.
- **You start proxy mode.** The Coolify proxy (Traefik) already owns ports 80 and 443, which Caddy's on-demand TLS also needs. A small separate server for the edge avoids this conflict and keeps client traffic away from your other products.
- You self-host DeepFace.
- You have paying clients whose downtime would cost them money. At that point also add a simple health-checked failover plan.

**Suggested split (suggestion):** server 1 keeps the dashboard, billing, Postgres and Redis. Server 2 runs the edge and decision API (reading config from Postgres and Redis over a private or encrypted link). A third, GPU-free small machine or the same server 2 runs DeepFace.

# 12. Proxy mode: hostnames, TLS and Cloudflare

## 12.1 How a client connects

1. The client adds their site in the dashboard and enters their domain (for example `www.client-site.com`) and their origin URL.
2. Nche shows two DNS records: a **TXT record** to prove ownership, and a **CNAME** from their hostname to the edge target (launch value: `nche-edge.collab.name.ng`, later `edge.nche.dev`).
3. Nche checks the TXT record. Only then does the `ask` endpoint (below) approve a certificate.
4. The first HTTPS visit triggers certificate issuance, which takes a few seconds once. After that it is cached.
5. **Bare domains** (`client-site.com` without `www`) cannot use a CNAME at most DNS providers. Options: use `www` and redirect the bare domain, use a DNS provider that supports CNAME flattening or ALIAS, or give the client the edge IP for an A record. An IP-based record breaks if you ever change the edge IP, so prefer the CNAME routes.

## 12.2 TLS for client domains: three options

| Option | How it works | Good | Watch out |
|---|---|---|---|
| **A. Caddy on-demand TLS (recommended first)** | Caddy gets a certificate for a hostname during the first TLS handshake. You must set an **`ask` endpoint**: Caddy asks your backend whether it may get a certificate for that hostname, and the backend answers yes only for verified, active hostnames (from `site_hostnames`). Caddy's docs say on-demand TLS must be both enabled and restricted to prevent abuse. | Cheap, simple, automatic renewals, fully yours. | Needs ports 80 and 443, so use a second server (Section 11.3). First handshake for a new host is slow by a few seconds. Check the certificate authority's rate limits. Persist Caddy's data directory. |
| **B. Traefik behind Coolify** | Add routers per hostname with ACME HTTP challenge, written by a script from `site_hostnames`. | Reuses your existing Coolify proxy. | Hostnames must be registered before traffic; no on-demand mode. Config churn on a proxy shared with your other apps is risky. |
| **C. Cloudflare for SaaS (custom hostnames)** | Cloudflare handles certificates and DDoS for the client's hostname, which points at your edge as the origin. | Strong DDoS and certificate handling, no certificate work for you. | Cost and plan requirements for custom hostnames: **I did not verify pricing, check Cloudflare's current terms before choosing.** Client IP arrives as `CF-Connecting-IP`; trust it only from Cloudflare's published ranges. |

**Recommendation:** start with **A** on a small second server. Revisit **C** if you get many clients, or DDoS becomes a real problem.

Caddyfile idea for option A (shape only, test it):

```text
{
  on_demand_tls {
    ask https://nche-api.collab.name.ng/internal/tls-ask
  }
}

https:// {
  tls {
    on_demand
  }
  reverse_proxy 127.0.0.1:3100 {
    header_up X-Real-IP {remote_host}
  }
}
```

The `ask` route is internal (protected by a shared secret or private network). It receives `?domain=...` and returns 200 only for verified, active, paid hostnames.

## 12.3 How this interacts with Cloudflare on collab.name.ng

- Your own hosts `nche.collab.name.ng` and `nche-api.collab.name.ng` stay **proxied** (orange cloud) through Cloudflare. Real visitor IP comes in `CF-Connecting-IP`. Configure Traefik and Fastify to trust that header **only** when the connecting address is in Cloudflare's published ranges. Otherwise anyone can spoof their IP and bypass IP rules.
- The **edge CNAME target must be DNS-only (grey cloud)**, pointing straight at the edge server's IP. If the target were proxied, a client's CNAME to it would reach Cloudflare for a hostname Cloudflare does not know in your account. In that case Cloudflare typically returns an error (commonly shown as error 1014, "CNAME cross-user banned") **(verify)**, and Caddy could not complete certificate checks either.
- **Cloudflare's WAF and Bot Fight Mode** can challenge your own SDK servers calling the API. Add a skip rule for the API host (Phase 0).
- **Clients already behind their own Cloudflare:** they cannot use the grey-cloud CNAME on a proxied record. They can instead set Nche's edge as the **origin** of their Cloudflare-proxied site. The edge then sees Cloudflare's addresses and must trust `CF-Connecting-IP` from Cloudflare's ranges only. In that setup the client's origin sits behind Nche, which sits behind their Cloudflare. Document it as an advanced option.
- Do **not** set HSTS with `includeSubDomains` or preload on `collab.name.ng`, because that domain hosts your other products.

## 12.4 Abuse and DDoS posture of the edge

- The edge is exposed directly to the internet. It adds **application-layer** protection only. A large volumetric attack would hit your server. Be clear about this in the terms and on the pricing page. Option C moves that risk to Cloudflare.
- Per-IP and per-host connection and request limits, small header and body limits, short timeouts for slow clients.
- Never log request bodies. Pass through only the headers needed.

## 12.5 Safe proxying checklist

- Overwrite `X-Forwarded-For`, `X-Forwarded-Proto` and `Host` rules deliberately. Strip hop-by-hop headers.
- Origin URL validation: resolve DNS, **block private, loopback, link-local and metadata IPs**, pin the resolved IP for the request, and block your own hostnames (loop protection, with a loop-detection header).
- Support WebSockets and streaming; set sane origin timeouts.
- Do not cache origin responses in the edge unless the client explicitly enables it.
- Never forward the real client's cookies to Nche's own hosts.
- Verify the TXT record again on a schedule. If a client removes it or stops paying, the `ask` endpoint returns no and the certificate is not renewed.

# 13. Pricing tiers in NGN (all suggestions)

> **Everything in this section is a suggestion.** Prices and limits are starting points to test with real clients. They are not based on market research. Check them against your costs (VPS, deepface.dev calls, WhatsApp messages, payment fees) and adjust.

"Decisions" means requests that Nche evaluates, counted from SDK rollups. Static files are excluded by the SDK.

| | **Free** | **Starter** | **Pro** | **Elite** |
|---|---|---|---|---|
| Suggested price per month | ₦0 | ₦7,500 | ₦25,000 | from ₦75,000 |
| Sites | 1 | 3 | 10 | 5 (high-end, gated) |
| Decisions per month | 10,000 | 250,000 | 2,000,000 | 5,000,000 |
| Mode | Middleware | Middleware | Middleware and **proxy** | Middleware and proxy |
| IP and country block lists | Yes | Yes | Yes | Yes |
| Allow-only rules | Basic (1 list) | Yes | Yes | Yes |
| Rate limits and login protection | Basic | Yes | Yes | Yes |
| AI-bot blocking | Basic list | Full list and published ranges | Full | Full |
| Captcha and honeypots | Captcha (shows "Protected by" badge) | Yes, no badge | Yes | Yes |
| Same-URL decoy | No | No | Yes | Yes |
| Time windows, access links, device binding | No | Time windows | All | All |
| Multi-key lock | No | No | 2 boxes | 2 or 3 boxes |
| Duress code and panic switch | No | Panic switch | Yes | Yes |
| Face gate | No | No | No | Yes: 25 enrolled people, 500 checks per month included |
| Alerts | Email | Email | Email and WhatsApp | Email, WhatsApp and priority |
| Log retention | 7 days | 30 days | 90 days | 12 months |
| White-label (no badge) | No | Yes | Yes | Yes |
| Support | Docs | Email | Email, chat | Direct support |

**Pricing notes**

- **Face checks cost real money.** deepface.dev standard image calls start at about $2 per 1,000, so about $0.002 per check. At an *assumed* rate of ₦1,500 per dollar **(assumption, use today's real rate)**, that is about ₦3 per check. Overage price for extra checks: about ₦25 each **(suggestion)**, which leaves a healthy margin and discourages abuse. Enrolment calls and failed attempts also cost, so limit them (Section 8.4).
- **Paystack and Monnify fees** are taken from payments. Check their current fee tables and add them to your margin calculation. I have not included their rates.
- **Annual discount:** pay for 12 months, get 2 months free **(suggestion)**.
- **Overage:** do not hard-cut a client's protection at the limit. Keep protecting, email the owner at 80% and 100%, and offer an upgrade. Cap at a hard ceiling to protect your server.
- **Local-first first customers:** offer a discounted founding-client price to your first few clients in exchange for feedback and a testimonial.
- Prices are in NGN. Consider USD pricing later for foreign clients.

# 14. Legal and policy notes

> I am not a lawyer. Have a Nigerian data-protection lawyer review the terms, privacy policy, consent text and data-processing agreement **before** you take paying clients, and especially before the face gate goes live.

## 14.1 Biometric data and the Nigeria Data Protection Act (NDPA)

- The **Nigeria Data Protection Act 2023** treats biometric data used to identify a person as **sensitive personal data**. Processing it needs a clear lawful basis. For Nche's face gate that means **explicit, informed, freely given consent** from each enrolled person, recorded and withdrawable.
- **Roles:** the client site owner is normally the **data controller** (they decide to use face checks on their people). Nche is the **processor**. Nche is the controller only for its own account and billing data. Sign a short **data-processing agreement (DPA)** with each client that covers this, including that the selfie passes through the client's server, then Nche, then deepface.dev (Section 4.6).
- **Consent screen** (in the site's own look): who is collecting, what is collected (face images and a numeric template), why, how long it is kept, who processes it (including deepface.dev as a sub-processor), how to withdraw and delete, and who to contact. Store a consent record: person, timestamp, consent version and text shown.
- **Rights:** access, correction, withdrawal and **deletion**. Build a delete function that removes all templates and any kept images, and test it. State your backup retention honestly.
- **Data minimisation:** keep embeddings, not photos (unless the person agrees to photo retention for re-enrolment, Section 8.4). Small enrolled lists, never mass use or public sign-up for the face gate.
- **Security and breaches:** encrypt, restrict access, log access. The NDPA has a breach-notification duty to the regulator (the Nigeria Data Protection Commission, NDPC) within a short deadline, commonly stated as 72 hours. Have a written incident plan.
- **Registration, impact assessments and cross-border transfer:** depending on scale, controllers and processors of "major importance" must register with the NDPC. High-risk processing like biometrics typically needs a data protection impact assessment. Sending images to deepface.dev may be a cross-border transfer. Check where deepface.dev processes data on their **subprocessors** and **legal** pages (`deepface.dev/subprocessors`, `deepface.dev/legal`) and get advice. Moving to self-hosting in Phase 4 can simplify this.
- IP addresses and device identifiers are personal data too. See the logging rules in Section 10.5.

## 14.2 Cloaking and search engines

- The decoy shows different content to different visitors at the same URL. Search engines can treat this as **cloaking** when it is used to manipulate rankings or mislead their crawlers.
- Rules for Nche: protected pages are always `noindex`. The decoy must not be used to show search engines something for ranking purposes. The dashboard warns clients when they turn on the decoy, and the terms say so.
- Decoys must be harmless. Do not allow decoys that imitate other brands, banks or login pages.

## 14.3 Terms of service, privacy policy, acceptable use

Publish before launch (Phase 1):

- **Terms of service:** what Nche is, no guarantee of blocking every bot or attack, limits of liability, fair use, suspension, billing and refund rules, prepaid periods and grace, fail-open and fail-closed explained, client responsibility for lawful use and for consent from their own users.
- **Privacy policy:** what Nche collects (account data, truncated and hashed IPs, logs, face templates for the face gate), retention, sub-processors (deepface.dev, Paystack, Monnify, Cloudflare, your hosting, email and WhatsApp providers), user rights and contact.
- **Acceptable-use policy:** no phishing, malware, illegal content, harassment, impersonation; no using the proxy to hide illegal sites; no mass surveillance; face gate only with consent; abuse reporting address.
- **DPA** (for clients using the face gate or personal data) and a **sub-processor list**.
- **Business registration:** payment providers usually need a registered business or business verification. Check Paystack's and Monnify's current requirements for your account type.

# 15. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Nche outage takes down client sites | Severe, reputation | Fail-open default, SDK circuit breaker, local ruleset evaluation, grant cookies verified locally, health checks, status page. |
| Shared VPS gets overloaded and hurts 1venue or the Red Star | High | Container memory limits, baseline and load tests, alerts, second-server triggers (Section 11). |
| Client's own site breaks because of a bad rule | High | Rule preview ("this would have blocked N requests"), dry-run mode (log only) for new rules, one-click panic off, audit log. |
| False positives block real customers | High | Dry-run mode, allow-lists, verified good bots, clear logs, easy rollback. |
| Attackers lock out real owners or burn the face API quota | High | Per device+IP counters, silent lockout never site-wide, trusted bypass, captcha before face calls, hard attempt limits, spend caps and alerts. |
| Face spoofing (photo or video) | High for Elite | Live-capture challenge plus anti-spoofing, test against printed and screen attacks, be honest in marketing. |
| Face data breach | Severe, legal | Encrypted embeddings, no raw photos by default, deletion, minimal access, incident plan, small enrolled lists. |
| Model change forces re-enrolment | Medium | Store model with every template, pick a common model before launch, keep optional consented photos, test the cutover (Section 8.4). |
| Proxy mode used for phishing or illegal sites | High | Paid plans only, DNS ownership proof, acceptable-use policy, abuse contact, suspension, SSRF and loop rules. |
| Volumetric DDoS against the edge | High | Be clear about scope, rate limits, consider Cloudflare for SaaS later (Section 12.2). |
| Visitors or technical people notice Nche | Medium (brand promise) | Same-origin rendering, neutral names, no brand strings, a leak test in CI, and honest wording that white-label is best effort (Section 4.6). |
| Cloudflare or provider error confuses proxy-mode setup | Medium | Grey-cloud edge target, clear setup docs and a DNS checker in the dashboard. |
| Payment webhook spoofing or double credit | High | Signature checks, idempotency, server-to-server verification, amount checks. |
| Paystack or Monnify doc or signature changes | Medium | Contract tests with recorded vectors, both adapters isolated, dashboard check for unprocessed events. |
| Solo-founder overload | High | Strict phase scope, ship the MVP, use AI agents with the brief in Section 20, say no to custom requests until Phase 2. |
| Search-engine or cloaking complaints | Medium | noindex always, terms, warnings, no decoys for impersonation. |
| Monetisation too slow | Medium | Free tier for adoption, founding-client pricing, start with your own products as first clients. |

# 16. Domain migration: from nche.collab.name.ng to nche.dev

`nche.dev` looked unregistered in December 2026. `nche.io`, `getnche.com`, `usenche.com` and `nchehq.com` also looked free. This only means nobody had registered them when checked. **Confirm on Namecheap or Cloudflare and register `nche.dev` early** (Phase 0 or 1), even if you do not move yet. Consider registering one `.com` as well. `nche.com` and `nche.app` are taken. `nche.ng` was not checked.

## 16.1 Design rules from day one

1. **No hard-coded hostname** anywhere. Every URL comes from env (Section 17).
2. **API keys do not contain or depend on a hostname.** A key stays valid on any Nche host.
3. **SDKs read a configurable base URL:** `NCHE_API_BASE_URL`, with a default baked into each release. Old SDK versions keep using the old host, so the old host must keep working.
4. **Visitors never see the Nche host** (Section 4), so the move does not touch the client's visitors.
5. **The CNAME target is a stable contract.** The edge target name is what clients put in DNS. If you can, keep the old target alive for the long term. Clients should not need to change DNS for your convenience.
6. Hosts are separate by role: dashboard, API, edge. This lets you move or split them independently.

| Role | Launch | After the move |
|---|---|---|
| Dashboard | `nche.collab.name.ng` | `nche.dev` (or `app.nche.dev`) |
| API | `nche-api.collab.name.ng` | `api.nche.dev` |
| Proxy edge CNAME target | `nche-edge.collab.name.ng` (DNS only) | `edge.nche.dev` (DNS only) |
| Marketing and docs | page on the dashboard | `nche.dev` and `docs.nche.dev` |

## 16.2 Migration steps

1. **Register** `nche.dev`, add it to Cloudflare, set up email DNS (SPF, DKIM, DMARC) for your sending domain and test deliverability.
2. **Add the new hosts in Coolify** to the *same* services, so old and new hosts both work. No data move needed.
3. **Switch config via env:** `APP_URL`, `NCHE_DASHBOARD_URL`, `NCHE_API_BASE_URL`, `NCHE_EDGE_CNAME_TARGET`, cookie domain, CORS allowed origins, trusted hosts, mail "from" address. Redeploy.
4. **Dashboard:** serve the new host as primary. Redirect old dashboard `GET` pages with a **301** to the new host. Users log in again (cookies are host-scoped). Tell them by email first.
5. **API:** keep the **old API host answering for at least 12 months** **(suggestion)**. Do not use 301 for API `POST` calls. Many clients convert a redirected POST to a GET, which breaks signed requests. Serve the same API on both hosts instead.
6. **SDKs:** publish a new release whose default base URL is `https://api.nche.dev`. Document the env override. In the dashboard, show clients which SDK version they run and nudge them to upgrade.
7. **Proxy-mode clients:** `edge.nche.dev` becomes the recommended CNAME target. Old CNAMEs to `nche-edge.collab.name.ng` keep working because both names resolve to the same edge. Email clients with the new target but do **not** force a change.
8. **Billing webhooks:** add the new webhook URLs in the Paystack and Monnify dashboards. Keep the old routes live for at least a few days. Paystack retries unacknowledged events for up to 72 hours, and Monnify retries every 5 minutes up to 12 times, so late events could still arrive at the old URL.
9. **Captcha and UI assets:** they are served from the client's own domain, so nothing changes for visitors. If a client's CSP names Nche hosts (only the snippet-with-CNAME case), tell them to add the new host and keep the old one.
10. **Cloudflare:** copy rules (the WAF skip rule for the API host, caching rules, security headers) to the new zone.
11. **Update third parties:** Paystack and Monnify business profile URLs, privacy policy and terms URLs, Google or other login providers if any, status page, docs links, email footers.
12. **Monitor:** watch 4xx and 5xx rates on both hosts for two weeks. Keep the old hosts serving.
13. **Retire old names last,** only after logs show almost no traffic. Even then, keep a redirect or a clear error with instructions.

## 16.3 Rollback

- Because both hosts serve the same services, rollback is just flipping the env values back and redeploying.
- Keep old DNS records and Coolify host entries until the retire step.
- **Avoid HSTS preload on either domain** until the migration is long finished.

## 16.4 Migration done checklist

- [ ] `nche.dev` registered and added to Cloudflare. Email auth (SPF, DKIM, DMARC) passes.
- [ ] Old and new hosts answer for dashboard, API and edge target.
- [ ] Dashboard 301s work. API on old host still accepts signed POSTs.
- [ ] New SDK releases published. Old SDKs verified working against the old host.
- [ ] Billing webhooks updated and tested on both providers.
- [ ] Clients informed. A proxy-mode client with an old CNAME still works.
- [ ] Two weeks of clean monitoring before any old name is retired.

# 17. Environment configuration reference

Everything domain-related and provider-related is env. This is the list to put in `.env.example` (no real values).

```text
# Hosts and URLs
APP_URL=https://nche.collab.name.ng
NCHE_DASHBOARD_URL=https://nche.collab.name.ng
NCHE_API_BASE_URL=https://nche-api.collab.name.ng
NCHE_EDGE_CNAME_TARGET=nche-edge.collab.name.ng
NCHE_COOKIE_DOMAIN=nche.collab.name.ng
NCHE_ALLOWED_ORIGINS=https://nche.collab.name.ng
UI_PREFIX=_s                       # default same-origin path prefix, overridable per site

# Data
DATABASE_URL=postgres://nche_app:...@postgres:5432/nche
REDIS_URL=redis://redis:6379/0

# Security
NCHE_MASTER_KEY=...                # 32 bytes, base64. Back up separately.
NCHE_KEY_ID=k1                     # for key rotation
TRUSTED_PROXY_RANGES=cloudflare    # trust CF-Connecting-IP only from these ranges

# Billing
PAYMENT_PROVIDER=paystack          # paystack | monnify
PAYSTACK_SECRET_KEY=...
PAYSTACK_WEBHOOK_SECRET=...
MONNIFY_API_KEY=...
MONNIFY_SECRET_KEY=...
MONNIFY_CONTRACT_CODE=...
MONNIFY_BASE_URL=...

# Face
FACE_PROVIDER=deepface_dev         # deepface_dev | self_hosted
DEEPFACE_API_KEY=...               # server side only
DEEPFACE_BASE_URL=https://api.deepface.dev
FACE_SELF_HOSTED_URL=http://deepface:5000

# Alerts and mail
MAIL_FROM_ADDRESS=...
WHATSAPP_PROVIDER=...              # chosen later
```

# 18. Operations notes

- **Deploys:** Coolify builds from Git on push to `main`. Run database migrations as a separate step. Keep the old container until the new one passes `/ready`.
- **Monitoring:** uptime check on both hosts (an external service on its free tier), alerts on error rate, p95 latency, queue backlog, Redis memory, Postgres size and free RAM. Send alerts to your own WhatsApp or email.
- **Backups:** nightly encrypted `pg_dump` of the `nche` database to storage off the VPS, keep 14 daily and 8 weekly **(suggestion)**, and a restore test every month.
- **Testing:** unit tests for rules and the lock maths, contract tests against `packages/contracts`, webhook signature vectors, a load test script (k6 or autocannon), and an end-to-end test that uses a real browser against a sample client site to check the look-and-feel rule.
- **Status page and changelog:** a plain page that shows incident history. Clients protecting their sites will ask.

# 19. Open decisions for you

1. **VPS facts:** size (RAM, CPU, disk) and region of `vmi3541295`. This drives capacity and latency numbers.
2. **Dashboard framework:** my recommendation is Laravel 12 + Inertia/Vue. Next.js is the alternative if you want one language.
3. **Lock rule:** does "the 4th attempt locks" mean three failed attempts are allowed and the 4th failure locks (my reading)?
4. **Recovery codes and duress:** confirm the recovery behaviour in 8.5 and whether the duress code is a static string or a second TOTP.
5. **Face model and re-enrolment:** choose Facenet512 on both deepface.dev and self-hosted if allowed, and decide whether to keep consented photos for re-enrolment.
6. **Proxy edge:** Caddy on a small second server (my recommendation) or Cloudflare for SaaS. Check Cloudflare's pricing first.
7. **Free-tier badge:** keep the small "Protected by Nche" badge on Free only, or no badge anywhere?
8. **Pricing:** confirm tiers, limits and the founding-client discount.
9. **Domain:** register `nche.dev` now? Also a `.com`?
10. **WhatsApp provider** for alerts, and the email sending service.
11. **Legal review:** pick a Nigerian lawyer for the DPA, consent text and terms. Confirm business registration status for Paystack and Monnify.
12. **Country data:** use the client's Cloudflare country header, a MaxMind database, or both?
13. **Log retention and the 7-day full-IP window:** confirm.

# 20. Brief for an AI coding agent: start Phase 0 and Phase 1

Paste this section (and Sections 2 to 7, 8.1 to 8.2, and 10 for reference) to your coding agent.

```text
PROJECT: Nche, a security SaaS (firewall, bot protection, captcha, access gates)
for client websites. Founder: Oluebube Ogbonnaya (Nigeria, solo, cost-sensitive).
Read the full plan: nche-build-plan.md. Do Phase 0 and Phase 1 only.

STACK (do not change without asking):
- apps/api: Node 22, TypeScript, Fastify. Data plane (decision API).
- apps/dashboard: Laravel 12 + Inertia + Vue. Control plane, billing, alerts.
- Postgres 18 (database "nche", separate role). Redis 7 for counters/caches only.
- Monorepo layout from section 2.4. JSON Schemas in packages/contracts.
- Deploy target: one VPS with Coolify (Docker). Domains behind Cloudflare.

HARD RULES:
1. No hard-coded hostnames. Every URL comes from env (section 17). Launch host
   is nche.collab.name.ng (dashboard) and nche-api.collab.name.ng (API); it will
   move to nche.dev later.
2. Every visitor-facing screen (block page, throttle page, later captcha, lock,
   face, decoy) must take on the host site's look: render in the client's own
   layout and DOM, inherit fonts/colours via inherit/currentColor/CSS variables,
   same-origin URLs only, no Nche name/logo/strings in any output, copy editable
   per site (section 4). No branded iframes.
3. Security state (lock steps, one-time links, recovery codes) is stored in
   Postgres with atomic updates. Redis is only counters and caches.
4. Secrets: AES-256-GCM with HKDF-derived keys and a key ID. Argon2id passwords.
   API secrets shown once. Never log bodies, query strings, TOTP inputs, raw IPs
   beyond the 7-day window, or secrets (section 10).
5. HMAC-signed API requests (section 6.2), 300 s timestamp window, constant-time
   compares. Validate every request against JSON Schema.
6. Billing: one PaymentProvider interface with Paystack and Monnify adapters,
   PAYMENT_PROVIDER env switch, BOTH webhooks always live at
   /billing/webhook/paystack and /billing/webhook/monnify, signature-verified on
   the raw body, idempotent via billing_events, verified server-to-server before
   crediting, each payment stores its provider (section 7). Never add a
   "skip signature in test" bypass.
7. SDKs must cache the ruleset, evaluate stateless rules locally, use a 300 ms
   remote timeout, a circuit breaker, and honour fail_mode (open by default).
8. Keep memory use low (container limits). The box also runs 1venue and the
   Red Star.

PHASE 0 TASKS:
- Create the monorepo, CI (lint, tests), .env.example from section 17.
- Coolify-ready Dockerfiles for api and dashboard; /health and /ready.
- Database migrations for the tables in section 5.1 to 5.3 and 5.5 needed for
  Phase 1. Redis pub/sub channel config:changed:{site_id}.
- packages/ui skeleton with token names and a test that fails if the output
  contains the strings "nche" (case-insensitive).
- A script that prints baseline memory/CPU/disk numbers into docs/capacity.md.

PHASE 1 TASKS:
- Fastify endpoints: GET /v1/ruleset (ETag), POST /v1/decide, POST /v1/events,
  POST /v1/login/report, GET /health, GET /ready.
- Rules: IP/CIDR block, country block, allow-only (IP/country, per path and
  sitewide), per-site and per-path rate limits (Redis token bucket), login
  brute-force protection, AI-crawler/headless blocking (user-agent list in
  bot_signatures, nightly job for published IP ranges, spoof flag).
- Decision JSON exactly as in section 6.4.
- SDKs: sdk-node (Express), sdk-laravel (middleware, Blade helper), sdk-next
  (middleware, server component). Block/throttle pages render via the host
  site's own layout or callback and mount the same-origin handler at UI_PREFIX.
- Dashboard: sign-up with email verification, owner 2FA, sites, API keys
  (rotate/revoke), rule templates and editor, theme/copy settings with preview,
  live log (polling), usage, panic switch, billing pages.
- Billing per section 7 including reminders, grace period and tests with
  recorded signature vectors for both providers.
- Docs: quick start per SDK.

ACCEPTANCE (Phase 1 done checklist in section 9): protect a real test site via
each SDK; GPTBot blocked and spoofed Googlebot flagged; fail-open works when the
API is down; p95 server time <= 15 ms under load; no request to an Nche hostname
in the browser network tab; no PII in logs; billing checklist (7.6) complete.

DO NOT BUILD YET: captcha, decoy, multi-key lock, face gate, proxy mode,
WhatsApp alerts. Do not invent third-party prices. Mark guesses as estimates.
Ask before adding dependencies that need paid accounts.
```

*End of plan. Version 1, December 2026. Review the open decisions in Section 19 before starting Phase 1.*
