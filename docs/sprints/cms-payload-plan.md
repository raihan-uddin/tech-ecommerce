# CMS with Payload: build plan (blog, buying guides, pages)

Status: **foundation in PR for #1303** (16 Dec 2026). Owner decision 15 Dec 2026: blog / buying guides and the CMS are built with **Payload CMS**, so staff publish articles themselves in English and বাংলা (not Markdown files in the repo). Epic #513 (content) and #574 (Payload foundation), milestone "S7 · CMS, content & Bangla". Design: [ADR 0003](../architecture/adr/0003-payload-inside-nextjs.md), caching [ADR 0006](../architecture/adr/0006-caching-and-performance.md).

## 1. Where Payload runs

**Payload's code lives inside the storefront Next.js app (ADR 0003), confirmed against current versions on 16 Dec 2026:**

| Check | Result | Source |
|---|---|---|
| Latest Payload 3.x | **3.97.0** (16 Dec 2026; checked again 24 Dec). 4.0 is still beta (4.0.0-beta.15): not used | `npm view payload dist-tags`; https://github.com/payloadcms/payload/releases |
| Next.js range of `@payloadcms/next@3.97.0` | `>=16.4.5 <17` (we run **16.5.3**) | `npm view @payloadcms/next@3.97.0 peerDependencies` |
| React range of the Lexical editor | `^19.3.1` (we run 19.3.1) | `npm view @payloadcms/richtext-lexical@3.97.0 peerDependencies` |
| Node | `^22.23.5 \|\| ^24.22.3 \|\| >=26.13.1` (image: 26.14.0) | `npm view payload@3.97.0 engines`; https://payloadcms.com/docs/getting-started/installation |
| Existing app | Supported: the `(payload)` route group needs its own `<html>`; our root layout is already a pass-through (`[locale]/layout.tsx` renders `<html>`), so nothing moves | https://payloadcms.com/docs/getting-started/installation, https://payloadcms.com/docs/admin/overview |
| Cache Components | Still "not guaranteed"; ours stays off (ADR 0006) | installation docs |

