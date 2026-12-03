# TMEBD 7-day launch plan (3–10 Dec 2026)

**Prepared:** 3 Dec 2026 by the product analyst for the lead. **Replaces:** `docs/sprints/S0-plan.md` (kept for reference).
**Basis:**
- `docs/HANDOFF.md` §2, "Owner decisions, 3 Dec 2026" (commit a8fd0d6);
- `docs/TECH-STACK.md` (as of 3 Dec), including the new **free and open-source only** rule and hosting "to be decided";
- `docs/WORKFLOW.md`;
- titles, milestones and labels of all 620 issues.

**Status:** proposal. No GitHub issue was edited. Machine-readable list: `docs/sprints/launch-issues.json`.

Day numbers: **Day 0 = Wed 3 Dec**, Day 1 = Thu 4, Day 2 = Fri 5, Day 3 = Sat 6, Day 4 = Sun 7, Day 5 = Mon 8, Day 6 = Tue 9 (QA/UAT + stock count), **Day 7 = Wed 10 (production deploy + DNS switch)**. Friday and Saturday (Days 2–3) are the weekend in Bangladesh. This matters for the client inputs due on Day 2.

## How the process fits into 7 days
- **Volume:** 250 issues are in the launch list (about 190 sub-issues and 60 epics/containers), many only in part. One PR per sub-issue would mean ~190 owner merges.
- **PR bundling:**
  - One PR per epic slice per day (for example "B-13 checkout: #205–#209 parts"), with `Closes` for each sub.
  - Target: **6–10 PRs a day**, ~45 in total.
  - The owner merges each one (the decision says every PR).
  - Reviewer and QA run inside the day, not at the end.
- **Parallelism:** at most **5 agents running at once**, counting the reviewer and QA. Builders hand over to `project-reviewer`/`qa-engineer` when a slice is done, and the freed slot is reused.
- **Branches:** `feat/<epic>-<slug>` from `main`, worktrees per agent, CI green before review (WORKFLOW §4–5).
- **Freeze:** **code freeze Day 5, 18:00**. Days 6–7 take only fixes for UAT findings that block go-live (`fix/` branches, same review).
- **Definition of done** stays (WORKFLOW §7), scoped for launch:
  - desktop and mobile;
  - EN and বাংলা for every shopper page;
  - builds for **tmebd and arvex** (build only; Arvex is not deployed);
  - keyboard and contrast checked on new components.

## Scope rules used to cut issues
- In: everything named in the owner's launch scope.
- Out:
  - online gateways, courier APIs, the Expected state, reviews/Q&A, compare, wishlist/alerts;
  - builders, installation pricing, theme switcher, blog;
  - promotions/coupons, returns/RMA, SMS/OTP, social login, B · Modern admin, Arvex rollout.
