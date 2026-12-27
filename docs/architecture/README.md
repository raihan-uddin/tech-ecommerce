# Architecture overview

- **Status:** Accepted and built (designed 3 Dec 2026; Arvex live since 13 Dec 2026). Where this page and the code differ, the code and `docs/HANDOFF.md` win.
- **Owner:** solution-architect. Decisions come from `docs/HANDOFF.md`; this folder explains how they fit together and records new decisions as ADRs.

| Document                                     | What it holds                                                                                |
| -------------------------------------------- | -------------------------------------------------------------------------------------------- |
| this file                                    | context, containers, request flows, where things run, versions                               |
| [`data-model.md`](data-model.md)             | Medusa entities we use, every custom module, ER diagram                                      |
| [`modules-and-apis.md`](modules-and-apis.md) | per module: owner, links, workflows, routes, events, jobs; storefront data layer             |
| [`suppliers.md`](suppliers.md)               | who the shop buys from (issue 420): design, tables, rights; not built                        |
| [`environments.md`](environments.md)         | local, staging, production; env vars and secrets; deploy; backups; isolation                 |
| [`payment-check.md`](payment-check.md)       | the job that asks the gateways about started payments (issue 521): design, table, staff list |
| [`purchase-orders.md`](purchase-orders.md)   | orders to suppliers (issue 423): design, tables, statuses; not built                         |
| [`adr/`](adr/)                               | decision records 0001–0008 (index below)                                                     |

## 1. In one paragraph

Each client (TMEBD first, Arvex next) gets **its own installation**: one host behind Cloudflare (an 8 GB VPS or Oracle Cloud Always Free ARM; the host is decided later, and the stack is multi-arch Docker Compose that runs on either). Only free software and free tiers are used (owner rule, 3 Dec 2026). It runs a **Next.js storefront with Payload CMS inside it**, a **Medusa v2 backend** (server and worker processes from one image), **PostgreSQL**, **Redis** and **Meilisearch**, and stores media in its own **Cloudflare R2** bucket. Customers reach cached pages through Cloudflare. Staff use the **Medusa admin with our extensions**, and the **Payload admin** for content, both behind Cloudflare Access. At launch (10 Dec 2026) payment is cash on delivery or pay at the showroom, delivery is booked manually on the courier portal, and store pickup is offered. Payments (bKash, Nagad, SSLCOMMERZ) and couriers (Pathao, Steadfast, RedX, Paperfly, eCourier) and messaging (email, WhatsApp, later SMS) come after launch as Medusa providers configured per client in the admin. All clients share **one codebase and one release**; they differ only by `clients/<id>/` configuration and their own admin settings.

## 2. System context

```mermaid
flowchart TB
    C["Customer<br/>(mobile-first, Bangladesh)"]
    S["Client staff<br/>(owner, manager, showroom, warehouse, content)"]
    US["Our support team<br/>(break-glass only)"]
    subgraph inst["One client installation (e.g. TMEBD)"]
      SYS["White-label store<br/>storefront + CMS + commerce backend"]
    end
    PAY["Payment gateways<br/>bKash · Nagad · SSLCOMMERZ"]
    COU["Couriers<br/>Pathao · Steadfast · RedX · Paperfly · eCourier"]
    MSG["Messaging<br/>email (Brevo/SMTP) · WhatsApp · BD SMS (later)"]
    SOC["Social login<br/>Google · Facebook · Apple"]
    MKT["Search & marketing<br/>Search Console · Merchant Center · Bing/IndexNow · GA4 · Meta"]
    C -->|browse, buy, track| SYS
    S -->|manage catalogue, orders, content| SYS
    US -.->|time-boxed, owner-approved| SYS
    SYS <-->|create / execute / refund, callbacks| PAY
    SYS <-->|book, track, webhooks / polling| COU
    SYS -->|order, stock, OTP messages| MSG
    SYS <-->|OAuth| SOC
    SYS -->|sitemaps, feeds, pings, events| MKT
```

## 3. Containers (one installation)

