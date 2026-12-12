# Security review: admin and store APIs, admin extensions (issue 371)

**Date:** 12 Dec 2026, before Arvex goes live. **Reviewer:** security engineer agent (read-only).
**Code:** `origin/main` at `00c35328`, plus the open PRs #1131 (price history), #1132 (reviews and Q&A backend), #1133 (price alerts), #1134 (reviews storefront) and #1137 (admin menu guard).
**Method:** code reading; the RBAC route-table and audit unit tests were run (82 passed). Nothing was run against production or a third-party service.
**Previous review:** issue 35 (4 Dec). Its open items (L1 Access JWT validation at the origin, L3 ZAP baseline) are not repeated here.

## Summary

| Severity | Count | Findings |
| -------- | ----- | -------- |
| Critical | 0     |          |
| High     | 2     | H1, H2   |
| Medium   | 2     | M1, M2   |
| Low      | 7     | L1–L7    |

Findings in unmerged PRs are marked **[PR #n]**, so they can be fixed before merge.

**Launch blockers for Arvex:** H1 (code fix) and H2 (owner decision, then a small fix).

### Status per finding (updated 12 Dec 2026)

| Finding | Severity | Status |
| ------- | -------- | ------ |
| H1 any file type uploaded; cross-site admin writes | High | Fixed in PR #1143 (admin write guard, image-only uploads) |
| H2 TMEBD cost and stock in Arvex's import | High | Fixed in PR #1142 (a shared catalogue carries no cost or stock; `ARX-` SKUs) |
| M1 two coupons on one cart | Medium | Fixed in PR #1149: per-cart lock (`coupon:<cart id>`) around read, check and apply (and remove); concurrency test |
| M2 no export or erasure of personal data | Medium | Fixed in PR #1150: Owner-only, audited "Export customer data" (JSON) and "Erase customer" (API + admin card); runbook `docs/runbooks/personal-data-requests.md`. **Open:** mention public review names in the privacy pages before the reviews storefront (#1134) goes live |
| L1 tracking URL in the admin | Low | Fixed in PR #1149: the widget links only http(s) URLs. Core `POST /admin/fulfillments` and `/admin/fulfillments/:id/shipment` already refuse other schemes in Medusa 2.23 (`safeHttpUrl`); a test now pins both |
| L2 no rate limits on heavier public reads | Low | Fixed in PR #1149: per IP, bulk prices, price history and filter pages 120 a minute, cart creation 60 in 10 minutes; the storefront's own calls over the private network are not counted. Cloudflare rule documented in `infra/README.md` §5b (**open:** to be set in the dashboard) |
| L3 `GET /store/orders/:id` open to anyone with the id | Low | Fixed in PR #1149: the order's signed-in customer, or the `order_token` handed out at checkout (kept in the httpOnly order cookie) |
| L4 every image holds every client's folder | Low | Storefront image fixed in PR #1149 (only `clients/$CLIENT`). Backend image **accepted**: one image serves every client, and Arvex's import reads TMEBD's catalogue folder (`catalogueFrom`); `clients/` holds nothing secret |
| L5 guest price alert sign-up changes an alert | Low | Fixed in PR #1149: a guest sign-up never changes a waiting alert; another price is another alert |
| L6 reviews of unpublished products | Low | Fixed in PR #1132 |
| L7 inline source maps in the backend build | Low | Fixed in PR #1149: stripped from the image after `medusa build` (Medusa forces them unless `.map` files are written) |

---

## High

### H1. Any file type can be uploaded to the public media host, which is same-site with the admin: a Writer can make themselves Owner

**Where**
- `apps/backend/src/lib/rbac/route-table.ts:416-420`: `POST /admin/uploads` (and `/admin/uploads/presigned-urls`) need only `catalogue.edit_content`, which the Writer and Content & SEO roles have.
- Medusa core `POST /admin/uploads` (multer, no type check) stores the client's declared MIME type; `apps/backend/src/modules/file-r2/service.ts:117-118` passes it to R2 (`ContentType: file.mimeType` in `@medusajs/file-s3`). The public bucket is served from `media.<domain>` (`infra/production.env.example:68-69`).
- Medusa parses `application/json`, `text/plain` **and** `application/x-www-form-urlencoded` bodies on every route (`@medusajs/framework/dist/http/middlewares/bodyparser.js:52`), including `/admin/*`.
- In production the admin session cookie (`connect.sid`) is `SameSite=Lax` (`express-loader.js:32-36`). Lax cookies are sent on **same-site** requests, and `media.arvexit.com` and `admin.arvexit.com` are the same site. Cloudflare Access's `CF_Authorization` cookie for the admin host is sent for the same reason.
- `rbacGuard` (`apps/backend/src/lib/rbac/guard.ts`) checks permissions but never checks where a write came from (no `Origin` or `Sec-Fetch-Site` check, no content-type check).

**Exploit scenario**
1. A Writer (a legitimate low-privilege staff account) uploads `promo.html` through `POST /admin/uploads` with `Content-Type: text/html`. It is public at `https://media.arvexit.com/promo-01J….html`.
2. The page holds a form that submits itself: `POST https://admin.arvexit.com/admin/users/<writer user id>/role`, urlencoded body `role=owner`.
3. The Writer sends the Owner the link ("new banner, please check"). The link is on the shop's own domain. The Owner has been signed in to the admin within the last 10 hours.
4. The browser sends the session and Access cookies (same-site). Medusa parses the urlencoded body, `AssignRoleBody` (`{role: string}`) accepts it, and the Owner's `staff.manage` passes the guard. The Writer is now Owner: cost prices, integration keys, refunds, staff.
The same page can make any other write the Owner can make (`/admin/staff/invites`, integration keys, tax, prices). It also works for phishing pages on the shop's own domain.

**Fix (all three; the first one closes the CSRF class on its own)**
1. **Refuse cross-origin writes to the admin.** Add a middleware before `rbacGuard` on `/admin/*` and `/auth/user/*`: for any method other than GET, HEAD and OPTIONS, answer 403 when `Sec-Fetch-Site` is `same-site` or `cross-site`, or when `Origin` is present and not in `ADMIN_CORS`. Also answer 415 unless the content type is `application/json`, or `multipart/form-data` on the upload and import routes. The admin SPA is same-origin and always sends JSON, so nothing legitimate changes.
2. **Allowlist upload types.** A middleware on `POST /admin/uploads`, `/admin/uploads/presigned-urls` and the product image routes: accept only `image/jpeg`, `image/png`, `image/webp`, `image/avif` and `image/gif` (no SVG, no HTML), check the magic bytes, and set the stored MIME type from the detected type, not from the client. CSV and JSON go to the private bucket only (they already do for exports and import chunks).
3. **Harden the media host.** Add a Cloudflare Transform Rule (Response headers) on `media.<domain>`: `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox`, plus `Content-Disposition: attachment` for anything that is not an image. Record the rule in `infra/README.md` next to the other host headers.

**Tests:** an integration test where a urlencoded `POST /admin/users/:id/role` with `Sec-Fetch-Site: same-site` gets 403 and the role is unchanged; an upload with `text/html` gets 400; a PNG still uploads.

### H2. Arvex's installation is loaded with TMEBD's ERP cost prices (cross-client data)

**Where**
- `clients/arvex/import/import.json`: `"catalogueFrom": "tmebd"`. The merged file is built from TMEBD's ERP (`packages/catalogue-import/src/extract.ts:45,80`: `purchase_price` → `prices.cost`).
- `apps/backend/src/lib/import-catalogue.ts:707-731` writes `cost_amount` for every variant. `docs/runbooks/catalogue-first-import.md` loads that file into `arvex-prod`.
- The 588 placeholder SKUs such as `TME-0353` are shown on Arvex's product pages and invoices (`clients/arvex/import/README.md`, "Open question").

**Exploit scenario:** no attacker needed. Arvex's Owner, Manager and Accounts (`cost.view`) open any variant in Arvex's admin and see TMEBD's purchase price and margin for about 1,000 products, or export them. Arvex is a separate company (HANDOFF §0-dec12-plan). This breaks the project rule that each client is independent, and it is hard to undo once Arvex staff have seen or exported the data. The `TME-` SKUs also show the link between the two shops in public.

**Fix**
- **Owner decision first:** has TMEBD agreed in writing that Arvex receives its cost prices (and ERP stock counts)? If not:
- In `resolveImport()` (`packages/clients/src/import-config.ts`) or the merge step: when `catalogueFrom` names another client, drop `prices.cost` (and stock), unless `import.json` sets an explicit `"shareCost": true` with a note of that consent. Add the case to `packages/clients/test/import-config.test.ts`.
- Rebuild `data/arvex/.out/catalogue_merged.json` without cost before the first Arvex import. If it has already been loaded anywhere, delete those `variant_cost` rows and the merged file.
- Decide the SKU rule for the `TME-` codes before go-live (the open question in the Arvex import README).

---

## Medium

### M1. Two coupons can be put on one cart by sending two requests at once

**Where:** `apps/backend/src/api/store/carts/[id]/coupon/route.ts:73-87`. The "one coupon per cart" check (`cart.codes.length`) reads the cart, then `updateCartPromotionsWorkflow` adds the code with `PromotionActions.ADD`. The check and the write are not atomic.

**Exploit scenario:** a shopper with two valid codes (for example a public "EID10" and a newsletter code) sends both `POST /store/carts/:id/coupon` requests at the same moment. Both read an empty `codes` list and both add a code. Medusa's ADD keeps the existing code, so the cart ends with two promotions, and the shop gives both discounts. This is a scriptable discount abuse. The rate limit does not help: accepted codes are not counted.

**Fix:** run the read, check and apply for one cart under a lock (Medusa's Locking module, `locking.execute(\`coupon:${cartId}\`, …)`; Redis locking is configured in production). Simpler alternative: after the workflow, read the cart again; if it has more than one coupon code, REMOVE the code just added and answer `coupon_already_applied`. Test: `Promise.all` of two different valid codes leaves exactly one on the cart.

### M2. The privacy page promises deletion on request, but nothing implements it, and this release adds more places that hold personal data

**Where:** `clients/arvex/content/privacy.en.md:61` ("You may ask … to have it deleted. We delete everything we are not obliged to keep."). The code has no export or erase command, and `docs/runbooks/` has no runbook for it. Personal data now sits in: Medusa customers and orders (name, phone, addresses), demand stock alerts and requests (email, phone), contact messages, **price alerts (email) [PR #1133]**, and **reviews and questions (customer id plus a public name "Rahim U.") [PR #1132]**.

**Scenario:** a customer asks Arvex to delete their data. The only tool is Medusa's customer delete (Owner only), a soft delete that leaves orders, alerts, reviews and questions in place. The shop cannot keep its published promise, and cannot answer an access request without hand-written SQL on production.

**Fix:** a `personal-data` script (`export` and `erase` by customer id, email or phone) that collects the customer's data from every module above, and on erase anonymises what must be kept (orders: name, phone, address and email replaced after the legal retention period) and deletes the rest (alerts, requests, questions; reviews deleted or detached to "Customer"). Write an audit entry for each run, add a runbook, and mention public review names in the privacy page before #1132/#1134 go live.

---

## Low

### L1. The admin renders the tracking URL without the http(s) check, and core fulfillment routes skip it

**Where:** `apps/backend/src/admin/widgets/order-helper.tsx:376` (`href={l.tracking_url}`). `requireTrackingNumber` (`apps/backend/src/api/middlewares.ts:405-409`) checks the scheme only on `/admin/orders/:id/fulfillments/:fid/shipments`. Core `POST /admin/fulfillments` and `/admin/fulfillments/:id/shipment` (`orders.fulfil`) accept labels with any `tracking_url`.
**Scenario:** a Warehouse user stores `javascript:…` as a label URL, and an Owner clicks "Track". The React 19 build in the admin bundle blocks `javascript:` URLs (checked in the built bundle), so today the impact is a dead link. Emails and the shop already use `safeUrl`.
**Fix:** use `safeUrl()` in the widget, and apply the same scheme check to the two core fulfillment routes.

### L2. Public reads that cost many queries, cart creation and coupon guessing have no edge rate limit

**Where:** `GET /store/products/:id/quantity-prices` runs up to 12 `calculatePrices` calls per request (`apps/backend/src/lib/quantity-prices.ts:203-212`); `GET /store/products/:id/price-history` **[PR #1131/#1133]**; core `POST /store/carts`. The coupon limit (`middlewares.ts:203-210`) is per IP and per cart, so many IPs and fresh carts can keep guessing.
**Fix:** a Cloudflare rate-limiting rule on `api.<domain>/store/*` (for example 300 requests per minute per IP) and a tight one on `/store/carts/*/coupon`. Make private coupon codes at least 8 random characters.

### L3. Core `GET /store/orders/:id` returns the full order (name, phone, address, email) to anyone who has the id

**Where:** Medusa core store order route (no authentication), known in `apps/storefront/src/lib/account.ts:121-123`. The guest order-confirmed page needs it.
**Scenario:** order ids are ULIDs and hard to guess, but they can leak through logs, Sentry breadcrumbs or a shared screenshot of a URL.
**Fix:** a middleware on `GET /store/orders/:id` that allows the signed-in owner, or a guest who presents the order's signed token (the storefront already keeps the placed order in an httpOnly cookie), and returns 404 to everyone else.

### L4. Each image contains every client's folder

**Where:** `infra/docker/backend.Dockerfile:34` and `infra/docker/storefront.Dockerfile:31` copy all of `clients/`. Arvex's images carry TMEBD's content, filter pages and import config, and TMEBD's carry Arvex's. No secrets or prices are in `clients/` (the tracked-data test enforces this).
**Fix:** copy only `clients/${CLIENT}` (plus the `catalogueFrom` source) into the storefront image; for the shared backend image, accept this or build one per client. Confirm that the GHCR packages are Private (still open in HANDOFF).

### L5. Price alerts: anyone can sign up any email, and a guest sign-up retargets an existing alert **[PR #1133]**

**Where:** `apps/backend/src/workflows/demand/price-alerts.ts` (`retarget`); `POST /store/demand/price-alerts` with no confirmation step (limits: 10 per email in 10 minutes, 30 per IP).
**Scenario:** someone signs up a third party's email for many products (one email each when the price drops), or changes the target price of another guest's waiting alert for the same email. This is the same pattern already accepted for "Notify me".
**Fix:** acceptable for launch. Later: retarget only when the request comes from the same signed-in customer, and put a signed cancel link in every alert email.

### L6. Reviews and questions are listed for products that are not published or not in the shop's sales channel **[PR #1132]**

**Where:** `GET /store/products/:id/reviews` and `GET /store/products/:id/questions` filter only on `product_id` and status. The bulk prices and price history routes use `visibleProductIds()`.
**Fix:** answer an empty list unless `visibleProductIds(req.scope, [id], req.publishable_key_context.sales_channel_ids)` contains the product, as in `api/store/products/[id]/quantity-prices/route.ts`.

### L7. The backend build keeps inline source maps

**Where:** `apps/backend/tsconfig.json` (`"inlineSourceMap": true`). The server JS in the image carries mappings and file paths, but not the source text (`inlineSources` is off). They are never served. The admin bundle has no `.map` files, and a scan for secrets and env names found nothing.
**Fix:** optional: turn off inline maps for the production build, or accept them for readable stack traces in Sentry.

---

## Checked, no finding

- **Route table:** all 48 custom admin route files and every exported method have an exact rule; anything else is Owner only (deny by default). API keys, deleted or disabled users, users without a role and ambiguous paths (`%2f`, `;`, `//`) are refused. New rules: bulk prices (`prices.view` / `prices.edit`), filter pages (read `catalogue.view`; write `catalogue.edit`, or `catalogue.edit_content` plus `content.publish`), product details (`warranty` needs `catalogue.edit`; strict schema), and reviews and questions (`reviews.moderate`) [PR #1132]. Promotions (coupons) are Owner only.
- **Audit:** every custom write is either self-audited fail-closed in its workflow (checked: bulk prices, filter pages create/update/delete, product details, delivery, brand delete, reviews and questions [PR #1132]) or recorded by `auditCoreWrites`. `/admin/settings/delivery` is skipped by the `:key` pattern and audits itself.
- **Mass assignment:** every custom admin POST has a strict zod body or a strict shared schema (`validateContent`, `validateSetting`, `validateDelivery`). Integration values are checked against the catalogue. Cart metadata is allowlisted; `promo_codes` is dropped from cart create and update; core `/store/carts/:id/promotions` is closed (404).
- **IDOR:** stock and price alerts (GET, DELETE [PR #1133]), order tracking, invoices and `reviews/mine` [PR #1132] are authenticated as a customer and filter on the token's actor id; anyone else's record gives 404. Review writes need a delivered order of the customer's own.
- **Coupons:** unknown, draft, not-started and automatic codes all get the same answer; refusals are rate limited per IP and per cart; delivery discounts are refused.
- **Bulk prices:** tiers are validated (from 2, rising quantity, falling price, below the base price); a call-for-price variant shows no tiers and the cart refuses it; the store route is gated by the feature flag and product visibility.
- **User text as HTML:** none. Reviews, replies, questions and answers are React text (`whitespace-pre-line`) [PR #1134]; JSON-LD escapes `<`; `marked` renders only Markdown from the repo, with setting values escaped; every email block, including the new price-drop email [PR #1133], goes through `escapeHtml`; the admin extensions have no `dangerouslySetInnerHTML`. PR #1137 is UI only, and the server still decides.
- **PII in store responses:** review and question views show the public name only, with no customer id or contact details; own-alert views have no contact details; the guest order lookup returns no personal data and no order id.
- **Secrets:** `SETTINGS_ENCRYPTION_KEY` is required outside dev and test (fail closed); values use AES-256-GCM with AAD and versioned keys (short GCM tags are rejected by Node 26); integration secrets are only ever shown masked; `.dockerignore` excludes `.env*` and `data/`.
- **CORS and IPs:** `STORE_CORS`, `ADMIN_CORS` and `AUTH_CORS` are required per installation in compose. The api host serves no `/admin` or `/auth/user`. `trust proxy 1`, and Caddy overwrites `X-Forwarded-For` with `CF-Connecting-IP`; the storefront forwards the shopper's IP on server-side calls, so per-IP limits are per shopper.