- "part:" marks the minimum slice of an issue that launch needs. The rest of that issue stays open for post-launch.
- Mobile is built from the generic frames (47:19611, M01–M44) with the TMEBD theme. Dark mode for shoppers is off.
- Hosting must be free or open-source (TECH-STACK rule): one server (Oracle Cloud Always Free ARM or a VPS, both in the client's account), Cloudflare free, R2 free tier. Images are built multi-arch.

## 1. Launch issue list

Columns: day = first build day. Agent = owner of the build. Part = minimum slice; blank = whole issue (as refined in `S0-plan.md` where it applies). Epics are listed as containers; they close once their launch subs close, with the rest re-milestoned to post-launch.


**Z-01 · #1 Owner decisions needed (from backlog drafting)**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|

**A-01 · #2 Monorepo, local dev and client config**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #3 | Repo: monorepo scaffold with workspaces | 0 | devops | part: pnpm + Turborepo, shared config; no remote cache |
| #4 | Repo: docker compose for local services | 0 | devops | part: postgres, redis, meilisearch, minio; no ERP profile in CI |
| #5 | Backend: Medusa v2 scaffold with BD region and showroom location | 1 | backend | part: scaffold, Redis modules, /health, first admin via user CLI; shared mode (worker split later) |
| #6 | Storefront: Next.js app scaffold wired to Medusa | 1 | storefront | part: app shell, env validation, client loader; merged with #130 |
| #7 | Clients: client.json schema and loader | 0 | devops | part: schema + tmebd and arvex files; contact values seed #367 only |
| #8 | Clients: export logo and web icon packs into clients folders | 2 | design-system | part: TMEBD web logo pack, favicons, apple-touch, OG image; Arvex files later |
| #9 | Repo: tests harness (unit, integration, e2e) | 1 | qa | part: Vitest + Playwright runners and one smoke each; no fixture seed |
| #10 | Repo: GitHub hygiene, templates and branch protection | 0 | devops | part: PR template, CONTRIBUTING, branch protection without required approvals |

**A-02 · #11 CI/CD pipeline and release process**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #12 | CI: typecheck, lint, unit tests and builds for both clients | 1 | devops | part: lint, typecheck, unit, builds tmebd + arvex |
| #13 | CI: Playwright end-to-end job | 5 | qa | part: run the #271 launch journeys in CI on PRs to main |
| #15 | Deploy: one-command deploy per client and environment | 2 | devops | part: one script: multi-arch images (amd64 + arm64), push, deploy to the TMEBD server, migrate, health check, keep previous images |

**A-03 · #18 Hosting, Cloudflare and media storage**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #19 | Hosting: staging VPS provisioned and hardened | 2 | devops | part: ONE server for TMEBD (free-only rule: Oracle Cloud Always Free ARM or a VPS; client account), used behind Cloudflare Access until go-live; absorbs #24 |
| #20 | Cloudflare: zone, DNS, SSL and cache rules per client | 2 | devops | part: zone in client account, DNS, Full (strict) SSL, cache bypass for cart/checkout/account/admin |
| #21 | Cloudflare: AI crawler, bot and staging protection settings | 2 | devops | part: pre-launch lock (Access on the whole site until Day 7), default bot settings |
| #22 | Media: R2 buckets and Medusa file provider | 2 | devops | part: media bucket + Medusa S3 provider + backups bucket |
| #23 | Cache: on-demand revalidation and Cloudflare purge on change | 4 | backend | part: on-demand revalidation for product price/stock and settings; Cloudflare purge on publish |
| #24 | Hosting: production VPS for TMEBD | 2 | devops | part: merged into #19 (the same server becomes production) |

**A-04 · #26 Backups, monitoring and logging**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #27 | Backups: daily encrypted database and config backups to R2 | 5 | devops | part: nightly encrypted pg_dump to R2; env file backed up separately |
| #28 | Backups: restore drill and runbook | 6 | devops | part: one restore test on a scratch DB before go-live |
| #29 | Monitoring: uptime checks and alerting | 5 | devops | part: uptime checks for storefront, API, admin; alert to owner + on-call |
| #30 | Monitoring: error tracking for storefront and backend | 5 | devops | part: free/open-source error tracking (e.g. self-hosted GlitchTip or a free tier) |
| #32 | Ops: incident runbook and launch-week on-call | 6 | devops | part: one-page incident runbook + launch-week on-call names |

**A-05 · #33 Security baseline**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #34 | Security: HTTP headers, CSP, CORS and cookies | 4 | devops | part: security headers, CORS, cookie flags |
| #35 | Security: pre-launch security review | 5 | security | part: focused review of auth, checkout (COD/pickup), admin roles, Access and secrets |

**A-06 · #37 Design tokens from Figma variables**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #38 | Tokens: export Figma variables to a versioned JSON source | 0 | design-system | part: export via use_figma; tmebd and arvex modes + Appearance |
| #39 | Tokens: build CSS variables and Tailwind preset | 0 | design-system | part: CSS vars + Tailwind preset; light only at launch (dark tokens kept) |
| #40 | Tokens: fonts for every theme including Bangla | 1 | design-system | part: Inter + Hind Siliguri (bn and ৳); self-hosted |
| #41 | Tokens: automated contrast check for all themes | 1 | design-system | part: contrast fixes in code tokens (lead call); automated check as a unit test |

**A-07 · #43 Shared UI component library (packages/ui)**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #44 | UI: package setup with Storybook and theme switcher | 1 | design-system | part: package + tsup build; Storybook later |
| #45 | UI: icon set as React components | 1 | design-system | part: icons used by launch pages only |
| #46 | UI: Button with variants, sizes and states | 1 | design-system |  |
| #47 | UI: form controls (Input, Checkbox, Radio, Toggle, Quantity Stepper) | 1 | design-system |  |
| #48 | UI: feedback components (Badge, Alert/Toast, Tooltip, Modal, Skeleton) | 2 | design-system | part: Badge, Toast, Modal, Skeleton |
| #49 | UI: navigation components (Tabs, Pagination, Breadcrumb, Rating) | 2 | design-system | part: Tabs, Pagination, Breadcrumb |
| #50 | UI: commerce primitives (Product Card, Skeleton card, Category Tile, Section Title) | 2 | design-system | part: Product Card with stock states, Category Tile, Section Title |
| #51 | UI: Logo component driven by client config | 1 | design-system |  |

**A-08 · #52 Internationalisation framework (EN and বাংলা)**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #53 | i18n: locale routing with /bn mirror and hreflang helper | 1 | storefront |  |
| #54 | i18n: message catalogues, extraction and CI check | 1 | localization |  |
| #55 | i18n: BDT, number and date formatting for EN and বাংলা | 1 | storefront | part: BDT + dates EN/bn; Bangla digits per owner answer (§6) |
| #56 | i18n: translatable product and category data in Medusa | 3 | backend | part: Bangla category names and attribute labels; product text falls back to English (owner to confirm) |

**A-09 · #57 One-time ERP catalogue import into Medusa (TMEBD)**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #58 | Data model: catalogue ADR (categories, brands, attributes, variants, locations) | 0 | architect | part: ADR 0008, short |
| #59 | Import: brand module and spec attribute schema in Medusa | 1 | backend | part: brand model, link, store/admin API (takes over #299 model) |
| #60 | Import: ERP extract to a normalised staging file | 0 | data |  |
| #61 | Import: ERP category to store category mapping | 0 | data |  |
| #62 | Import: merge researched content onto ERP rows | 0 | data |  |
| #63 | Import: slugs, SKUs and SEO fields | 0 | data | part: slug policy as in #1 default (category slugs win) |
| #64 | Import: idempotent Medusa import workflow | 1 | backend | part: includes cost price into #300's module (owner: cost imported) |
| #65 | Import: product photos to R2 and attach | 2 | data | part: local photos + downloaded manufacturer images hosted on R2 (owner accepted licence risk) |
| #66 | Import: launch-range gate and verification report | 2 | data |  |
| #67 | Import: final pre-launch refresh of prices and stock | 5 | data | part: price re-import on Day 5 evening; stock comes from the count (#80) |

**A-11 · #78 Stock count and go-live stock**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #79 | Stock: count sheet export and counting guide | 2 | data | part: count sheet by category for the launch range |
| #80 | Stock: physical count import and reconciliation | 6 | data |  |
| #81 | Stock: daily stock routine and low-stock alerts handover | 6 | data | part: one-page daily stock routine for staff |

**A-12 · #82 TMEBD client inputs, accounts and decisions**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #84 | Client input: Pathao and Steadfast merchant accounts and API keys | 2 | owner | part: courier portal accounts only (manual booking); API keys after launch |
| #85 | Client input: domain, DNS control and business email | 2 | owner |  |
| #86 | Client input: legal details (trade licence, TIN, BIN, DBID) | 2 | owner |  |
| #87 | Client input: named product data and stock owner | 0 | owner |  |
| #91 | Client input: company story, policies and FAQ answers | 2 | owner | part: policy texts + about/contact facts; FAQ answers optional |
| #94 | Client input: real stock count for every listed product | 6 | owner |  |
| #95 | Client input: Google, Bing and Meta accounts with vendor access | 7 | owner | part: Google account for Search Console (+GA4 if kept) |
| #96 | Decision: hosting provider and payment card | 2 | owner | part: client account and client card (owner decision) |
| #98 | Client input: UAT participation and sign-off | 6 | owner |  |

**A-13 · #99 TMEBD launch checklist and go-live**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #100 | Launch: UAT plan and test scripts | 5 | qa | part: UAT scripts for Day 6 (browse, search, order COD and pickup, account, /bn, admin order handling, demand) |
| #101 | Launch: load test on the production server | 5 | performance | part: short k6 smoke on the production server |
| #102 | Launch: quality gate audit (Lighthouse, accessibility, both clients) | 5 | performance | part: Lighthouse + axe on home, category, PDP, cart, checkout (tmebd; EN and bn) |
| #103 | Launch: admin training and staff guide | 5 | admin | part: short staff guide (orders, manual courier, pickup, stock, demand), EN + বাংলা summary |
| #104 | Launch: production cut-over runbook and DNS switch | 6 | devops | part: cut-over runbook, TTL lowered Day 6, switch Day 7, old dummy site retired, mail records kept |
| #106 | Launch: public launch go/no-go | 6 | owner |  |
| #107 | Launch: hypercare and stabilisation review | 7 | devops | part: first 7 days |

**A-15 · #119 Access and ownership per client installation**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #120 | Access: account ownership register template and process | 2 | security | part: one-page register template |
| #121 | Client input: TMEBD account ownership register | 2 | owner | part: filled register for the accounts used at launch |
| #123 | Access: server access with named users, SSH keys and private admin ports | 2 | devops |  |
| #124 | Access: secrets per installation in an encrypted store with rotation | 2 | devops | part: boot secrets only (owner decision) |
| #125 | Access: admin URL protection (subdomain, Cloudflare Access or IP allow-list, rate limits) | 2 | devops | part: Cloudflare Access on admin host, Payload path and /admin/* on API host |

**B-01 · #129 Storefront shell: header, footer, navigation and mega menu**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #130 | Storefront: Medusa store API client, region and data layer | 1 | storefront | part: merged with #6; ISR + tags |
| #131 | Header: desktop header v2 with sticky compact state | 2 | storefront |  |
| #132 | Navigation: category mega menu (desktop hover) | 2 | storefront |  |
| #133 | Navigation: mobile header, menu drawer and bottom bar | 2 | storefront | part: mobile from generic frames 47:19611 with TMEBD theme |
| #134 | Footer: desktop and mobile footer with legal and trust row | 2 | storefront |  |

**B-02 · #136 Home page with hero A/B/C and dynamic hero**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #137 | Home: hero A, split slider with side banners | 3 | storefront | part: hero A only, slides from Payload |
| #140 | Home: category grid, trust strip and promo banners | 3 | storefront |  |
| #143 | Home: shop by place, shop by need and tabbed product rows | 3 | storefront | part: tabbed product rows only |

**B-03 · #146 Category listing pages**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #147 | Category: page template, intro, chips and breadcrumb | 2 | storefront |  |
| #148 | Category: toolbar, sorting, page size and grid/list view | 2 | storefront |  |
| #149 | Category: product card component with stock states | 2 | storefront |  |
| #150 | Category: pagination with self-canonical pages | 2 | storefront |  |
| #153 | Category: tablet and mobile layouts | 3 | storefront |  |

**B-04 · #154 Filters and faceted navigation**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #155 | Filters: facet API and category-specific spec groups | 2 | backend | part: facets from attribute values of launch categories |
| #156 | Filters: desktop sidebar with all states | 3 | storefront |  |
| #157 | Filters: applied chips, Clear all, empty and loading states | 3 | storefront |  |
| #158 | Filters: mobile filter bottom sheet with all spec groups | 3 | storefront |  |
| #159 | SEO: filter URL indexing rules and whitelisted landing pages | 3 | storefront | part: filter URLs noindex + canonical to the category; no whitelist pages |

**B-05 · #160 Search with Meilisearch**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #161 | Search: Meilisearch product index and sync from Medusa | 2 | backend |  |
| #162 | Search: autocomplete dropdown | 3 | storefront |  |
| #163 | Search: results page with category facets and sort | 3 | storefront |  |

**B-07 · #168 Product detail page (PDP)**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #169 | PDP: gallery with zoom, video and 360 slot | 3 | storefront | part: gallery + zoom; no video/360 |
| #170 | PDP: title block, key features and buy box | 3 | storefront |  |
| #171 | PDP: delivery options and outlet stock panel | 3 | storefront | part: home delivery (COD) + showroom pickup, one showroom |
| #172 | PDP: tabs for specification, description and our take | 3 | storefront | part: specification + description tabs |
| #176 | PDP: sticky buy bar on scroll and mobile sticky CTA | 3 | storefront | part: mobile sticky CTA |
| #178 | SEO: Product and Offer JSON-LD and head tags | 3 | storefront |  |
| #180 | PDP: tablet and full-length mobile layouts | 3 | storefront |  |

**B-08 · #181 Stock states: notify me, request this product, similar in stock**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #182 | Stock: stock state service and Expected date | 2 | backend | part: In stock / Low / Out of stock; no Expected (owner) |
| #183 | Stock: listing rules (in-stock first, never hidden, no OOS discount badge) | 3 | backend |  |
| #184 | Stock: out-of-stock PDP with similar in-stock products | 3 | storefront |  |
| #185 | Stock: notify me (signed in and guest) with back-in-stock sending | 3 | storefront | part: email only (no WhatsApp/SMS) |
| #186 | Stock: request this product modal | 3 | storefront |  |
| #187 | Stock: shared interaction states (toast, success, errors, empty, loading) | 3 | storefront |  |

**B-12 · #198 Cart and cart drawer**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #199 | Cart: Medusa cart API wiring, cookie and guest merge | 3 | backend |  |
| #200 | Cart: add-to-cart drawer | 4 | storefront |  |
| #201 | Cart: full cart page with summary, coupon, gift voucher and points tabs | 4 | storefront | part: summary only; no coupon, voucher or points tabs |
| #202 | Cart: empty state | 4 | storefront |  |

**B-13 · #204 Checkout UI**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #205 | Checkout: page layout, minimal header and slim footer | 4 | storefront |  |
| #206 | Checkout: contact and delivery address with BD address cascade | 4 | storefront |  |
| #207 | Checkout: delivery method with dates, express and store pickup | 4 | storefront | part: standard delivery (fees by zone) + store pickup; no dates/express |
| #208 | Checkout: grouped payment method step | 4 | storefront | part: COD + pay at showroom only |
| #209 | Checkout: order summary, note, terms and place order | 4 | storefront |  |

**B-14 · #212 Customer accounts: register, login, social login, password reset**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #213 | Auth: phone-unique customer identity in Medusa | 3 | backend |  |
| #214 | Auth: register page | 4 | storefront |  |
| #215 | Auth: login page | 4 | storefront | part: phone or email + password |
| #216 | Auth: forgot password by email link | 4 | storefront |  |

**B-15 · #219 Customer account dashboard and pages**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #220 | Account: dashboard | 4 | storefront | part: simple dashboard |
| #221 | Account: my orders list | 4 | storefront |  |
| #222 | Account: address book | 4 | storefront |  |
| #223 | Account: profile and security | 4 | storefront | part: profile + change password |
| #224 | Account: tablet and mobile account navigation | 4 | storefront |  |

**B-16 · #231 Order confirmation and payment status pages**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #233 | Order: order success page | 4 | storefront |  |
| #234 | Order: cash on delivery confirmation page | 4 | storefront | part: COD/pickup confirmation text on the success page |

**B-17 · #237 Order detail and public parcel tracking page**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #238 | Tracking: account order detail with shipment timeline | 4 | storefront | part: status timeline + courier name + tracking number + courier link (manual) |
| #239 | Tracking: guest track order lookup | 4 | storefront | part: guest lookup by order number + phone |

**B-19 · #245 Content and info pages (locator, showroom, about, contact, help, policies, blog, author, EMI, corporate)**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #248 | About Us and Contact Us pages | 4 | storefront |  |
| #249 | Help Center and FAQ page | 4 | storefront | part: FAQ page from Payload |
| #250 | Policy page template (terms, privacy, returns, refund, warranty, delivery, payment, EMI, points, cookie) | 4 | storefront | part: launch policies only (terms, privacy, returns/refund, warranty, delivery, payment) |

**B-20 · #256 Bangla storefront (/bn mirror)**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #257 | Bangla: UI string catalogue for all storefront pages | 3 | localization |  |
| #258 | Bangla: head tags, hreflang and bn sitemaps | 5 | storefront |  |

**B-21 · #259 Technical SEO platform for storefront page types**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #260 | SEO: SSR, static generation and on-demand revalidation | 2 | storefront |  |
| #261 | SEO: URL rules, trailing slash and 301 redirect middleware | 2 | storefront |  |
| #262 | SEO: head tag templates, canonical, Open Graph and Twitter | 3 | storefront |  |
| #263 | SEO: Organization, WebSite and BreadcrumbList schema | 3 | storefront |  |
| #264 | SEO: XML sitemaps index with lastmod | 5 | backend | part: products, categories, pages; EN + bn |

**B-22 · #267 Storefront error pages, consent and launch hardening**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #268 | Errors: 404, 500 and maintenance pages | 5 | storefront | part: 404 and 500; maintenance page for cut-over |
| #271 | QA: Playwright end-to-end journeys for both clients | 5 | qa | part: launch journeys, tmebd, desktop + mobile, EN + bn |
| #272 | QA: accessibility and sample-content audit before launch | 5 | qa |  |

**C-01 · #274 Admin: Medusa admin setup and store configuration**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #275 | Admin setup: store, BDT region, tax and sales channels seed | 1 | backend | part: VAT rate configurable (see new issue) |
| #276 | Admin setup: stock locations for showroom and warehouse | 1 | backend | part: one showroom, pickup point on |
| #277 | Admin setup: admin domain, branding and staff invites | 2 | devops | part: admin.tmebd.com behind Access; invites by copied link until email works |
| #278 | Admin setup: extension scaffold and shared admin UI kit | 3 | admin | part: folder, fetch client, money helper |

**C-02 · #280 Admin and access: staff accounts, roles, permissions and audit log**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #281 | Access: permission keys and role matrix as code | 2 | backend | part: 10 roles (owner decision): adds Order manager, Content & SEO, Writer |
| #282 | Access: rbac module and seeded default roles | 2 | backend |  |
| #284 | Access: permission enforcement middleware on admin APIs | 3 | backend | part: map the core routes the 10 roles touch; deny by default |
| #285 | Access: field-level rules for cost price, margin and customer export | 3 | backend | part: cost/margin hidden from roles without cost.view; export blocked |
| #286 | Access: staff invite by email or phone with role pick and preview | 4 | admin | part: invite with role pick (email) |
| #290 | Access: offboarding (disable user and revoke sessions) | 4 | admin | part: disable user ends sessions |
| #292 | Access: same roles in Payload admin for content | 4 | backend | part: Payload access for Content & SEO and Writer |
| #294 | Audit log: append-only module and capture of changes | 3 | backend | part: price, stock, settings, role changes; no screen yet |
| #296 | Access: matrix-driven tests for every default role | 3 | backend | part: one test per role per module |

**C-03 · #297 Admin Catalogue: products, brands, cost price and content fields**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #298 | Catalogue: verify Medusa product admin for the imported catalogue | 3 | admin |  |
| #299 | Catalogue: brand module, product link and Brands admin page | 3 | admin | part: Brands admin page only (model in #59) |
| #300 | Catalogue: cost price and margin module (role-protected) | 1 | backend | part: cost module + read gated by role |

**C-04 · #307 Admin Categories: tree, filter attributes and indexable filter pages**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #308 | Categories: verify Medusa category tree with the imported categories | 3 | admin |  |
| #310 | Categories: filter attribute definitions per category | 2 | backend | part: attribute definitions for launch categories |

**C-05 · #312 Admin Inventory: stock per location, thresholds, transfers and expected restock**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #313 | Inventory: verify Medusa inventory and reservations | 2 | backend |  |
| #314 | Inventory: stock state thresholds and discontinued flag | 2 | backend | part: Low threshold; discontinued flag |
| #318 | Inventory: bulk stock count entry (CSV) | 4 | admin | part: CSV stock count import used on Day 6 |

**C-06 · #320 Admin Demand: notify-me list, product requests and out-of-stock settings**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #321 | Demand: module for stock alerts and product requests | 2 | backend |  |
| #322 | Demand: admin board with KPIs and table | 3 | admin |  |
| #323 | Demand: out-of-stock settings | 3 | admin | part: minimum settings |
| #324 | Demand: when-stock-arrives workflow | 3 | backend | part: email watchers when stock arrives |

**C-08 · #328 Admin Home hero: layouts, slides and rotation rules**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #329 | Home hero: Payload collection and global for slides and rules | 3 | admin | part: slides in Payload; no rules |

**C-09 · #332 Admin Customers: customer list, detail and phone rules**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #333 | Customers: verify Medusa customer admin and phone search | 4 | admin |  |

**C-11 · #340 Admin Orders: processing, notes and invoices**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #341 | Orders: verify Medusa order flow and map store statuses | 4 | backend | part: statuses for COD, pickup, manual courier |
| #342 | Orders: order queue route with BD filters and bulk actions | 4 | admin | part: queue with BD filters |
| #343 | Orders: internal notes widget | 4 | admin |  |
| #345 | Orders: invoice PDF with legal details and Bangla | 4 | admin | part: simple invoice PDF with legal details (EN) |

**C-15 · #366 Admin Settings: business and legal details, notification templates and customer accounts**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #367 | Settings: business, contact and legal details (single source for the whole site) | 2 | backend |  |

**C-16 · #370 Admin hardening and staff handover**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #371 | Admin hardening: security review of admin APIs and extensions | 5 | security | part: with #35 |
| #372 | Admin hardening: end-to-end tests of staff workflows | 5 | qa | part: order handling, stock edit, demand board per role |

**D-01 · #429 Integrations: connector framework and Apps hub**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #432 | Integrations: encrypted connector settings module | 3 | integrations | part: encrypted settings store; first user = email provider key |

**D-04 · #462 Couriers: booking, tracking feed and shipments admin**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #502 | Couriers: delivery zones, fees and delivery options for checkout | 3 | integrations | part: inside/outside Dhaka flat fees + pickup free |

**D-08 · #511 SEO Center: templates, redirects, robots and IndexNow**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #520 | SEO Center: robots.txt generator and AI-bot switches | 5 | backend | part: robots.txt per environment (pre-launch disallow, launch allow) |

**D-10 · #535 Launch SEO and off-site setup for TMEBD**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #538 | Launch SEO: Search Console, Bing Webmaster and GA4 accounts | 7 | owner |  |
| #547 | Launch SEO: pre-launch staging crawl and validation | 5 | qa | part: crawl of the production server before go-live |
| #550 | Launch SEO: launch-day submission checklist | 7 | owner |  |

**D-12 · #574 Payload CMS foundation inside the storefront**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #577 | CMS: install Payload in apps/storefront | 2 | storefront |  |
| #580 | CMS: localisation EN/বাংলা and content workflow | 2 | storefront |  |
| #583 | CMS: media on R2 with image pipeline | 2 | storefront |  |
| #586 | CMS: on-demand revalidation and publish hooks | 3 | storefront |  |

**D-02 · #491 Payments: configurable gateways and checkout payment step**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #494 | Payments: gateway settings, display rules and eligible-methods API | 3 | integrations | part: method settings + eligible methods API for COD and pickup |
| #509 | Payments: Cash on delivery method and rules | 3 | integrations |  |
| #512 | Payments: checkout payment-step logic and return flow | 4 | integrations | part: no gateway branch |
| #524 | Payments: pay at showroom method | 3 | integrations |  |

**D-07 · #546 Analytics: GA4, GTM, Meta Pixel and Conversions API**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #549 | Analytics: GA4 and GTM per client | 5 | integrations | part: GA4 page views only (if owner keeps it) |

**D-05 · #484 Notifications: email, WhatsApp and message templates**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #487 | Notifications: transactional email provider and base templates | 3 | integrations | part: order placed, ready for pickup, shipped (with tracking no.), delivered, cancelled; SPF/DKIM |
| #490 | Notifications: template and channel settings in admin | 4 | integrations | part: sender and on/off per message |
| #496 | Notifications: stock alert and request delivery | 4 | integrations | part: email only |

**D-13 · #513 Content: blog, guides, authors, FAQ, pages and menus**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #527 | Content: help center and FAQ | 4 | storefront | part: FAQ only |
| #530 | Content: Pages collection for policies and info pages | 3 | storefront |  |
| #533 | Content: menus global (mega menu and footer) | 4 | storefront | part: footer menu |

**D-14 · #537 Bangla: /bn routing and localised content delivery**

| # | Title | Day | Agent | Part |
|---|---|---|---|---|
| #539 | Bangla: translation availability and hreflang data | 4 | localization |  |

## 2. New issues needed

These have no existing issue. Bodies follow the issue template (Summary · Figma · Spec · Details · Acceptance criteria · Dependencies · Out of scope). Two of the lead's examples already exist and are **not** duplicated: DNS cut-over = **#104** (part), stock-count import = **#80 + #318**, wrapped by N6 for Day 6.


### N1 · Orders: manual courier booking with tracking number (launch)
Day 4 · agent integrations · labels `area:admin`, `area:backend`, `priority:p0`, `type:feature`, `client:tmebd`

#### Summary
Staff book the parcel on the courier's own portal and paste the courier name and tracking number into the order. The customer sees them in the order page and the shipped email. Courier APIs (D-04) come after launch.
#### Figma
- none (no new frame; uses existing launch frames)
#### Spec
- docs/HANDOFF.md §2 owner decisions 3 Dec (couriers: manual booking); D-04 #462 for the later API work
#### Details
- Use Medusa's fulfilment: create fulfilment, add tracking number and tracking URL; courier name from a fixed list in settings (Pathao, Steadfast, RedX, Paperfly, eCourier, Sundarban, Other).
- Tracking URL built from a per-courier URL pattern in settings; 'Other' takes a free URL.
- Marking shipped sends the 'shipped' email (#487) with courier and tracking number.
- Permission: orders.fulfil (Order manager, Warehouse/Stock, Manager, Owner).
#### Acceptance criteria
- [ ] Given a paid-or-COD order, when Order manager adds courier Pathao and tracking number, then the order shows both and the customer order page (#238) shows a working link
- [ ] Saving without a tracking number is refused with a clear message
- [ ] Sales/Showroom gets 403 on the fulfil action
- [ ] Editing the tracking number is audited (#294) and re-sends no email unless staff tick 'notify'
- [ ] Works in EN and বাংলা on the customer side
#### Dependencies
- #341
- #487
- #238
- #294
#### Out of scope
- Courier APIs, labels, COD reconciliation (D-04, post-launch)


### N2 · Checkout: launch payment set-up (COD + pay at showroom only)
Day 3 · agent integrations · labels `area:integration`, `area:backend`, `area:storefront`, `priority:p0`, `type:feature`

#### Summary
Launch checkout offers exactly two methods: Cash on Delivery for home delivery and Pay at showroom for store pickup. Online gateways stay off and hidden until built after launch.
#### Figma
- none (no new frame; uses existing launch frames)
#### Spec
- docs/HANDOFF.md §2 owner decisions 3 Dec (payments); D-02 #491, #509, #524
#### Details
- Register Medusa system/manual payment providers for COD and pay-at-showroom; region bd enabled for both.
- Rule: delivery → COD only; store pickup → pay at showroom (and COD hidden). COD limit per owner answer (§6), default none.
- Order stays 'awaiting payment' until staff mark it paid on delivery or at the counter.
- No gateway code paths are reachable; gateway entries do not appear in the payment step.
#### Acceptance criteria
- [ ] Given home delivery, when the shopper reaches payment, then only COD is shown
- [ ] Given store pickup, then only Pay at showroom is shown
- [ ] Placing an order with either method creates an order with payment status 'awaiting' (integration test)
- [ ] Staff can mark payment captured in admin; the action is audited
- [ ] Works in EN and বাংলা; builds for tmebd and arvex
#### Dependencies
- #494
- #509
- #524
- #207
- #208
#### Out of scope
- bKash, Nagad, SSLCOMMERZ, EMI (post-launch)


### N3 · Content: launch info and policy pages in EN and বাংলা
Day 3 · agent localization · labels `area:cms`, `area:storefront`, `priority:p0`, `type:feature`, `client:tmebd`

#### Summary
Write and publish the pages a live shop needs on day one, in English and Bangla, from TMEBD's texts: About, Contact, FAQ, Terms, Privacy, Returns & refund, Warranty, Delivery, Payment (COD + pay at showroom), Store pickup.
#### Figma
- none (no new frame; uses existing launch frames)
#### Spec
- #91 (client texts), #250 policy template, #530 Pages collection, docs/HANDOFF.md §1 (real contact details)
#### Details
- Source text from TMEBD (#91, due 5 Dec). Where TMEBD sends nothing, draft from the decisions (COD, pickup, manual courier, no on-order sales) and mark 'needs TMEBD approval'.
- Bangla by the localization specialist; ৳ and numbers per #55.
- Contact details come from Business settings (#367), never typed into page text.
#### Acceptance criteria
- [ ] All 10 pages exist in Payload in EN and বাংলা and render on /… and /bn/…
- [ ] TMEBD approves each page in UAT (Day 6); unapproved pages block go-live
- [ ] No page mentions online payment, EMI, installation booking or Expected stock
- [ ] Footer links to every page (#134/#533)
#### Dependencies
- #91
- #530
- #250
- #367
#### Out of scope
- Blog, guides, author pages (post-launch)


### N4 · Settings: configurable VAT rate and tax-inclusive prices
Day 1 · agent backend · labels `area:backend`, `area:admin`, `priority:p0`, `type:feature`

#### Summary
TMEBD's VAT status is unknown, so the VAT rate and whether prices include VAT are settings in admin, seeded to 0% and prices-include-tax.
#### Figma
- none (no new frame; uses existing launch frames)
#### Spec
- docs/HANDOFF.md §2 owner decisions 3 Dec (VAT configurable); #275
#### Details
- Use Medusa tax region bd and price preferences (tax-inclusive) — verify on the pinned version.
- Changing the rate is limited to Owner and Accounts and is audited.
- Storefront and invoice show 'VAT included' text only when the rate > 0.
#### Acceptance criteria
- [ ] Seed gives rate 0% and tax-inclusive prices for tmebd and arvex
- [ ] Given the Owner sets 7.5%, when a cart is priced, then the displayed price is unchanged and the invoice shows the VAT part (integration test)
- [ ] Sales/Showroom gets 403 on the tax settings
- [ ] The change appears in the audit log
#### Dependencies
- #275
- #294
- #345
#### Out of scope
- Mushak/VAT returns (post-launch, #602)


### N5 · Launch: pre-launch lock and go-live switch on the production server
Day 5 · agent devops · labels `area:infra`, `priority:p0`, `type:chore`, `client:tmebd`

#### Summary
The single TMEBD server is used for UAT behind Cloudflare Access (whole site) and robots 'disallow'; on Day 7 the lock is removed from the storefront, robots opens, and the admin keeps Access.
#### Figma
- none (no new frame; uses existing launch frames)
#### Spec
- #19, #21, #104, #125, #520
#### Details
- Lock: Access policy on www/api for the team + TMEBD testers; admin always behind Access.
- Unlock steps are part of the #104 runbook, with a 5-minute rollback (re-apply lock).
- Test data (orders, customers from UAT) wiped before unlock; catalogue and stock kept.
#### Acceptance criteria
- [ ] Before unlock, an anonymous request to the storefront gets the Access challenge and robots.txt disallows all
- [ ] After unlock, the storefront is public, robots.txt allows crawling and points to the sitemap, the admin still challenges
- [ ] UAT orders and customers are gone after the wipe script; products, prices and stock are unchanged (counts compared)
#### Dependencies
- #19
- #21
- #104
- #125
- #520
#### Out of scope
- A separate staging server (post-launch)


### N6 · Stock: go-live stock count import and reconciliation (Day 6)
Day 6 · agent data · labels `area:data`, `area:admin`, `priority:p0`, `type:chore`, `client:tmebd`

#### Summary
Load TMEBD's physical count (due 9 Dec) into the showroom location for every launch product, replacing the unreliable ERP opening stock, with a reconciliation report signed off by the TMEBD stock owner.
#### Figma
- none (no new frame; uses existing launch frames)
#### Spec
- #80, #94, #318; docs/HANDOFF.md §5 (ERP opening stock unreliable)
#### Details
- Count sheet from #79; import via #318 CSV (sku, counted qty).
- Products not counted are set to 0 (out of stock, Notify me shown), not hidden.
- Report: counted vs ERP, missing SKUs, unknown SKUs.
#### Acceptance criteria
- [ ] Every launch-range product has a counted quantity or is 0 with a report line
- [ ] Unknown SKUs in the sheet are listed, not created
- [ ] Re-running the same sheet changes nothing
- [ ] TMEBD stock owner (#87) signs the report before go/no-go (#106)
#### Dependencies
- #79
- #80
- #94
- #318
#### Out of scope
- Daily stock routine beyond the handover note (#81)

## 3. Day-by-day plan (3–10 Dec)

At most 5 agents run at any moment. In every column, the reviewer (`project-reviewer`) and QA take a slot when a builder finishes a slice. "Done check" is the end-of-day gate the lead runs. If it fails, apply the cut line (§7) before the next day starts.

### Critical path
1. **Hosting:** client hosting account + card (#96, Day 2 morning) → server + Cloudflare (#19, #20) → R2 (#22) → photos (#65) and the import on the server (#64) → UAT on Day 6.
2. **Catalogue:** #5 → #275/#276/N4 → #59 → #64 (local import, Day 1) → #161 search, #155 facets → B-04/B-05 pages → B-07 PDP.
3. **Ordering:** #213 phone identity → #199 cart → N2 payment set-up → B-13 checkout → #341 + N1 order handling → #487 emails → #271 e2e (Day 5).
4. **Go-live:** DNS control (#85) → #20 → #125/#277 Access → N5 lock → #104 switch on Day 7.
5. **Merges:** the owner's merges run every day. A slice that is not merged by 20:00 blocks the next day's dependants.

### Day 0 · Wed 3 Dec (today, evening)
| Slot | Agent | Work |
|---|---|---|
| 1 | devops-engineer | #3, #4, #7, #10 (repo skeleton, compose, client.json, PR template + branch protection) |
| 2 | design-system-engineer | #38, #39 (token JSON via use_figma, CSS vars + Tailwind preset) |
| 3 | data-engineer | #60, #61, #62, #63 (ERP extract, category map, research merge, slugs). Local scripts with unit tests. |
| 4 | solution-architect | ADR 0008 (#58), `environments.md` (server shape under the free-only rule, Payload admin path, deploy command name) |
| 5 | product-analyst | this plan; the 10-role matrix rows for Order manager, Content & SEO and Writer (#281 part), from HANDOFF |

Owner: send the client-input request to TMEBD (§6), answer the Day 1 questions, choose the hosting option.
**Done check:** the skeleton PR is open with CI running. Token JSON exists. `erp_snapshot.json` and `catalogue_merged.json` are generated locally with counts.

### Day 1 · Thu 4 Dec
| Slot | Agent | Work |
|---|---|---|
| 1 | devops-engineer | #11/#12 CI (both client builds), #9 part (runners) |
| 2 | backend-engineer | #5, #275, #276, **N4** VAT, #300 part, #59, #64 (first local import) |
| 3 | storefront-engineer | #6 + #130, #52, #53, #55 (app shell, data layer, /bn routing, BDT formatting) |
| 4 | design-system-engineer | #40, #41, #43–#47, #51 (fonts, contrast fixes, icons, buttons, inputs, logo) |
| 5 | data-engineer → project-reviewer | data: finish #61–#63 review with the TMEBD data owner (#87); then the reviewer reviews the Day 0/1 PRs |

Depends on: Day 0 skeleton merged by morning.
**Done check:** `pnpm dev` runs backend + storefront locally. The seed gives region BD, BDT, one showroom, VAT 0% and prices include VAT. A local import loads the launch range with categories and brands. A product renders at `/` and `/bn`. CI is green for tmebd and arvex.

### Day 2 · Fri 5 Dec (client inputs due)
| Slot | Agent | Work |
|---|---|---|
| 1 | devops-engineer | #19 (+#24), #20, #21, #22, #123, #124, #125, #277, #15 (server under the pre-launch lock, R2, Access on admin and Payload, deploy script, multi-arch images) |
| 2 | backend-engineer | #281 (10 roles), #282, #313, #314, #182 (no Expected), #321, #310, #155, #161, #367 |
| 3 | storefront-engineer | #574/#577/#580/#583 (Payload in the storefront, EN/bn), #129–#134 shell, #146–#150 category, #259–#261 |
| 4 | design-system-engineer | #48, #49, #50 (Product Card with stock states), #8 part (TMEBD logo pack) |
| 5 | data-engineer | #65 (photos to R2, after #22), #66 (launch-range report), #79 (count sheet) |

Depends on: TMEBD's hosting account + card and DNS access by **12:00**. If they are late, devops builds on a temporary server in our name. TMEBD pays nothing for it, and it moves to the client's account on Day 6 (owner to approve, R2).
**Done check:** the server is live behind Access with the full imported catalogue and photos. 10 roles are seeded. The category page shows real products. Payload admin opens behind Access. The launch-range report has been sent to the owner.

### Day 3 · Sat 6 Dec
| Slot | Agent | Work |
|---|---|---|
| 1 | backend-engineer | #284, #285, #294 part, #296, #56 part, #181, #183, #324, #160, #199, #212, #213 |
| 2 | storefront-engineer | #136/#137/#140/#143 home, #153–#159 filters, #162/#163 search, #168–#180 PDP parts, #184–#187 stock states UI, #262/#263 |
| 3 | admin-engineer | #278, #297–#299, #307, #308, #312, #320, #322, #323, #328, #329 (Demand board, catalogue checks, hero slides) |
| 4 | integrations-engineer | #429/#432 encrypted settings, **N2** (#491/#494/#509/#524), #462/#502 delivery fees, #484/#487 order emails (SPF/DKIM) |
| 5 | localization-specialist | #54, #256, #257, #537 (Bangla UI strings for all launch pages), **N3** drafts |

**Done check:**
- home, category with filters, search and PDP work in EN and বাংলা on the server;
- Notify me and Request this product reach the Demand board;
- the payment methods API returns COD for delivery and showroom payment for pickup;
- role tests are green (each of the 10 roles: one allowed and one denied action per module);
- a Sales/Showroom user sees no cost price.

### Day 4 · Sun 7 Dec
| Slot | Agent | Work |
|---|---|---|
| 1 | storefront-engineer | #198–#202 cart, #204–#209 checkout, #214–#216 auth, #219–#224 account, #231/#233/#234, #237–#239, #245/#248–#250, #513/#527/#530/#533 |
| 2 | integrations-engineer | **N1** manual courier + tracking number, #490, #496, #512 |
| 3 | admin-engineer | #340, #342, #343, #345, #332/#333, #286, #290, #318 |
| 4 | backend-engineer | #341 (order statuses COD/pickup/manual courier), #23, #292, #264 |
| 5 | localization-specialist → reviewer/QA | **N3** in বাংলা, #539, Bangla for checkout and account; then review slots |

**Done check:** a shopper can register by phone, place a COD order and a pickup order in EN and in বাংলা on mobile and desktop. Staff can mark an order shipped with a courier and tracking number. The shopper gets the shipped email and sees the tracking link. All 10 info/policy pages exist in EN, with বাংলা drafts.

### Day 5 · Mon 8 Dec (code freeze 18:00)
| Slot | Agent | Work |
|---|---|---|
| 1 | storefront-engineer | #258 (bn head tags, sitemaps), #267/#268, fixes from QA |
| 2 | qa-engineer | #271, #272, #13, #372, #547, #100 (UAT scripts for Day 6) |
| 3 | security-engineer | #33/#35, #370/#371 (auth, checkout, roles, Access, secrets; p0 findings fixed before freeze) |
| 4 | devops-engineer | #26/#27/#29/#30, #34, **N5** (lock/unlock rehearsal), #520 robots per environment |
| 5 | performance-engineer → data-engineer (evening) | #101, #102; then data runs #67 price re-import after freeze (data only, no code) |

**Done check:**
- launch journeys are green in CI (desktop + mobile, EN + বাংলা);
- Lighthouse and axe results are recorded, with p0 issues fixed;
- the security review has no open p0;
- the first nightly backup ran;
- prices have been re-imported;
- the freeze tag is on `main`.

### Day 6 · Tue 9 Dec (QA/UAT with TMEBD + stock count)
| Slot | Agent | Work |
|---|---|---|
| 1 | qa-engineer | #98/#99/#100 UAT with TMEBD staff; logs findings as `fix/` issues |
| 2 | data-engineer | **N6** + #80/#94/#318: import the count (due 12:00) and reconcile; #81 handover note |
| 3 | storefront-engineer | UAT fixes (blocking only) |
| 4 | backend-engineer / admin-engineer | UAT fixes (blocking only); #103 staff guide (admin) |
| 5 | devops-engineer | #28 restore test, #104 runbook + DNS TTL lowered, #32 on-call |

Evening: **go/no-go (#106)**. The owner and TMEBD sign off on UAT, stock and policies. N3 pages are approved.
**Done check:** UAT is signed. Every launch product has counted stock or 0. The restore test passed. The decision is Go.

### Day 7 · Wed 10 Dec (production deploy + DNS switch)
| Slot | Agent | Work |
|---|---|---|
| 1 | devops-engineer | #15 final deploy, N5 wipe of UAT data + unlock, #104 DNS switch, #107 hypercare |
| 2 | qa-engineer | live smoke: browse, search, COD and pickup orders in EN and বাংলা, then cancel the test orders |
| 3 | performance-engineer | live watch (errors, p95, memory) for the first hours |
| 4 | owner | #538/#550/#95 Search Console, sitemap submission; announce |
| 5 | backend/storefront on call | hotfixes through the full process |

**Done check:** tmebd.com serves the new store over HTTPS. A live test order succeeded and was cancelled. The admin still sits behind Access. Uptime and backups are green. The sitemap has been submitted.

## 4. Post-launch (everything else)

370 issues. The lead moves them to post-launch milestones. Issues marked † are superseded by the owner's 3 Dec decisions and could be closed instead (the owner decides).

| Epic | Issues |
|---|---|
| A-02 #11 (epic at launch) | #14, #16, #17 |
| A-03 #18 (epic at launch) | #25 |
| A-04 #26 (epic at launch) | #31 |
| A-05 #33 (epic at launch) | #36 |
| A-06 #37 (epic at launch) | #42 |
| A-10 #68 Catalogue research, cleanup and product content (TMEBD) | #68, #69, #70, #71, #72, #73, #74, #75, #76, #77 |
| A-12 #82 (epic at launch) | #83, #88, #89, #90, #92, #93, #97 |
| A-13 #99 (epic at launch) | #105† |
| A-14 #108 Arvex rollout on the same template | #108, #109, #110, #111, #112, #113, #114, #115, #116, #117, #118 |
| A-15 #119 (epic at launch) | #122, #126, #127, #128 |
| B-01 #129 (epic at launch) | #135 |
| B-02 #136 (epic at launch) | #138, #139, #141, #142, #144, #145 |
| B-03 #146 (epic at launch) | #151, #152 |
| B-06 #164 Brand hub, All Brands and price list pages | #164, #165, #166, #167 |
| B-07 #168 (epic at launch) | #173, #174, #175, #177, #179 |
| B-09 #188 Reviews and product Q&A | #188, #189, #190, #191 |
| B-10 #192 Compare products and X vs Y comparison pages | #192, #193, #194 |
| B-11 #195 Wishlist and price & stock alerts | #195, #196, #197 |
| B-12 #198 (epic at launch) | #203 |
| B-13 #204 (epic at launch) | #210, #211 |
| B-14 #212 (epic at launch) | #217, #218 |
| B-15 #219 (epic at launch) | #225, #226, #227, #228, #229, #230 |
| B-16 #231 (epic at launch) | #232, #235, #236 |
| B-17 #237 (epic at launch) | #240, #241 |
| B-18 #242 Offers, deals and campaign landing pages | #242, #243, #244 |
| B-19 #245 (epic at launch) | #246, #247, #251, #252, #253, #254, #255 |
| B-21 #259 (epic at launch) | #265, #266 |
| B-22 #267 (epic at launch) | #269, #270, #273 |
| C-01 #274 (epic at launch) | #279 |
| C-02 #280 (epic at launch) | #283, #287, #288, #289†, #291, #293, #295 |
| C-03 #297 (epic at launch) | #301, #302, #303, #304, #305, #306 |
| C-04 #307 (epic at launch) | #309, #311 |
| C-05 #312 (epic at launch) | #315, #316, #317, #319† |
| C-07 #325 Admin Reviews and Q&A: moderation | #325, #326, #327 |
| C-08 #328 (epic at launch) | #330, #331 |
| C-09 #332 (epic at launch) | #334, #335 |
| C-10 #336 Admin Installation pricing: package-value bands and extra charges | #336, #337, #338, #339 |
| C-11 #340 (epic at launch) | #344, #346 |
| C-12 #347 Admin Returns and warranty claims | #347, #348, #349 |
| C-13 #350 Admin Promotions at launch: coupons and campaigns on Medusa promotions | #350, #351, #352 |
| C-14 #353 Theme & Layout: admin switch and storefront presets | #353, #354, #355, #356, #357, #358, #359, #360, #361, #362, #363, #364, #365 |
| C-15 #366 (epic at launch) | #368, #369 |
| C-16 #370 (epic at launch) | #373 |
| C-20 #374 B · Modern admin: app shell, navigation, command bar and cutover | #374, #375, #376, #377, #378, #381, #384 |
| C-23 #379 B · Modern admin: catalogue (products, editor, categories, brands) | #379, #382, #385, #388, #391, #394 |
| C-26 #397 Showroom POS on the same stock and prices | #397, #400, #403, #406 |
| C-29 #409 Copilot: AI drafts with human approval | #409, #412, #415, #418, #421 |
| C-32 #424 B · Modern admin: reviews and Q&A | #424, #427 |
| D-01 #429 (epic at launch) | #434, #438, #441, #444 |
| D-03 #447 EMI add-on: banks, tenures and EMI visibility | #447, #450, #453, #456, #459 |
| D-04 #462 (epic at launch) | #465, #468, #471, #474, #477, #480, #483, #486, #489, #492, #495, #499, #505, #508 |
| D-08 #511 SEO Center: templates, redirects, robots and IndexNow | #511, #514, #517, #523, #526, #529, #532 |
| D-10 #535 (epic at launch) | #541, #544, #553, #556, #559 |
| D-11 #562 Post-launch SEO operations routine | #562, #565, #568, #571 |
| D-12 #574 (epic at launch) | #589 |
| D-17 #592 Package Builder: cart package, PDF quote and shared link | #592, #594, #597, #600, #603, #607, #610 |
| D-19 #613 Office network builder | #613, #615, #618 |
| C-24 #380 B · Modern admin: inventory, demand and serial/IMEI tracking | #380, #383, #386, #389, #392 |
| C-28 #395 Automations: workflow builder, templates and workflow map | #395, #398, #401, #404, #407, #410, #413, #416 |
| C-30 #419 B · Modern admin: customers, segments, points and trade accounts | #419, #422, #425, #428, #431, #435 |
| C-31 #437 B · Modern admin: returns and warranty board | #437, #440, #443 |
| C-33 #446 Insights: reports and analytics | #446, #449, #452 |
| C-34 #455 Owner mobile app (iOS and Android) | #455, #458, #461, #464, #467 |
| C-35 #470 Visual site editor and home page builder | #470, #473, #476, #479, #482, #485, #488 |
| D-02 #491 (epic at launch) | #497, #500, #503, #506, #515, #518, #521, #528 |
| D-06 #531 SMS gateway and phone OTP (later) | #531, #534, #536, #540, #543 |
| D-07 #546 (epic at launch) | #552, #555, #558, #561 |
| D-20 #564 PC builder (template module) | #564, #567, #570 |
| D-21 #573 Admin growth: integrations, payments, shipments, builder, SEO and content screens | #573, #576, #579, #581, #584, #587, #590 |
| D-22 #593 Integrations: post-launch connectors | #593, #596, #599, #602, #605, #608, #611, #614, #617, #620 |
| C-21 #387 B · Modern admin: Command Center home | #387, #390, #393, #396 |
| C-22 #399 B · Modern admin: orders board, list and detail | #399, #402, #405, #408, #411, #414 |
| C-25 #417 Purchasing and suppliers: forecasts, purchase orders, landed cost and receiving | #417, #420, #423, #426, #430, #433 |
| C-27 #436 Promotions engine: rule builder, hub, stacking, simulator and lifecycle | #436, #439, #442, #445, #448, #451, #454, #457, #460, #463, #466 |
| C-36 #469 B · Modern admin: settings (store, legal, notifications, theme, installation) | #469, #472, #475, #478, #481 |
| D-05 #484 (epic at launch) | #493, #498 |
| D-09 #501 Merchant Center and Meta catalogue feeds | #501, #504, #507, #510 |
| D-13 #513 (epic at launch) | #516, #519, #522, #525 |
| D-14 #537 (epic at launch) | #542 |
| D-15 #545 Package Builder: rules engine and Builder rules admin | #545, #548, #551, #554, #557, #560, #563, #566, #569 |
| D-16 #572 CCTV Package Builder: hub, quick quote and step flow | #572, #575, #578, #582, #585, #588, #591, #595, #598, #601 |
| D-18 #604 Security & access builder | #604, #606, #609, #612, #616, #619 |

† #105 soft launch (superseded: direct public launch), #289 staff TOTP (Cloudflare Access instead), #319 expected restock records (no Expected state).

## 5. Risks

| # | Risk | Effect | Mitigation |
|---|---|---|---|
| R1 | **Scope vs time:** about 190 sub-issues in 7 days, built from an empty repo, with full review | Day 3–4 done checks fail, quality drops | Daily done checks + the cut line (§7). Bundle PRs per epic slice. The lead stops new work when a check fails. |
| R2 | **Client inputs due on a Friday** (weekend in BD): hosting account + card, DNS, legal, policies | The server and Access can't be set up on Day 2 | Ask today. Fallback: a temporary server in our name (free tier), moved to the client account on Day 6 (owner approves). Draft policies from the decisions (N3). |
| R3 | **Free-only hosting** (new TECH-STACK rule): Oracle Always Free sign-up/capacity in Singapore can fail or take days; ARM images | No server on Day 2 | Decide on Day 1. Try the Oracle sign-up on Day 0/1. Build multi-arch images (#15). Keep a low-cost VPS as fallback if the owner allows an exception. |
| R4 | **The owner merges every PR** (~45 PRs, 6–10 a day) | Merges queue overnight, and dependants stall | A fixed merge window at 13:00 and 20:00. PRs are small and stacked by epic slice. |
| R5 | **Stock count arrives on Day 6**, one day before launch | Wrong stock at go-live, overselling | The count sheet goes out on Day 2 (#79). Uncounted items = 0 (Notify me shown). The TMEBD stock owner signs N6. |
| R6 | **Full /bn** while product text is English-only (Bangla product content A-10 #77 is post-launch) | Mixed-language pages in /bn | The UI, categories, attribute labels and policies are in Bangla; product names and specs fall back to English (owner to confirm, Q-L1). |
| R7 | Medusa v2 gaps: no RBAC, no forced password change, invite emails need a provider, tax-inclusive pricing must be verified | Roles or VAT slip | Verify on Day 1 (pinned version). Invites by copied link until email works. VAT as N4. |
| R8 | Email deliverability from a new sender (SPF/DKIM/DMARC on tmebd.com) | Order emails land in spam | DNS records on Day 2. Test inboxes (Gmail, Yahoo) on Day 4. |
| R9 | DNS switch: the old dummy site and the existing email (MX) on tmebd.com | Mail outage or broken old links | #104 runbook: copy MX/TXT records first, lower TTL on Day 6, keep a 5-minute rollback (N5). |
| R10 | No separate staging after launch | Hotfixes are tested on production | Post-launch: add staging (free tier). Until then, every hotfix goes through CI e2e and the pre-launch lock pattern. |
| R11 | COD with no limit or OTP (SMS is post-launch) | Fake orders | Staff phone confirmation before shipping (staff guide #103). COD limit per owner answer (#1 COD question). |
| R12 | Rushed security on auth, roles and admin exposure | Data leak, admin takeover | Cloudflare Access on every admin surface (#125). Security review on Day 5 (#35) with a p0 gate. Boot secrets only on the server (#124). |
| R13 | Manufacturer images downloaded in bulk | Slow import, rate limits on manufacturer sites; never bypass bot protection (CLAUDE.md) | Use the existing local photos first. Download only where allowed, with no bot-protection bypass. Products without a photo get the placeholder (#65). |

## 6. Owner and client inputs (due dates)

**From TMEBD, collected by the owner:**

| Input | Issue | Due |
|---|---|---|
| Named product data + stock owner; UAT testers | #87, #98 | Day 0–1 (3–4 Dec) |
| Hosting account in TMEBD's name + card (free tier still asks for a card) | #96 | **Day 2 (5 Dec) 12:00** |
| Domain registrar + DNS access for tmebd.com; current MX/email records | #85 | **Day 2 (5 Dec) 12:00** |
| Legal details (trade licence, TIN, BIN, DBID) | #86 | Day 2 (5 Dec) |
| Policy texts, about/contact facts, showroom hours, pickup rules | #91, N3 | Day 2 (5 Dec) |
| Courier portal accounts they already use (Pathao, Steadfast…) | #84 part | Day 3 (6 Dec) |
| Staff list: name, email, role (one of the 10) | #286 | Day 4 (7 Dec) |
| Approve the N3 pages (EN + বাংলা) | N3 | Day 6 (9 Dec) |
| **Physical stock count** for the launch range | #94, N6 | **Day 6 (9 Dec) 12:00** |
| UAT sign-off and go/no-go | #98, #106 | Day 6 (9 Dec) evening |

**Owner decisions needed now (Day 0–1):**
- **Q-L1:** On `/bn`, may product names, specs and descriptions stay in English (UI, categories and policies in Bangla)?
- **Q-L2:** Hosting under the free-only rule: Oracle Cloud Always Free (ARM, Singapore) or an exception for a low-cost VPS? Also, may we use a temporary server in our name if TMEBD's account is late (moved on Day 6)?
- **Q-L3:** Delivery fees: inside Dhaka / outside Dhaka amounts. Is pickup free?
- **Q-L4:** COD limit at launch (existing #1 item; the Figma values disagree). Default: no limit, with a staff call before shipping.
- **Q-L5:** Bangla digits in prices on `/bn` (existing #1 item). Default: Latin digits.
- **Q-L6:** Cloudflare Access login for staff: email one-time PIN or Google account (S0-plan Q12).
- **Q-L7:** Keep GA4 at launch (Google's free analytics; needs a Google account), or Search Console only?
- **Q-L8:** Merge windows: can you merge at 13:00 and 20:00 each day, and accept bundled PRs (one PR closes several sub-issues)?
- **Q-L9:** Approve the audit rule (S0-plan Q9), the logo files in git (Q2) and the ERP data in git (Q3). Defaults if there is no answer by Day 1: approve; logos yes; ERP data gitignored.
- **Q-L10:** Order notification recipient: which TMEBD email or phone gets "new order" alerts?

## 7. Cut line (in order, only with owner approval)

If a daily done check fails, drop items from the top of this list until the plan fits. Each item goes back to post-launch.

1. #345 invoice PDF (staff print the order page instead)
2. #239 guest order lookup (customers use their account or call)
3. #549/#546 GA4
4. #143 tabbed product rows on home (static rows instead)
5. #162 search autocomplete (the results page stays)
6. #286 invite UI (Medusa's own invite)
7. #329 hero slides in Payload (a static hero from config)
8. #23 on-demand revalidation (time-based revalidation, 60 s)
9. #292 Payload roles (only Owner and Content & SEO get Payload access)
10. #30 error tracking (server logs only)

Not cuttable (owner scope): catalogue, filters, search page, PDP, stock states with Notify me + Request + Demand board, cart, checkout (COD + pickup), phone accounts, order emails, 10 roles, business settings, order handling with manual tracking, full `/bn` UI, SEO basics (meta, schema, sitemap, robots), Cloudflare Access.

## 8. Notes for the lead
- **Issue text that contradicts the 3 Dec decisions:**
  - #280/#281/#282 (8 roles, now 10);
  - #19/#96 (owner's card, now the client's);
  - #124 (integration keys in env, now in admin);
  - #182/#319 (Expected state, now none);
  - #208/#491 (gateways at launch, now COD + pickup only);
  - #289 (TOTP, now Access);
  - #105 (soft launch);
  - #24 (separate production VPS).
- `TECH-STACK.md` changed during this task, adding the free-only rule and hosting "to be decided". This plan follows it. #19, #30 and #487 must use free or open-source options.
- `launch-issues.json` → `launch` holds 250 numbers (epics + subs, parts included), `new` holds 6 issues, `post_launch` holds 370. Together they cover all 620 issues exactly once.