```mermaid
flowchart TB
    subgraph edge["Cloudflare (client's own zone)"]
      CDN["CDN + WAF + cache rules<br/>www / bn mirror"]
      ACC["Cloudflare Access<br/>admin.* (incl. /cms)"]
      R2[("R2 bucket<br/>&lt;client&gt;-media<br/>media.&lt;domain&gt;")]
      R2B[("R2 bucket<br/>&lt;client&gt;-backups (private)")]
    end
    subgraph vps["Host: 8 GB VPS or 24 GB ARM (one per client), Docker Compose"]
      CFD["cloudflared<br/>Cloudflare Tunnel, no open ports"]
      CADDY["Caddy<br/>host + path routing"]
      SF["storefront<br/>Next.js 16 + Payload 3<br/>pages, /api/revalidate, /cms"]
      MS["medusa-server<br/>Store API, Admin API, /hooks, admin UI"]
      MW["medusa-worker<br/>subscribers, workflows, jobs"]
      PG[("PostgreSQL 17<br/>DBs: medusa, payload")]
      RD[("Redis<br/>events, workflows, locks, sessions")]
      MEI[("Meilisearch<br/>index: products")]
      BK["backup cron<br/>pg_dump → age → R2"]
    end
    CUST(["Customer browser"]) --> CDN --> CFD
    STAFF(["Staff browser"]) --> ACC --> CFD
    CFD --> CADDY
    CADDY -->|"www.<domain>"| SF
    CADDY -->|"admin.<domain>/cms"| SF
    CADDY -->|"api.<domain>, admin.<domain>"| MS
    SF -->|Store API + publishable key| MS
    SF -->|Payload Local API| PG
    SF -->|server-side search| MEI
    MS --> PG
    MS --> RD
    MW --> PG
    MW --> RD
    MW -->|index docs| MEI
    MW -->|"POST /api/revalidate (HMAC)"| SF
    MW -->|purge URL| CDN
    MS -->|files| R2
    SF -->|CMS uploads| R2
    BK --> PG
    BK --> R2B
    MS <-->|API calls, callbacks| EXT["Payment / courier / messaging APIs"]
    MW <-->|polling, retries, sends| EXT
```

### Where each piece runs and what talks to what

| Container                      | Runs                                   | Talks to                                                                                                                | Exposed as                                                                                                              |
| ------------------------------ | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| cloudflared                    | host                                   | Cloudflare edge (outbound tunnel), Caddy                                                                                | no inbound ports                                                                                                        |
| Caddy                          | host                                   | all app containers                                                                                                      | internal only, behind the tunnel                                                                                        |
| storefront (Next.js + Payload) | host, 1 instance                       | medusa-server (Store API over the internal network), PostgreSQL `payload` DB, Meilisearch, R2, Cloudflare API (purge)   | `www.<domain>` (+ `/bn`); the same image as `storefront-cms` serves `admin.<domain>/cms` (Payload admin, behind Access) |
| medusa-server                  | host                                   | PostgreSQL `medusa`, Redis, R2, payment/courier APIs                                                                    | `api.<domain>` (Store API, `/hooks/*`, payment callbacks), `admin.<domain>` (admin UI + Admin API, behind Access)       |
| medusa-worker                  | host, same image, `workerMode: worker` | PostgreSQL, Redis, Meilisearch (admin key), storefront `/api/revalidate`, Cloudflare API, provider APIs, email/WhatsApp | not exposed                                                                                                             |
| PostgreSQL 17                  | host                                   | —                                                                                                                       | internal only                                                                                                           |
| Redis                          | host                                   | —                                                                                                                       | internal only                                                                                                           |
| Meilisearch                    | host                                   | —                                                                                                                       | internal only (storefront server with the search-only key, worker with the indexing key)                                |
| R2                             | Cloudflare                             | —                                                                                                                       | `media.<domain>` (public bucket via custom domain); backups bucket private                                              |
| Cloudflare                     | edge                                   | host (via tunnel)                                                                                                       | DNS, TLS, CDN, WAF, Access, rate limiting                                                                               |

Rules:

- The storefront never talks to PostgreSQL's `medusa` DB. Commerce data comes only from the Store API, the same one the B · Modern admin and a future app would use (ADR 0005).
- Only the worker calls the storefront (revalidate) and Cloudflare (purge). Payload hooks revalidate in-process.
- No container reaches another client's installation (ADR 0004, #128).

