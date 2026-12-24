# ADR 0006: Caching, revalidation and performance budgets

- **Status:** Proposed (3 Dec 2026), for owner review
- **Issues:** #23 (revalidation + purge), #130 (data layer), #586 (Payload hooks), #25 (worker split), #14 (Lighthouse CI), #20 (Cloudflare cache rules), #22 (images), technical-seo-spec §1 and §8
- **Owner agents:** performance-engineer (budgets, load tests), devops-engineer (Cloudflare, VPS), storefront-engineer (Next cache tags)

## Context
- Catalogue pages must be server-rendered and cached at Cloudflare, and revalidated on demand when price, stock or content changes (technical-seo-spec §1).
- #23 acceptance: a price change shows on the product page within **60 s**, a 500-row stock CSV causes **≤ 5 purge calls**, and the revalidate endpoint rejects bad secrets.
- Everything for one client runs on **one host** (an 8 GB VPS or Oracle Cloud Always Free ARM, 24 GB; to be decided). The customers are in Bangladesh. **Only free services and free tiers** (owner rule, 3 Dec 2026).
- Core Web Vitals targets on mobile 4G: LCP < 2.5 s, INP < 200 ms, CLS < 0.1 (technical-seo-spec §8).

Facts from current docs (see Sources):
- **Next.js 16.5:** Cache Components (`use cache`, `cacheTag`, `cacheLife`) is stable, but Payload 3.94 does not guarantee compatibility with it. `revalidateTag(tag, profile)` now takes a second argument. From a Route Handler, `{ expire: 0 }` expires the tag at once.
- **Next.js on a single `next start` instance:** the filesystem ISR cache works as long as `.next` sits on a persistent disk. Several instances would need a shared cache handler.
- **Cloudflare:** URL, prefix, tag, hostname and purge-everything work on every plan, Free included. Free allows 5 tag/prefix/hostname/everything purges per minute (bucket 25), and URL purges of 800 URLs/s. One request carries up to 100 items.
- **Cloudflare and `s-maxage`:** when the origin sends `s-maxage`, Cloudflare will not serve stale content. Next.js ISR sends `s-maxage`, so we set the Edge TTL in a Cache Rule rather than relying on origin headers.

## Options
| Option | Summary | Verdict |
|---|---|---|
| A. Next.js cache only, Cloudflare caches no HTML | Simple, always fresh | Every page view reaches Singapore. Slower TTFB for Dhaka users, more VPS load. Misses technical-seo-spec §1. |
| B. Long Cloudflare TTL + precise purge of every affected URL | Fastest | One price change touches the PDP, its categories, every listing page, brand, price list, home and `/bn` copies. Tracking all of them is fragile, and tag purges are limited to 5/min on Free. |
| **C. Two layers: tag-based Next.js cache at the origin (exact) + short Cloudflare Edge TTL (bounded staleness) + URL purge for the PDP only** | Simple, meets the 60 s rule | **Chosen** |