**It runs as its own container (security review of #1308).** The same storefront image runs twice: `storefront` (the shop) and **`storefront-cms`** (compose profile `cms`, `PAYLOAD_ENABLED=on` + `PAYLOAD_ADMIN=on`), which serves only `admin.<domain>/cms`. The shop container never serves the CMS admin, its REST API or its server functions, so no request to the shop (not even a Next.js server action forwarded from a shop page to `/cms`) reaches the admin code or loads Payload, and a heavy upload cannot take the shop's memory. A separate `apps/cms` codebase is still not needed.

**URLs (owner decision, 16 Dec 2026):** the CMS lives on the admin host, **`https://admin.<domain>/cms`** (e.g. `https://admin.arvexit.com/cms`), next to Medusa's admin (`/app`, API `/admin/*`). Payload's admin is at **`/cms`** and its REST API at **`/cms/api/<collection>`**, so nothing clashes with Medusa's `/admin/*` routes or the storefront's own `/api/*` routes (a test checks that no collection slug equals a storefront `/api` route). On `admin.<domain>` Caddy sends `/cms*` and the Next.js files those pages load (`/_next/*`; Medusa's admin only uses `/app/*`) to `storefront-cms`, behind the same Cloudflare Access application and origin JWT check (#1220) as Medusa's admin. The shop host answers 404 for `/cms*` (as for `/admin*` and `/api*`), and `deploy.sh` smoke-tests both sides. There is no `cms.<domain>` host. GraphQL is off and not mounted. ADR 0003 has an "As built" note.

**Switches, all failing closed (`apps/storefront/src/payload/enabled.ts`):**
- `PAYLOAD_ENABLED=on` lets a process use Payload at all; `PAYLOAD_ADMIN=on` as well makes it serve `/cms` (only `storefront-cms`).
- The settings must be sound, or the CMS stays off and logs why once: `PAYLOAD_SECRET` at least 32 characters and not a `change-me` placeholder (unique per installation), `PAYLOAD_DATABASE_URL` set, `PAYLOAD_SERVER_URL` exactly `https://admin.<a client domain>` in production (empty or localhost in development).
- Each admin, API or server-function request must arrive with that host (`Host: admin.<domain>`; localhost in development) and must not carry `x-action-forwarded`.
- The CMS container answers nothing but `/cms*`, its healthcheck (`/api/health`, #1309) and Next's files: every other path is a 404 in its proxy, so shop pages and their server actions cannot be run through it.
- A staging installation (`DOMAIN=staging.<domain>`) may use `https://admin.staging.<domain>`: the check accepts `admin.` + a client domain or any subdomain of one, nothing else.
- Off = `/cms` and `/cms/api` answer a bare 404 and nothing connects to the `payload` database. Shop pages are unchanged either way (Payload's colour-scheme client hints are kept on `/cms` only: `Critical-CH` would make browsers load shop pages twice).

## 2. Admin access

- `admin.<domain>/cms` only, behind **Cloudflare Access** (the existing admin Access application on `admin.<domain>`; no new application) plus the origin JWT check (Caddy `forward_auth` to `access-verify`, applied to every request on that host before any route). Never on the public host.
- Writers must be in that Access policy, so they can also open the Medusa admin's login page (they still need a Medusa account to get in). If that is not wanted, a path-scoped Access application for `admin.<domain>/cms` with its own policy can come later (its AUD tag then goes into `CF_ACCESS_AUD`).
- Each admin keeps its own security headers: Caddy sets Medusa's policy on Medusa's paths only, and `/cms` and `/_next/*` keep the CMS app's own, stricter policy (the storefront's CSP: scripts, connections and frames only from itself and listed hosts, `frame-ancestors 'none'`). Both admins share one origin, so a script injected into either could call the other; separate policies keep each as strict as it can be.
- Session cookie `cms-token`: host-only on `admin.<domain>`, `HttpOnly`, `Secure`, `SameSite=Lax`; Payload always sets `Path=/`, and the name keeps it apart from Medusa's admin session (`connect.sid`). Rewriting it to `Path=/cms` in Caddy was considered and left out: on a shared origin a script can still call `/cms/api` with the cookie, so it would add no real isolation (a separate CMS origin would). `csrf: [PAYLOAD_SERVER_URL]`: cookie-authenticated requests from any other origin are treated as signed out (checked). No CORS is opened.
- Access is the second factor (ADR 0003 decision 10, launch stage). Payload adds: 8-hour sessions, lock after 5 failed logins for 15 minutes (only the owner can unlock), passwords of at least 12 characters, `noindex` on every admin page, no Gravatar.
- **First account:** on an empty CMS only `PAYLOAD_OWNER_EMAIL` can register, and it becomes the owner. Create it **before** anyone else is added to the Access policy. The last owner can be neither deleted nor demoted.
- Single sign-on from Medusa (ADR 0003 option B, #292) stays post-launch: until then CMS accounts are separate (email + password).

## 3. Production fit

| Topic | Plan |
|---|---|
| Compose | New service **`storefront-cms`** (profile `cms`): same image, `PAYLOAD_ENABLED=on`, `PAYLOAD_ADMIN=on`, `PAYLOAD_SERVER_URL=https://admin.${DOMAIN}`, `PAYLOAD_DATABASE_URL`, `PAYLOAD_SECRET`, `PAYLOAD_OWNER_EMAIL`, `PAYLOAD_S3_*`. It is on its **own network `cms`** with only Caddy and Postgres, so it cannot reach Medusa, Redis, Meilisearch or the shop container. Switched on with `COMPOSE_PROFILES=storefront,cms`. Without the profile, `admin.<domain>/cms` answers 502 and nothing else changes. The shop's `storefront` service has no Payload settings at all until phase 3. |
| Database | The separate database **`payload`** with its own login role, created by `infra/postgres/init-users.sh` on the first start (already there on Arvex). Not a schema in Medusa's DB (`schemaName` is still experimental). |
| Migrations | Committed in `apps/storefront/src/payload/migrations`. `storefront-cms` runs them through `prodMigrations` when Payload first initialises (at the container's start, #580), inside the standalone image, which has no Payload CLI. `deploy.sh` already takes a backup of `payload` before every deploy. Dev never uses Drizzle "push": one way to change the schema everywhere. If a migration fails, only the CMS is down; the shop does not read Payload until phase 3. |
| Backups | `infra/scripts/backup.sh` already dumps `medusa` **and** `payload` nightly and before each deploy (age-encrypted to R2); `restore.sh <env> payload …` restores it. Media files live in R2 (not in the dump). |
| Memory (8 GB VPS) | `storefront-cms` has its own `mem_limit` (default **1024m**, heap 640 MB; `STOREFRONT_CMS_MEM_LIMIT`, `STOREFRONT_CMS_HEAP_MB`), so the CMS cannot starve the shop (`storefront` stays at 1536m). sharp works on one image at a time with its cache off; images over 40 million pixels are refused before decoding; REST uploads over 10 MB are refused. That raises the 8 GB column of ADR 0006 §7 from ≈ 5.9 GB to ≈ 6.9 GB of limits (≈ 1.1 GB left for the OS and page cache), so check `free -m` on the host before switching on, and measure RSS during a 20-image upload (phase 1 exit check). Builds run in CI, never on the VPS. |
| Postgres connections | Payload's pool is capped at 5 (Postgres `max_connections` 60). |
| Media | R2, **a separate bucket for CMS images** (e.g. `<client>-cms-media`) with **its own Object Read & Write token** (`PAYLOAD_S3_*`). R2 tokens are per bucket, so the CMS can never overwrite product photos. Public URL on its own custom domain, e.g. `https://cms-media.<domain>` (`PAYLOAD_S3_FILE_URL`), which the shop's CSP (`img-src https://*.<domain>`) and `next/image` (`**.<domain>`) already allow. Every image is decoded and re-encoded at upload, which drops EXIF/GPS data. Local `apps/storefront/media/` in development only. JPEG, PNG, WebP, AVIF; sizes 400 / 800 / 1600 px; English alt text required. |
| Email | Payload has no mail transport yet. "Forgot password" is refused for now (Payload's console fallback would only log the recipient and subject, but the link could never arrive); the owner sets a new password from the staff list. Phase 1 wires Payload to the same SMTP/Brevo settings as Medusa when email goes live, and turns reset back on. |

## 4. Accounts and roles

Roles come from the one matrix, `packages/permissions/default-matrix.json`. A CMS account has one role key; the access functions read that role's `content.*` / `staff.manage` keys, so nothing is defined twice.

| Role (matrix key) | In the CMS |
|---|---|
| Owner (`owner`) | Everything, including adding and removing staff, changing roles and unlocking accounts. The **first account** must be `PAYLOAD_OWNER_EMAIL` and always becomes the owner. |
| Manager (`manager`), Content & SEO (`content_seo`) | Write, **publish**, unpublish, restore versions, delete; change authors and images. |
| Writer (`writer`) | Create articles, save drafts (autosave), add authors and upload images. **Cannot publish, unpublish, restore a version or change anything live**: an update without `draft: true` (a published article, an author, an image) is refused, so a writer's edit to a live article stays a draft until someone publishes it. The Publish button is not shown. |
| Support (read-only) (`support_readonly`) | Can sign in and read, including drafts. |
| Sales, Warehouse, Order manager, Accounts, Developer | No CMS account (the developer role stays off by default, as in Medusa). |

Everyone sees and edits only their own account (name, password); only `staff.manage` sees other accounts or changes a role. Medusa staff accounts are separate until SSO (#292): offboarding = remove in Medusa **and** in the CMS (one line in the offboarding checklist, #127).

**Audit.** Foundation: Payload keeps 50 versions per article (who changed what is visible as versions, restore is one click). Phase 2: an `afterChange` / `afterDelete` hook writes `cms.post.publish`, `cms.post.unpublish`, `cms.post.delete`, `cms.user.role` and similar to the Medusa audit log (`POST /admin/audit/ingest`, service token, `source: payload`, #292/#294) and stamps `lastEditedBy` on each version.

## 5. Content model

| Collection / global | Fields (summary) | Phase |
|---|---|---|
| **Posts** (#516) | title (EN/BN), slug (one for both languages), type (Buying guide, Comparison, Review, How-to, Tech news, Deals, Methodology), author (required to publish), Published date (stamped on first publish), **Updated** date (required to publish, set by the editor, the date readers see), cover image, short answer (EN/BN), body (Lexical, EN/BN), reading time (computed per language), FAQ (per language), related product handles, SEO title / description / share image (EN/BN) | 0 |
| **Authors** (#516) | name, slug, photo, role (EN/BN), bio (EN/BN), expertise tags, products tested / questions answered (manual), LinkedIn / YouTube / X (https only), "How we review" (EN/BN). Article count is computed on the author page. | 0 |
| **Media** | image + alt (EN required, BN optional), focal point, 3 sizes; made smaller to 2560 px and stored as WebP (no EXIF/GPS), max 52 megapixels (AVIF 13) and 30 MB | 0 |
| **Users** | email, password, name, role | 0 |
| Posts body blocks | **Product card** (Medusa product picker by handle/SKU; live price and stock read at render, never stored), comparison table, callout, FAQ accordion | 2 |
| **Pages** (#530) | title, slug, page type, "In short" bullets, sections, Last updated, SEO; seeded as empty drafts per client, never shared text | 4 |
| **Menus** global (#533) | main menu and footer columns, EN/BN labels, links validated against real routes | 5 |
| **FAQ / Help** | Help-centre questions per topic; or sections of Pages. Decide in phase 4 with the Help page (#513, Figma F-40/M34). | 4 |
| Home blocks (#145) | "Latest guides" teasers read Posts; the about/FAQ block reads Pages | 3 / 4 |

**Languages.** `en` (default) and `bn`, `fallback: false`: an empty Bangla field stays empty and is never filled with English (#580). One publish status for both languages (Payload's per-locale status is experimental). A published article whose Bangla title or body is empty shows the "not yet translated" state on `/bn`, is `noindex` there and stays out of the Bangla sitemap. Admin UI in English or বাংলা (`bn-BD`).

**Drafts, preview, schedule.** Drafts + autosave + 50 versions now. Preview (phase 2): a "Preview" button opens the storefront page in a new tab through a signed, short-lived Next.js draft-mode route (`no-store`, `noindex`); the in-admin iframe live preview is not used, because the shop's `frame-ancestors 'none'` stays. Scheduled publish (phase 3): Payload's jobs queue running in the storefront process (`autoRun` every minute); the schedule action must also be refused for writers (checked with the same publish rule).

**Slugs and redirects.** Slugs are Latin (`a-z0-9-`), unique, made from the English title, the same on `/bn`. When a published slug changes (phase 3), the old one is kept in `previousSlugs` and the article route answers a single 301 to the new URL; deleting a published article makes its URL 410 through the existing gone list or a redirect chosen by the editor.

## 6. Storefront

| Route | Page | Issue |
|---|---|---|
| `/guides`, `/bn/guides` | Listing with featured post, type chips (links, with counts), cards, `?page=n` self-canonical, empty state (no demo content) | #519 |
| `/guides/{slug}`, `/bn/guides/{slug}` | Article: type label, H1, author line, "Updated … · N min read", short answer, TOC (keyboard), body, products rail, FAQ, share, quick-quote CTA when the builder is on | #522 |
| `/author/{slug}`, `/bn/author/{slug}` | Author profile, stats, latest posts, "How we review" | #525 |
| Home | Three latest guides block, hidden when there are none | #145 |

- `guides` and `author` are new top-level folders in `app/[locale]`: they **must be added to `OWN_ROUTES`** in `src/lib/query-route.ts` (the test fails otherwise), so a product handle can never shadow them.
- Server-rendered, from `packages/ui` + tokens, Figma F-38/F-39/F-52 and M33. Bangla blocks carry `lang="bn"` (Hind Siliguri).
- **Database role (built, #586):** the shop container has its own **read-only** Postgres role `payload_shop` on the `payload` database (`infra/postgres/payload-shop.sql`: SELECT on a written list of tables), never the CMS's owner role, and joins no `cms` network. Its switch is `CMS_SHOP_DB_PASSWORD`, not `PAYLOAD_ENABLED` (`docs/runbooks/deploy.md`).
- **Reading:** a `src/lib/data/cms.ts` module calls the Local API with `overrideAccess: false`, `draft: false` and the page's locale, wrapped in `unstable_cache` with tags `cms:posts`, `cms:posts:{slug}`, `cms:authors:{slug}` (ADR 0006 §1). It returns `null` when `PAYLOAD_ENABLED` is off, so every CMS block hides and the routes 404.
- **Caching:** the article and author pages are ISR with `revalidate = 600` (the 10-minute safety net) and are revalidated by tag; the origin sends `s-maxage`, which the live Cloudflare rule "Shop pages (respect origin s-maxage)" honours. The clean `/guides` is ISR too; `/guides?page=2` or `?type=…` is rendered per request and marked `no-store` by the proxy's existing `hasPageQuery` rule (or, if #519 prefers cached pages, the chips become clean paths such as `/guides/comparison`).
- **Revalidation + purge (#586):** Posts / Authors / Media `afterChange` and `afterDelete` hooks call `revalidateTag(tag, { expire: 0 })` in-process for the doc, its listing and the home teasers, then purge the article URL, its `/bn` twin, `/guides`, `/bn/guides` and the author pages at Cloudflare by URL (≤ 100 per call; the storefront gets `CF_ZONE_ID` / `CF_PURGE_TOKEN` like the backend). Guarded by `context.disableRevalidate` for imports. An IndexNow ping for the changed URLs uses the existing key.
- **SEO:** canonical + hreflang via `pageAlternates()`; `Article` (headline, image, datePublished, **dateModified = Updated**, author → `Person` with the author URL, publisher → Organization) + `BreadcrumbList`; `Person` on the author page; checked by the existing JSON-LD tests. Sitemap: a `guides` child sitemap (and Bangla entries in `sitemaps/bn.xml` only for translated articles), `lastmod` = Updated. Drafts are never served publicly; preview responses are `noindex, no-store`; `/cms` is `noindex` and 404 on the shop host.
- **Rendering rich text:** only through Payload's own Lexical converter (JSX/HTML), never `dangerouslySetInnerHTML` of stored HTML; links are rendered only when they are `http(s)` or relative (no `javascript:`/`data:`).
- **Performance:** content pages ≤ 120 KB JS (ADR 0006 §6); rich text renders to plain server HTML (no editor JS on the shop); cover image through `next/image` with `sizes`, LCP preloaded.

## 7. Existing content (do not break live pages)

Info and policy pages (`about`, `contact`, `delivery`, `how-to-buy`, `warranty`, `privacy`, `terms`, `track-order`, `help`, `faq`, EN + BN) are **Markdown in `clients/<id>/content/*.md`**, inlined at build (`TN_CONTENT`), with `status: draft|approved|placeholder` driving noindex and the sitemap. They stay exactly as they are through phases 0–3.

Phase 4 moves them: an import script reads each client's Markdown and creates Pages documents with the same slug, sections, "In short", Last updated and status (approved → published, draft/placeholder → draft), run once per installation. The page routes read Payload first and fall back to the Markdown while a page is missing in Payload, so the switch is per page and reversible; the Markdown files are deleted only after both clients have been checked on the live sites. There is no existing blog content (no shared demo articles: seo-research §2.2).

## 8. Phased PRs

| # | PR | Size | Risk / check |
|---|---|---|---|
| 0 | **Foundation (#1303, this PR):** Payload 3.96 in the storefront image, served at `admin.<domain>/cms` by a separate `storefront-cms` container, fail-closed switches, Postgres + migrations, EN/BN, Users with matrix roles, Authors, Posts, Media (local / own R2 bucket), access and routing tests, Local API smoke; security review findings 1–8 | M | Build time and image size grow (Payload, Lexical, sharp, AWS SDK); off verified: no Payload init, same shop headers |
| 1 | **Enable on Arvex (infra, no code):** env file (§9), `COMPOSE_PROFILES=storefront,cms`, deploy; the owner signs in first with `PAYLOAD_OWNER_EMAIL`, then writers are added to Access; memory measured during uploads; email transport when Medusa's goes live (then password reset back on) | S | Needs the owner's go (§9); migrations run on the first `/cms` request after deploy |
| 2 | **Editor completeness:** preview route, product-card / comparison-table / callout blocks with Medusa picker, audit hook to Medusa, `lastEditedBy`, refuse raw-API unpublish by writers | M | Product picker must call Medusa from the CMS with a server key; audit service token |
| 3 | **Public pages:** `/guides`, `/guides/{slug}`, `/author/{slug}` (+ `/bn`), `OWN_ROUTES`, data layer with tags, revalidation + Cloudflare purge hooks, sitemap child, JSON-LD, home teasers (#145), scheduled publish, slug redirects | L (split: listing / article / author / hooks+sitemap) | Lighthouse ≥ 90 on article; e2e for both clients with the CMS off (blocks hidden) and on (seeded test DB in CI: a Postgres service in the e2e job) |
| 4 | **Pages + Help/FAQ (#530):** collection, Markdown import, Payload-first rendering with Markdown fallback, Merchant Center return-policy summary | M | Live policy pages: compare HTML before/after per page and client |
| 5 | **Menus global (#533)** and **admin theme (#589)** (client logo + primary colour from tokens, link back to Medusa admin; a "Content (CMS)" item in Medusa's admin menu pointing to `/cms`, shown only when the CMS is on) | S–M | Mega menu is on every page: purge-everything on publish (one call) |
| 6 | Post-launch: SSO from Medusa (#292), Payload 4 when stable | M | Spike first (ADR 0003) |

## 9. What the owner (or lead) needs to provide

1. **Go-ahead to switch the CMS on for Arvex** (phase 1), after the foundation is merged and released.
2. **Cloudflare Access:** no new application; `admin.<domain>/cms` is covered by the existing admin application and the origin check. Writers must be added to that policy, which also lets them open the Medusa admin's login page (they still need a Medusa account). Optional later: a path-scoped Access application for `admin.<domain>/cms` with its own policy (its AUD tag then goes into `CF_ACCESS_AUD`).
3. **Cloudflare tunnel (lead):** the `cms.<domain>` public hostname is no longer used; remove it from the tunnel (and from any Access application) when convenient. Caddy has no `cms.` site any more.
4. **R2: done by the owner (16 Dec)** for Arvex: bucket `arvex-cms-media`, public domain `cms-media.arvexit.com`, token scoped to that bucket and the server's IPv4. Still to check: the same "no sniffing, no scripts" transform rule as `media.` on the new domain. Env: `PAYLOAD_S3_BUCKET=arvex-cms-media`, `PAYLOAD_S3_FILE_URL=https://cms-media.arvexit.com`, plus the endpoint and that token.
5. **First accounts:** the owner's email for `PAYLOAD_OWNER_EMAIL` (the only address that can create the first CMS account; it signs in before anyone else is let through Access), then the first writers and Content & SEO staff (name, email, role).
6. **Real author profiles:** for each author, a photo, role, short bio and expertise (EN, and BN if wanted). Articles cannot be published without a real author.
7. **Env file and secrets (lead/devops)** in `/srv/<project>/.env`, then `COMPOSE_PROFILES=storefront,cms` and a deploy:
   - `PAYLOAD_SECRET`: 64 random hex characters (`openssl rand -hex 32`), unique to the installation, also in the vault (rotating it ends CMS sessions only). A placeholder or anything shorter than 32 keeps the CMS off.
   - `PAYLOAD_OWNER_EMAIL`
   - `PAYLOAD_S3_ENDPOINT`, `PAYLOAD_S3_BUCKET`, `PAYLOAD_S3_ACCESS_KEY_ID`, `PAYLOAD_S3_SECRET_ACCESS_KEY`, `PAYLOAD_S3_FILE_URL`
   - optional: `STOREFRONT_CMS_MEM_LIMIT` (default 1024m), `STOREFRONT_CMS_HEAP_MB` (default 640)
   - `PAYLOAD_SERVER_URL`, `PAYLOAD_ENABLED` and `PAYLOAD_ADMIN` are set by compose for `storefront-cms`; nothing to add.

**Staging run with real R2, before the CMS is switched on for any shop.** CI tries images against MinIO only.

- [ ] With all five `PAYLOAD_S3_*` values set: no `CMS image storage: …` line in `dc logs storefront-cms`, and no warning at the end of the deploy.
- [ ] In the admin: upload an image, crop it, duplicate it, delete it. The files appear in and disappear from the bucket; the public addresses work.
- [ ] Upload a 48 or 50 megapixel photo straight from a phone, and two at once. Both arrive, upright; `docker stats` stays under the container's limit.
- [ ] Deploy again: the images are still there.
- [ ] With a wrong `PAYLOAD_S3_SECRET_ACCESS_KEY` for a moment: deleting an image says "The image was not deleted. Try again later." and the image stays in the list, one at a time and with several ticked. With the right key again, deleting works.
- [ ] Crop an image that a published guide shows. The guide never shows a broken image, and about an hour later the old files are gone from the bucket.
- [ ] Take one image through every step of "Deleting an image for privacy or legal reasons" (`docs/runbooks/deploy.md`).