## 4. Request flows

### 4.1 Cached product page

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer (Dhaka)
    participant CF as Cloudflare edge
    participant SF as storefront (Next.js)
    participant MS as medusa-server
    participant CMS as Payload (in-process)
    C->>CF: GET /uniview-ipc3612lb-af28k-dl
    alt edge HIT (Edge TTL 60 s)
      CF-->>C: cached HTML (~same for every visitor)
    else edge MISS / expired
      CF->>SF: GET (via tunnel + Caddy)
      alt Next data cache has tags product:… , settings, theme, menu
        SF-->>CF: HTML from cached data
      else tag expired by an event
        SF->>MS: GET /store/products?handle=…&fields=+brand,+attributes,+stock_state (publishable key, region bd)
        SF->>MS: GET /store/settings/business (tag settings)
        SF->>CMS: menus global (tag menu)
        MS-->>SF: product JSON (cash price, card price, stock_state)
        SF-->>CF: HTML + JSON-LD Product/Offer
      end
      CF-->>C: HTML (cached at edge for 60 s)
    end
    C->>SF: after load: GET /api/me/cart-count (uncached), hero personalisation (client side)
```

### 4.2 Search

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant CF as Cloudflare
    participant CA as Caddy
    participant SF as storefront
    participant MEI as Meilisearch
    C->>CF: typing "ipc3612" → GET /api/search/suggest?q=… (after a pause, cached at the edge)
    CF->>CA: not in the cache
    CA->>SF: /api/search/suggest
    SF->>MEI: search (server-side, search-only key)
    SF-->>C: suggestions (title, price, stock state, thumbnail)
    C->>SF: Enter → GET /search?q=ipc3612 (noindex, not cached)
    SF->>MEI: search + facets (server-side)
    SF-->>C: results page with facets and sort
```

Index updates: Medusa events → worker batch (10 s) → `sync-search-products` workflow → Meilisearch (ADR 0007).

### 4.3 Add to cart → checkout → payment → order

**At launch** (COD or pay at showroom): the customer adds to cart, enters an address or picks store pickup, and chooses COD or pay at showroom. `completeCartWorkflow` creates the order, reserves stock and authorises the manual payment at once. The order becomes "COD – awaiting confirmation" and staff confirm it by phone. The order email goes out from the worker. There are no redirects or callbacks.

**After launch, bKash** (the flow the lead asked for, designed now so the API shape is right):

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant SF as storefront
    participant MS as medusa-server
    participant BK as bKash tokenized API
    participant MW as medusa-worker
    C->>SF: Add to cart
    SF->>MS: POST /store/carts/:id/line-items (live price, stock check)
    C->>SF: Checkout: address, district, delivery option
    SF->>MS: POST /store/carts/:id (address) · POST shipping-methods (courier option, fee)
    SF->>MS: GET /store/carts/:id/payment-methods (eligible methods + fee preview)
    C->>SF: choose bKash, Place order
    SF->>MS: POST /store/payment-collections/:id/payment-sessions {provider_id: pp_bkash_bkash}
    MS->>BK: grant token (cached in Redis) → create payment (amount = cart total incl. fee, callbackURL)
    BK-->>MS: paymentID, bkashURL
    MS-->>SF: session.data.redirect_url
    SF-->>C: redirect to bKash page
    C->>BK: wallet number, OTP, PIN
    BK-->>C: redirect to https://api.<domain>/payments/bkash/callback?paymentID&status
    C->>MS: GET /payments/bkash/callback
    MS->>MS: idempotency check (webhook_event)
    alt status=success
      MS->>BK: execute payment, then query payment
      MS->>MS: amount == session amount? else flag + no order
      MS->>MS: completeCartWorkflow: lock, create order, reserve stock, authorize (provider returns authorized), capture
      MS-->>C: 302 → www.<domain>/checkout/payment/return?order=…
      MS-)MW: event order.placed
      MW->>MW: send email/WhatsApp, audit, reindex stock, revalidate PDP if stock state changed
    else failure or cancel
      MS-->>C: 302 → /checkout?payment=failed (cart kept, retry)
    end
    loop every 5 min (reconciliation job)
      MW->>BK: query payments pending > 2 min
      MW->>MS: complete or fail them (same workflow)
    end