## Decision
### 1. Origin layer: Next.js data cache with tags (exact)
- Every data read in the storefront goes through `apps/storefront/lib/data/*` (the data layer from #130). Medusa reads use `fetch` with `next: { tags: [...] }` (the Medusa JS SDK accepts fetch options). Payload Local API reads are wrapped in `unstable_cache(fn, key, { tags })`. There are no time-based expiries: data changes only when an event says so.
- **Cache Components (`cacheComponents`, `use cache`) stays off at launch.** Payload 3.94 states that compatibility with `cacheComponents` is not guaranteed (Payload installation docs). The tag model is the same, so moving the data layer to `use cache` + `cacheTag` later is a local change in `lib/data/*`. We revisit when Payload supports it.
- Tags: `product:{handle}`, `category:{handle}`, `brand:{handle}`, `listing` (every product list and grid), `settings` (business, stock and demand settings), `theme`, `menu`, `cms:{collection}:{slug}`, `home`.
- `POST /api/revalidate` in the storefront checks an HMAC signature (`REVALIDATE_SECRET`), calls `revalidateTag(tag, { expire: 0 })` for each tag, and returns the list of URLs to purge at the edge. Callers:
  - Medusa subscribers in the **worker** (product, variant, price, inventory, category, brand, attribute, settings, theme events), batched (§3)
  - Payload `afterChange` / `afterDelete` hooks (#586), which run in-process and call `revalidateTag` directly. **As built (24 Dec 2026):** in production the CMS is a container of its own that shares no network with the shop, so it also sends the signed call, through Caddy's internal port 8081 and with its own secret (`CMS_REVALIDATE_SECRET`), which the shop accepts for `cms:posts`, `cms:pages` and `cms:menus` only, 4 times a minute and 60 an hour. It is sent once the saved state can be read outside the save's transaction (Payload runs the hooks before it commits), at most every 20 s, and again after a failure for 10 minutes (`apps/storefront/src/payload/shop-signal.ts`)
- **One storefront instance** per installation, with `.next/cache` on a named volume. We add no Redis cache handler until we run two instances (left out below).

### 2. Edge layer: Cloudflare (bounded staleness)
Cache Rules per zone (#20):
| Path | Cloudflare | Edge TTL | Browser TTL |
|---|---|---|---|
| `/_next/static/*`, fonts, `media.<domain>` | cache | 1 year (immutable, hashed names) | 1 year |
| Catalogue HTML: `/`, `/{category}…`, `/{product}`, `/brand/*`, `/price-list/*`, `/compare/*`, the same under `/bn` | **eligible for cache, override origin** | **60 s** | 0 (revalidate) |
| Content HTML: `/guides/*`, `/blog/*`, policies, pages | eligible, override origin | 10 min | 0 |
| `sitemap*.xml`, `robots.txt`, feeds | eligible | 10 min | 0 |
| `/cart`, `/checkout/*`, `/account/*`, `/track/*`, `/api/*`, search results, any request with a session cookie | **bypass** | — | — |
| `api.<domain>` (Medusa), `admin.<domain>` | bypass (Access in front of admin) | — | — |

So the worst case after a change is: origin fresh within seconds (tag revalidation), edge fresh within 60 s. That meets #23 with no list of affected URLs.

**As built (15 Dec 2026, #1274; supersedes the "override origin, 60 s" rows above):** the live rule on arvexit.com is "Shop pages (respect origin s-maxage)". It matches the host, `GET or PURGE` (GET alone until #1098: the owner adds PURGE, see "old copy while refreshing" below), not `/api/`, `/_next/`, `/account`, `/cart`, `/checkout`, `/track` (and their `/bn/` twins), and no `rsc` or `next-router-prefetch` request header. Settings: eligible for cache; Edge TTL **uses the origin's Cache-Control when present and bypasses when not**, so `no-store` pages stay uncached; status ≥ 500 is not stored; Browser TTL bypass. Respecting the origin is safer while some HTML is still rendered per request. What the origin sends:
- All Brands and showrooms: ISR, `s-maxage=600` (the 10-minute safety net), revalidated by tag.
- Catalogue documents (product, category, landing, brand page, price list, in every locale): `public, s-maxage=60` from `next.config.ts` headers (`edgeCacheRules` in `lib/query-route.ts`), never on router requests (`RSC`, prefetch, `_rsc`). Product pages are also ISR at the origin and purged by URL. Category, landing, brand and price-list pages are rendered per request (their filters must stay on one route, #1232). Category pages are purged by URL, and since #1098 brand pages and price lists too.
- Any URL with a query the page reads (sort, filters, page, search), and every personal page: `no-store`.
- Search suggestions (`/api/search/suggest`, its own cache rule, #1275): `public, max-age=60, stale-while-revalidate=600` since 24 Dec 2026 (#162). No `s-maxage`: Cloudflare does not serve stale while revalidating when it is present, so the earlier `s-maxage=60, stale-while-revalidate=120` made every expired prefix wait for the origin (`EXPIRED`, never `UPDATING`, on the live zone). Now a prefix typed in the last ten minutes is answered from the edge at once and refreshed behind it. A suggestion can therefore show a price up to eleven minutes old, once, after a change (ten minutes was the lead's choice, because prices are shown); product pages and the cart are not affected. The response carries `Server-Timing` (`total`, `search`, or `memo` for an answer reused in the process).

On top of that, for the one page where a stale price hurts most, the revalidate route **purges by URL**: the product page and its `/bn` twin, after a price, stock or content change. A theme publish or a business-settings change (header and footer on every page) triggers **one purge-everything**.

### 3. Batching (CSV imports and bulk edits)
The worker collects changed handles for 10 s (Redis set + scheduled flush), then makes **one** revalidate call (all tags) and **one** URL purge (≤ 100 URLs per request, chunked). A 500-row stock CSV touches ≤ 500 products → ≤ 10 URL-purge requests at the edge. To meet "≤ 5 purge calls", bulk operations above 100 products skip the per-URL purge and rely on the 60 s Edge TTL. That is still within the 60 s promise.

**As built (#23, 12 Dec 2026):** the batching is in the backend process that revalidates (the worker, for every bulk path), not in Redis: revalidations are collected for 1 s, and the purge URLs the storefront returns are collected until 3 s pass without a new one (at most 20 s). Since #1823 two sends are also at least 20 s apart, however slowly a burst arrives, and every change is still sent within 20 s. A send takes up to 3 URL requests, or one hostname purge. That is per process: the server and the worker each keep their own queue, so together at most 6 hostname purges a minute in the worst case, and a refused one is tried again as Cloudflare asks. What is still waiting when a process stops is sent then. The URL purge also covers the home page and the product's category pages (EN and `/bn`). A flush that would need more, and a settings change, purge the storefront **hostname** in one request instead of skipping the purge (hostname purge is on every plan; 5 a minute on Free). Measured: a 500-row stock count = 1 purge call, a price change = 1 call about 4 s after the save (`apps/backend/integration-tests/http/cloudflare-purge.spec.ts`).

### 4. What is never cached
- Prices in the cart and checkout. Medusa recalculates them on every cart change, so a stale PDP can never charge a stale price.
- Anything personal: cart count, login state, wishlist, "recently viewed", hero personalisation by audience (#328). These load in the browser after the cached HTML, from small uncached endpoints. **Rule: cached HTML must be identical for every visitor of the same URL and locale.** Pages that read cookies are dynamic and bypassed.

### 5. Images
- Product and CMS media live in R2, served from `media.<domain>` through Cloudflare (#22).
- Resizing: **self-hosted `next/image` with sharp** at launch. It needs no extra service or bill, and its output is cached by Cloudflare on the `/_next/image` route (cache rule on that path, 30 days). Cloudflare Image Transformations is not used: the free plan stops transforming after 5,000 unique images a month (error 9422), and paid use is excluded by the owner's no-paid rule. The decision is recorded in #22.
- AVIF/WebP, explicit sizes, LCP image preloaded (technical-seo-spec §8).
- **As built (24 Dec 2026, #22):** the optimiser answers WebP in 15 fixed widths up to 3840 px (Next 16.5's own lists, now written out in `next.config.ts`, so the image URLs are the same as before) and one quality; any other width or quality is a 400. **AVIF is a switch per installation, off by default** (lead decision, 24 Dec): with `IMAGE_AVIF=on` the optimiser answers AVIF to a browser that accepts it and WebP to the rest (`images.formats` in `next.config.ts`). The Docker image carries the config it was built with, so the switch is a build argument, set per client by the repository variable `IMAGE_AVIF_CLIENTS` (`docs/runbooks/deploy.md`); with `next start` it is read at start. AVIF is about a third smaller, but an encode takes four to five times the CPU and up to about 120 MB (four at once: about 440 MB), which is too much for a host with 2 shared cores and no free memory. The edge keeps one copy per `Accept` value (checked on the live Arvex zone: a WebP-only and a JPEG-only request each got their own format and their own cache entry). A media photo is kept a year (its own `Cache-Control`, unique names); a `/brand` file a day. The optimiser's disk cache is not on a volume, so it starts empty after each deploy and the edge copies carry the load. Sizes, encode times and memory: `docs/qa/lighthouse-2026-12-24.md`.

### 6. Performance budgets (starting values; the performance-engineer confirms them in S0)
| Budget | Target |
|---|---|
| LCP / INP / CLS (mobile 4G, field and Lighthouse) | < 2.5 s / < 200 ms / < 0.1 |
| Lighthouse (performance, SEO) on home, category, PDP, brand, guide | ≥ 90 / ≥ 95 (fails CI, #14) |
| JS per page, compressed (first load) | ≤ 170 KB on PDP and category, ≤ 120 KB on content pages |
| TTFB, edge hit, from Dhaka | < 200 ms |
| TTFB, origin with Next cache hit | < 300 ms |
| Store API p95 (product list, cart ops) | < 500 ms, also during a running import job (#25) |
| Meilisearch autocomplete p95 | < 100 ms at the origin |
| Load test (k6, before launch) | 50 concurrent shoppers browsing + 5 checkouts/min for 15 min with p95 inside the budgets above and no error rate > 0.5 % |

### 7. Memory budget (host to be decided: 8 GB VPS or Oracle Cloud Always Free ARM 4 cores / 24 GB)
Hosting is decided later (owner, 3 Dec 2026). The stack is one Docker Compose project with multi-arch images (amd64 + arm64), so the same `mem_limit` values work anywhere. Images are **built in CI** (GitHub Actions, free for this repo's usage) and pulled by the server. The server never runs `next build` or the Medusa admin build, the most memory-hungry steps.

| Service | 8 GB host (`mem_limit`) | 24 GB host (`mem_limit`) | Notes |
|---|---|---|---|
| PostgreSQL 17 (Medusa + Payload DBs) | 1.5 GB | 4 GB | `shared_buffers` 512 MB / 1 GB; `effective_cache_size` 2 GB / 8 GB; `max_connections` 60 |
| Medusa **server** | 1.0 GB | 1.5 GB | `--max-old-space-size` 768 / 1024 |
| Medusa **worker** | 768 MB | 1.5 GB | subscribers, jobs, imports (#25) |
| Storefront (Next.js + Payload) | 1.5 GB | 3 GB | `--max-old-space-size` 1024 / 2048 |
| Meilisearch | 512 MB | 1 GB | `MEILI_MAX_INDEXING_MEMORY` 256Mb / 512Mb |
| Redis (or Valkey) | 256 MB | 512 MB | `maxmemory` 192 / 384 MB, `noeviction` (queues must not be evicted) |
| Caddy | 64 MB | 128 MB | |
| Monitoring agent + backup cron | 256 MB | 512 MB | |
| **Total limits** | **≈ 5.9 GB** | **≈ 12 GB** | |
| OS, page cache, headroom | ≈ 2.1 GB | ≈ 12 GB | Postgres relies on the page cache; on 24 GB there is room for a staging stack on the same host if the owner accepts that |

ARM notes: official images for Node, PostgreSQL, Redis/Valkey, Meilisearch and Caddy all publish arm64. `sharp` ships prebuilt linux-arm64 binaries. CI builds with `docker buildx --platform linux/amd64,linux/arm64`. **Unverified:** real memory use of Medusa 2.23 and Payload 3.94 under load. The performance-engineer measures it on the first real host.

If Arvex later shares the host (#128 option), the 8 GB column does not fit twice; the 24 GB host fits two stacks at the 8 GB limits.

**As built (16 Dec 2026, #1306, after a crawl restarted the live storefront):** the storefront healthcheck fetches `/api/health`, which answers from the process only (no backend call, no page render); the deploy smoke test checks that the home page renders. Earlier it rendered the whole home page every 15 s, which took up to 4.5 s (local measurement) of its 5 s budget while a crawl kept the server busy. The proxy's redirect and top-category lists never hold a request more than 300 ms on a slow backend; the list in memory answers while the refresh runs. The price list's whole-category read is cached as slim cards, because pages of 200 full products can exceed the 2 MB data-cache limit. The storefront logs `process:` lines (start with limits, memory high, signals, exit code). Keep the V8 heap (`STOREFRONT_HEAP_MB`) well under the container limit (`STOREFRONT_MEM_LIMIT`): buffers outside the heap (fetch bodies, rendered HTML) count against the container. Load test: `perf/crawl/` (sitemap crawl against a local build and a slowed mock Store API).

**As built (19 Dec 2026, #1455, slow cold product pages and 404s):** an ISR render (product pages, unknown-handle 404s through the product twin, home, All Brands) never serves a stale `unstable_cache` entry: Next 16 waits for the fresh value (`willConsumerServerCache`), once per request. The whole-catalogue walk behind the mega menu (`walkProductsForSitemap`, pages of 200 with full metadata) took seconds, so after every `listing`/`catalog` revalidation and every 10-minute expiry the first product page or 404 waited for it (live 4–9 s; locally, 1,000 products with live-sized metadata: 3.6 s). Now the slim list lives in memory (`lib/data/catalog-memory.ts`): a timer started by `instrumentation-node.ts` loads it at process start, every 10 minutes, and within 5 s of a `listing`/`catalog` revalidation, outside every request; pages (layout, home, home tabs, All Brands, brand pages, sign-in panel) read memory and fall back to the cached walk only while there is no list. The walk reads its pages 4 at a time and fails on a missing page; a load is cut off after 60 s, and an empty result never replaces a list that has products. The list is per process: a second storefront instance (replica) would load and refresh its own copy on its own timer. Trade-off: counts on a cached page can lag a catalogue change until that page renders again (its own tags or the 10-minute safety net). After a good deploy, `deploy.sh` runs `infra/scripts/warm-up.mjs`: it reads the sitemap index, then warms `/`, `/bn` and the first 10 categories and 20 products of the category and product sitemaps (GET through Caddy with the shop's Host, one at a time, logged, at most 10 s a page, 60 s a sitemap and 300 s in all, never fails the deploy; `WARM_CATEGORIES`, `WARM_PRODUCTS`, `WARM_TIMEOUT`). It uses `node:http`: `fetch` drops a `Host` header, so on v0.25.0 Caddy matched no site and answered every warm-up request with an empty 200 in 2 ms.

**As built (20 Dec 2026, #1482):** only known products (the in-memory catalogue list) go through the product twin. Any other one-segment path renders per request, so a 404 never becomes an ISR entry (Next stores a `notFound()` render of an ISR route like a page) and never waits for a fresh cached read. Product lookups time out after 5 s. The deploy warm-up requests one 404. **#1484:** an error line is logged if the catalogue list is still missing 5 minutes after start; **#1482 (22 Dec, v0.33.0 regression):** #1484 had sent handle-shaped paths to the product twin while the list was missing, so after a deploy each made-up path (`/track`) became an ISR 404 that waited for the cold catalogue walk (live 20–25 s, Cloudflare 522). Now every path renders per request until the list loads, and a per-request render reads the list in memory for at most 0.5 s and never starts the walk fallback (`loadMenuCatalog`: the mega menu goes without counts; an ISR render still waits, so no cached page keeps a bare menu). `e2e/tests/cold-start.spec.ts` runs against a storefront whose catalogue walk never answers in time; the product lookup is skipped for a segment that cannot be a handle. Guides, authors and showrooms work the other way round: their own routes stay ISR for published slugs (and listing pages that exist), and any other slug goes to a per-request twin under `app/[locale]/%5Fq`. The known slugs (`lib/known-slugs.ts`) are set by the reads the pages already make (`guideCatalogue`, `loadShowroom`), so they follow the `cms:posts` and `settings` tags with no extra network call; a page newer than the list renders per request once and that render updates the list. **#1486:** the proxy matcher skips any path with a dot, so dotted probes (`/wp-login.php`, `/.env`, `/x.php/about`, `/en/guides/x.php`) reached the `[locale]` routes unrewritten and were stored as ISR 404s. An `afterFiles` rewrite in `next.config.ts` (`lib/dotted-paths.ts`) now sends every dotted path to a per-request 404 (`app/[locale]/%5Fq/missing`). `afterFiles` runs after `public/`, `/_next/static` and the static routes (robots.txt, sitemap.xml, llms.txt, manifest.webmanifest, palette.css), so only dynamic routes can be shadowed: the dotted route handlers (`/feeds`, `/sitemaps`, `/brand-icon`, `/api`, `/cms`) are excluded by prefix. The 404 is sent `no-store`: the proxy does not run for dotted paths, so a `next.config.ts` header rule matching the incoming path would win over Next's own header; the guide/author edge rules therefore skip dotted paths (`:path([^.]*)`). A `/brand/<file>` miss keeps the logo rule's day-long header. Rejected: `dynamicParams = false` on `[locale]`, because release images build with no backend and no locale params (#1098), so every page would 404; and it would not cover `/en/guides/x.php`.

**As built (24 Dec 2026, #1482, server-rendered 404):** a page that calls `notFound()` is answered by Next 16.5 with its error shell (`<html id="__next_error__">`, empty body, the 404 UI only in the payload for the browser to render): the not-found boundary is a client error boundary, and `app-render` has no server-rendered form of it once the page's own render has thrown (docs: [not-found.js](https://nextjs.org/docs/app/api-reference/file-conventions/not-found), [notFound](https://nextjs.org/docs/app/api-reference/functions/not-found), [status codes](https://nextjs.org/docs/app/api-reference/file-conventions/loading#status-codes)). A page rendered normally is complete HTML, and it keeps a status the proxy sets on its rewrite (`NextResponse.rewrite(url, { status: 404 })`; Next then adds `noindex` itself). So the proxy answers the 404s it can tell before any render (`missingRoute` in `lib/query-route.ts`) by rewriting to `app/[locale]/%5Fq/not-found`, a per-request page with the header, footer and the 404 content in the path's locale: a path under no route of its own with four or more segments, or two or three with no category handle in the last two, or one segment that is no category, no product in the list in memory, and for which the backend has no product either (`lib/product-exists.ts`: one Store API request, the same one the page made before; only asked for a handle's shape, or for any segment while there is no list). Every category's handle comes from the list the proxy already loads (`lib/top-categories.ts`), and is unknown, so nothing is judged, before the first load, after a failed one, when the list is not whole, and from a revalidation until the fresh list arrives. Still the error shell (status 404 and `noindex` as before), because only the page's own data can tell: a made-up segment under a real category (`/cctv-camera/x`: it may be a landing page), brand, price-list, compare, campaign, guide, author and showroom slugs, an out-of-range `?page=`, dotted paths (`/wp-login.php`: a `next.config.ts` rewrite cannot set a status, and the proxy does not run for them) and paths outside the locale routes (`/api/x`). `global-not-found.js` (experimental) and the root `app/not-found.tsx` only serve URLs that match no route, and `[locale]/[...rest]` matches every path. Documents only: the router's own requests (a navigation or prefetch; `Sec-Fetch-Dest` other than `document`, since Next hides its router headers and `_rsc` from the proxy) go to the page as before, because the router drops a non-200 answer unread and the connection stays open. `e2e/tests/not-found-html.spec.ts`.

**As built (24 Dec 2026, #1582, home page picks):** with the search index configured, the home page takes each category's lowest price and photo from one `/multi-search` (`indexHeroPicks`), not from a Store API product list per category. Those lists were read again after every order, stock or price change, because they carry the `listing` tag. A category the index does not know, or finds no photo for, is scanned in the Store API as before (`pickOrScan`), and so is every category without the index.

**As built (24 Dec 2026, #1098, old copy while refreshing):** the first visitor after a quiet minute waited for the origin (live: 0.33 to 0.51 s to the first byte, against 0.04 to 0.06 s for a `HIT`), because Cloudflare never serves stale when it reads `s-maxage`. On the page types in `EDGE_STALE_PAGES` (off by default; `home,category` is the intended first step) the proxy adds `Cloudflare-CDN-Cache-Control: public, max-age=60, stale-while-revalidate=300`; `Cache-Control` and its `s-maxage=60` stay as they were, for every other cache. So such a page is at most about 6 minutes old at the edge. Not for an address with any query, ad tags included: each is a copy of its own that a purge by URL does not reach. **The purge must work first:** Cloudflare evaluates the cache rules for a purge by URL with the method `PURGE`, and a rule for GET alone means that nothing is removed, whatever the API answers. So the "Shop pages" rule must match `GET or PURGE`; `docs/runbooks/cache-purge.md` "Does the purge work?" is the owner's check (`HIT`, purge the URL, `MISS`), and the setting stays off until it passes. Cloudflare reads that header instead of `Cache-Control`, and it is set before the page renders, so Caddy removes it from `no-store` answers (the home page while the backend cannot be read), from anything but a 200 and from router requests. An item added from an old copy goes into the cart, and the order, at the current price (`cloudflare-purge.spec.ts`). A product change now also purges the price lists of its categories and its brand page. Always Online must be off: with it on Cloudflare ignores `stale-while-revalidate`. **Unverified:** Cloudflare's docs do not say that `stale-while-revalidate` works in this header; the check is in `docs/runbooks/cache-purge.md`.

**Cloudflare `no-store` on cached GETs (#1447, 19 Dec 2026):** live GET responses for shop pages and icons carry `…, no-store` after the origin's `s-maxage`, HEAD responses do not. The origin never sends it (a local production build answers GET and HEAD with the same header, and Caddy sets `Cache-Control` only for the maintenance page). Cloudflare rewrites the browser-facing header: GETs match the cache rules, whose **Browser TTL is "Bypass cache"** (§2 "As built"), and get `no-store` appended; HEADs match no rule (the rules are GET only) and get the zone's Browser Cache TTL instead (the favicon's `max-age=3600` becomes `max-age=14400` on HEAD). Edge caching is not affected (`cf-cache-status: HIT`). Fix (owner, dashboard): in the "Shop pages" and "Shop icons" rules set Browser TTL to **Respect origin**. Pages send only `s-maxage` (shared caches), so browsers still revalidate them; icons keep their own `max-age=3600`; preview and personal pages keep the origin's `private, no-store`.

### 8. Medusa and Redis
- Medusa runs as two containers from one image: `server` (HTTP, admin static files) and `worker` (subscribers, scheduled jobs, workflows). This follows #25 and Medusa's worker-mode guidance (ADR 0002).
- Redis carries the Medusa event bus, the workflow engine, locking and cache modules (ADR 0002 lists which), the batching set from §3 and rate-limit counters. One Redis per installation, with no persistence needs beyond AOF `everysec` for queues.

## Consequences
- Simple to reason about: "origin exact, edge ≤ 60 s, PDP purged at once". No URL dependency graph.
- Popular pages are served from Cloudflare's Dhaka/Singapore edge, and the VPS sees about one request per URL per minute per PoP.
- Free-plan purge limits are never the bottleneck.
- A single storefront instance is a single point of failure. A crash restarts it in seconds (`restart: always`), and Cloudflare keeps serving cached pages meanwhile. Two instances would need the Redis cache handler; we add it only if the load test or uptime needs it.

## Left out on purpose
- A Redis/shared Next.js cache handler and several storefront instances.
- Cloudflare `Cache-Tag` headers and tag purges (5/min on Free, and we would have to emit tags at the proxy).
- Cloudflare Workers, KV or APO.
- A separate CDN or image service.
- Edge rendering. Pages render on Node in Singapore; Payload and the Medusa SDK need Node.

## Sources (checked 3 Dec 2026)
| Claim | Source | Version / date |
|---|---|---|
| Next.js latest stable 16.5.0 | https://github.com/vercel/next.js/releases/latest | 16.5.0, 2 Dec 2026 |
| Cache Components stable (`cacheComponents`) | https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheComponents | page updated 12 Oct 2026 |
| Payload 3.94.2 supports Next.js ≥ 16.4.5 < 17; `cacheComponents` compatibility not guaranteed | https://payloadcms.com/docs/v3/getting-started/installation.md | Payload 3.94.2, 24 Nov 2026 |
| `revalidateTag(tag, profile)`, `{ expire: 0 }` from route handlers | https://nextjs.org/docs/app/api-reference/functions/revalidateTag | updated 16 Nov 2026 |
| Single-instance filesystem cache, multi-instance cache handler | https://nextjs.org/docs/app/guides/self-hosting | updated 3 Dec 2026 |
| Memory levers, Turbopack default build | https://nextjs.org/docs/app/guides/memory-usage, https://nextjs.org/docs/app/api-reference/turbopack | 28 Apr 2026, 25 Nov 2026 |
| Cache Rules, Edge TTL override, serve stale | https://developers.cloudflare.com/cache/how-to/cache-rules/settings/ | 15 Oct 2026 |
| `s-maxage` prevents stale serving | https://developers.cloudflare.com/cache/concepts/cache-control/ | 30 Jun 2026 |
| Purge types on all plans; Free 5/min tag/prefix/everything; URL purge 800/s | https://developers.cloudflare.com/cache/how-to/purge-cache/ | 29 Sep 2026 |
| Image Transformations 5,000/month free | https://developers.cloudflare.com/images/pricing/ | 19 Oct 2026 |
| Meilisearch minimum 256 MB RAM | https://www.meilisearch.com/docs/resources/self_hosting/overview | v1.59 docs |
| PostgreSQL 17 supported (19 is newest) | https://www.postgresql.org/support/versioning/ | Dec 2026 |
| Medusa worker mode | see ADR 0002 sources | |

**Unverified:** the memory limits and the k6 targets are starting estimates, not vendor figures. They are confirmed by the performance-engineer's S0 load test on the staging VPS. There is no official Meilisearch RAM figure for ~2k documents.