```

Notes:

- bKash's tokenized checkout returns the customer to a **callback URL** (a browser redirect), so the callback route runs the execute and complete steps itself. Medusa's generic `/hooks/payment/...` webhook route is used by providers that send server-to-server notifications (SSLCOMMERZ IPN, Nagad if offered). Both paths share one idempotent workflow.
- `completeCartWorkflow` does not compare the payment amount with the cart total, so our provider and callback do (ADR 0002).
- Cash on delivery skips the redirect: the session authorises at once and the order is `COD – awaiting confirmation` (#509).

### 4.4 Staff edits a price → revalidation

```mermaid
sequenceDiagram
    autonumber
    actor ST as Staff (Manager)
    participant AC as Cloudflare Access
    participant MA as Medusa admin (+ our price widget)
    participant MS as medusa-server
    participant MW as medusa-worker
    participant SF as storefront
    participant CF as Cloudflare
    participant MEI as Meilisearch
    ST->>AC: admin.<domain> (Access + Medusa login + MFA)
    ST->>MA: edit cash price ৳4,500 → ৳4,300, card price ৳4,700
    MA->>MS: POST /admin/variants/:id/prices (our route)
    MS->>MS: permission middleware: prices.edit ✓
    MS->>MS: workflow update-variant-prices: update Medusa price, pricing_extras, price_history, margin guard (warn), audit_entry (same workflow)
    MS-)MW: event variant-price.updated {product_id}
    MW->>MW: add product to the 10 s batch
    MW->>MEI: re-index the product document
    MW->>SF: POST /api/revalidate {tags: [product:handle, listing]} (HMAC)
    SF->>SF: revalidateTag(…, {expire: 0})
    SF-->>MW: urls [/handle, /bn/handle]
    MW->>CF: purge by URL (2 URLs)
    Note over CF: listings refresh within the 60 s Edge TTL
```

## 5. Cross-cutting rules

- **Security:** admin hosts behind Cloudflare Access plus Medusa login, MFA and lockout. Every `/admin/*` route needs a permission (deny by default). Cost and margin never leave the server for roles without permission. Provider credentials are AES-256-GCM encrypted in the DB. Webhooks are verified and idempotent. Secrets never go in git. Security-engineer review of auth, roles, checkout and webhooks.
- **Audit:** writes in our modules are audited inside the same workflow (**fail-closed**: if the audit step fails, compensation rolls the change back). Writes to Medusa core routes are audited by middleware and subscribers after the fact (**fail-open with retry**: queued in Redis, alert on repeated failure). This is a recommendation for the owner (#294).
- **Bangla:** `/bn` mirror routes; Medusa Translation module for product content; `{en,bn}` fields in our modules; Payload localisation with no fallback for body text; Hind Siliguri for Bangla text and ৳.
- **Configuration:** layer 1 `clients/<id>/`, layer 2 secrets, layer 3 admin settings (ADR 0004). No client names in code.
- **Observability:** uptime checks, error tracking (storefront + backend), job failure alerts, structured logs (#26–#31). Details are in `environments.md`.

## 6. ADR index

| ADR                                             | Title                                                                               | Main issues          |
| ----------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------- |
| [0001](adr/0001-monorepo.md)                    | Monorepo: pnpm + Turborepo, folder layout                                           | #2, #3               |
| [0002](adr/0002-medusa-commerce-engine.md)      | Medusa v2 as the commerce engine (holds); Vendure comparison; RBAC licence proposal | #5, #280, D-02, D-04 |
| [0003](adr/0003-payload-inside-nextjs.md)       | Payload 3 inside the storefront; single staff identity                              | #574, #292           |
| [0004](adr/0004-one-installation-per-client.md) | One installation per client; `clients/<id>/`                                        | #7, #119–#128        |
| [0005](adr/0005-admin-api-first.md)             | Medusa admin + extensions now, B · Modern later, API-first                          | #274, #374           |
| [0006](adr/0006-caching-and-performance.md)     | Caching, revalidation, budgets, memory                                              | #23, #25             |
| [0007](adr/0007-search-meilisearch.md)          | Search with Meilisearch                                                             | #160, #161           |
| [0008](adr/0008-catalogue-data-model.md)        | Catalogue data model                                                                | #58                  |

## 7. Versions and sources

Versions to pin at scaffold time (checked 3 Dec 2026). Each ADR lists its detailed sources.

| Technology             | Version to pin                                                                     | Source                                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Node.js                | 26 LTS (≥ 26.13.1)                                                                 | https://github.com/nodejs/Release/blob/main/schedule.json                                                  |
| pnpm                   | 12.x (12.25.1)                                                                     | https://pnpm.io/installation                                                                               |
| Turborepo              | 2.11.x (2.11.17)                                                                   | https://turborepo.dev/docs                                                                                 |
| Medusa (`@medusajs/*`) | **2.25.5 exact**                                                                   | https://registry.npmjs.org/@medusajs/medusa                                                                |
| Next.js                | 16.x within Payload's range (≥ 16.4.5 < 17; latest 16.5.0)                         | https://github.com/vercel/next.js/releases, https://payloadcms.com/docs/v3/getting-started/installation.md |
| Payload                | 3.94.x (not the 4.0 beta)                                                          | https://github.com/payloadcms/payload/releases                                                             |
| PostgreSQL             | 17 (supported to 2029; 18 and 19 also supported)                                   | https://www.postgresql.org/support/versioning/                                                             |
| Redis                  | 8.x (AGPLv3/RSALv2/SSPL choice; self-hosting unmodified is fine) or Valkey 9 (BSD) | https://redis.io/legal/licenses/, https://valkey.io/                                                       |
| Meilisearch            | 1.59.x                                                                             | https://github.com/meilisearch/meilisearch/releases                                                        |
| Caddy, cloudflared     | current 2.x / current                                                              | **unverified** (not checked in this round)                                                                 |

## 8. Left out on purpose (whole system)

- Multi-tenancy, a store switcher, a super-admin view.
- Kubernetes, several hosts per client, horizontal scaling.
- A separate CMS app.
- Microservices beyond Medusa's server/worker split.
- A message broker beyond Redis.
- Edge rendering or Cloudflare Workers.
- A shared Next.js cache handler.
- ERP sync.
- Vector or AI search.
- Any paid service or licence, including Medusa Enterprise RBAC (owner rule, 3 Dec 2026).
- The B · Modern admin before launch.
- A Package Builder engine design: it comes in P2, with its own ADR built on the attribute model in ADR 0008.

## 9. Top risks

| #   | Risk                                                                                                                                                                              | Mitigation                                                                                                                                                                                                                                     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Hand-written RBAC and audit** guard cost prices, refunds and customer exports. Bugs here leak data or let staff overreach.                                                      | Deny-by-default middleware, CI check for unmapped routes, matrix-driven tests (#296), security review.                                                                                                                                         |
| 2   | **7-day launch (10 Dec 2026):** RBAC, phone login, import, stock count (due 9 Dec), Bangla `/bn` site and the infrastructure all land in one week, with the host still undecided. | Launch scope fixed in data-model §0; core Medusa features used wherever possible; staging restore drill and k6 smoke test before go-live; anything unfinished goes behind a flag rather than delaying.                                         |
| 3   | **Memory on an 8 GB host** with Medusa (server + worker), Next.js + Payload, Postgres, Redis and Meilisearch. No official figures for Payload/Medusa memory.                      | Build in CI only, `mem_limit` per container, k6 load test on staging in S0/S1; fallback is the 24 GB ARM host (free tier, if available).                                                                                                       |
| 4   | **Version coupling and churn:** Next.js capped by Payload's range; Medusa minors can break; Payload 4 coming.                                                                     | Exact pins, Renovate with grouped PRs, staging first, one upgrade at a time, tests per client.                                                                                                                                                 |
| 5   | **Free-tier dependency:** Cloudflare Tunnel/Access, R2, email, uptime and error tracking free tiers can change terms or limits; Oracle free capacity is not guaranteed.           | Everything is standard (S3 API, SMTP-style email, Docker), so each piece can be swapped; limits are watched monthly; online payments later (bKash/Nagad/SSLCOMMERZ) bring their own risks: amount check, idempotent callbacks, reconciliation. |
