# apps/backend

Medusa v2 commerce backend (**2.23.1, every `@medusajs/*` pinned exactly**) plus the Medusa admin and its extensions in `src/admin`. One installation serves one client (ADR 0004); the client comes from `CLIENT=tmebd|arvex` and is read with `loadClient()` from `@technova/clients`, for seed data only.

## Run locally

```sh
export PATH=/opt/homebrew/bin:$PATH      # Homebrew Node 26
cp .env.example .env                     # repo root; medusa-config.ts loads it
pnpm services:up                         # compose Postgres (DB "medusa"), Redis, Meilisearch
pnpm --filter @technova/backend db:migrate
pnpm --filter @technova/backend user:bootstrap   # first admin from BOOTSTRAP_ADMIN_* (warns and skips if unset)
pnpm --filter @technova/backend seed     # store set-up for $CLIENT from clients/<id>/client.json
pnpm --filter @technova/backend dev      # http://localhost:9000, admin at /app
```

## Store seed (`pnpm seed`, `src/lib/seed-store.ts`)

Creates what is missing, never overwrites (staff edits in the admin win; a re-run prints "nothing to do"):

| What                                                                                                                             | From `client.json`                        |
| -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| store name (`legalName`), currency BDT (tax-inclusive), defaults                                                                 | `legalName`, `seed.tax.pricesIncludeTax`  |
| sales channel **Web** + publishable key (printed; put it in the storefront env)                                                  | —                                         |
| region **Bangladesh** (`bdt`, country `bd`), payment providers COD `pp_system_default` and pay at showroom `pp_showroom_default` | —                                         |
| tax region `bd`, default rate **VAT**                                                                                            | `seed.tax.vatRatePct` (0 until confirmed) |
| one stock location per showroom (phone, hours, `is_pickup_point` in metadata), linked to Web                                     | `seed.showrooms[]`                        |
| shipping: "Delivery inside Dhaka" / "Delivery outside Dhaka" from the first location; free "Store pickup" per pickup showroom    | `seed.delivery`, `showrooms[].pickup`     |

The VAT rate and the fees are then edited in Medusa admin (Settings → Tax Regions, Locations & Shipping). Records are found again by `metadata.seed_key` (the publishable key by its link to Web), so renaming them in the admin causes no duplicate; links and shipping options are checked on every run, so a run that crashed half-way is completed by the next one.

**Checkout rule (#625, `src/workflows/hooks/payment-matches-shipping.ts`):** cart completion refuses pay at showroom without store pickup and COD with store pickup.

| Endpoint      | Meaning                                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health` | Medusa's built-in liveness check, always `OK` while the process runs (cannot be overridden)                                                        |
| `GET /ready`  | dependencies: 200 `{postgres:"ok", redis:"ok"}`, or **503** naming the dependency that is down. Use this for monitoring and the deploy smoke test. |

`MEDUSA_WORKER_MODE` = `shared` (local default), `server` (HTTP + admin) or `worker` (subscribers, jobs; admin disabled). With `REDIS_URL` set, the event bus, workflow engine and locking use Redis; without it (tests) Medusa's in-memory modules are used.

**Redis away while shopping (issue 1797).** `src/lib/redis-outage.ts` runs before every cart, payment and order request: 503 `try_again` after 5 seconds at most, and nothing goes on later. Our lock service (`src/modules/locking-redis`) and event bus sit on Medusa's for this; other callers get Medusa's behaviour unchanged. Test: `cart-redis-outage.spec.ts` (needs `REDIS_URL`).

**Retries and failed background work (issue 25).** On Redis, an event whose subscriber throws is tried 5 times in all (5, 10, 20 and 40 seconds apart); only the subscribers that failed run again. So a subscriber must be safe to run twice: queue emails with an `idempotency_key` (`queueEmail`), claim rows in one statement, and check before writing. Do not catch an error just to hide it: throw, and the event bus tries again. After the last attempt our event bus module (`src/modules/event-bus-redis`, Medusa's with a report on top) logs one `[jobs] ALERT …` line at error level with the event, the subscribers and the record ids (`id`, `ids`; never the payload). A scheduled job is not tried again: it runs at its next time, and Medusa logs `Scheduled job <name> failed with error: …` at error level. Error level goes to the error tracker; `infra/scripts/log-alerts.sh` emails both lines (`docs/runbooks/monitoring.md`). Redis keeps no finished event and at most 500 failed ones for 7 days (`medusa-config.ts`). The in-memory event bus (no `REDIS_URL`) never retries.

## Catalogue import (#64, `src/lib/import-catalogue.ts`)

```sh
# 1. data engineer's extract (packages/catalogue-import) → data/<id>/.out/catalogue_merged.json
#    (a client with "catalogueFrom" in its import.json sells another client's catalogue, #113)
# 2. seed the store first (pnpm seed), then:
CLIENT=tmebd pnpm --filter @technova/backend import:catalogue dry-run   # plan only, writes nothing in the DB
CLIENT=tmebd pnpm --filter @technova/backend import:catalogue           # load (file=<path> to override)
```

- Upsert key `product.external_id` (= ERP id); a second run creates nothing. Existing products only get the cash price (**removed** when the file has none, so the product cannot be bought), cost and call-for-price refreshed (#67); names, copy and handles edited in the admin are kept.
- Creates the category tree from `clients/<id>/import/categories.csv` (with metadata `name_bn` and `icon`; on existing categories a missing one is filled, one changed in the admin is never overwritten), brands (by handle), the attribute definitions (`src/lib/catalogue-attributes.ts`), then products with one variant (SKU = ERP code, BDT price, `manage_inventory`, **no backorders**), brand link, typed attribute values, cost (whole taka) and price info.
- Filter landing pages (#859): each pair in the optional `clients/<id>/filter-pages.json` is created once (category and brand by handle). A pair that was ever saved, deleted ones too, is not created again: after the first import staff keep the list in admin (a category's "Brand pages for Google"). A pair whose category or brand is not in the shop is left out; a wrong file stops the import.
- Status: `published` when the file's launch gate says so, otherwise draft; `excluded` rows are skipped. The loader stores the status it set in `metadata.import_status`; a re-import promotes draft → published only while the product's status still equals it, so a status changed by staff is never overridden.
- Product `metadata` is public (Store API), so it holds storefront keys (`PUBLIC_METADATA_KEYS`: model_number, mpn, warranty, key_specs, features, unit, sell_by_length, needs_photo, seo_noindex, manufacturer_discontinued) and internal ones (`import_status`, `import_copy`, `seo_noindex_auto`, `content_status`, `in_stock_min`), which the store filter removes from every answer (`PRIVATE_KEYS` in `src/lib/product-privacy.ts`). The ERP id is `external_id`; ERP name, `needs_check` and research confidence are report columns only. A re-import removes those keys from products imported by an earlier version.
- Stock is **not** taken from the ERP: every variant gets a level of 0 at the showroom until the go-live count.
- On a server there is no checkout and no ERP: copy the merged file in and pass `file=<path>` (`docs/runbooks/catalogue-first-import.md`).
- Report: `import-report-<date>T<time>.csv` next to the merged file (`data/<id>/.out/`, git-ignored) with one row per product (create / update / unchanged / skip, ERP name, needs_check, research confidence, notes such as invalid attribute values).
- **Page text in bulk:** `medusa exec ./src/scripts/import-page-content.js file=<path> [dry-run]` (`pnpm --filter @technova/backend import:page-content` locally) writes product notes (`pros`, `cons`, `best_for`, `in_box`, `summary_bn`), product SEO overrides and category page text from one JSON file (format in the script header), through the same validation and workflows as the admin cards, so each change is audited (actor `system`, user agent `import-page-content`). Only the keys given change; a refused row is listed and skipped. Products match by `external_id`, categories by handle.
- **Photos (#65):** after `media build` + `media upload` (packages/catalogue-import), `CLIENT=<id> S3_FILE_URL=<public media URL> pnpm --filter @technova/backend import:images [dry-run] [file=<path>] [base=<url>]` attaches `data/<id>/.out/media-manifest.json` to the products (matched by `external_id`): images in rank order with `metadata.alt`, the smallest JPEG as `thumbnail`, and `metadata.needs_photo: false`. Idempotent. Images under `<media URL>/products/` are the loader's and are replaced when the photo changes; a product with **any other image or thumbnail (staff upload) is left alone** and listed as `kept`. **Noindex:** when the loader sets `seo_noindex` it writes the reasons to `metadata.seo_noindex_auto` (`no_photo`, `unchecked_copy`); re-imports refresh them only while that key exists. `import:images` clears the flag when `no_photo` was the only reason (otherwise keeps `["unchecked_copy"]`). Any staff save of `seo_noindex` through `POST /admin/products/:id` deletes `seo_noindex_auto`, so staff own the flag from then on. **Copy approval:** `"copyApproved": true` in `clients/<id>/import/import.json` (the owner approved the researched copy) stops `import:catalogue` adding `unchecked_copy` to a product that has a description and removes it on re-import (only while `seo_noindex_auto` exists, so a staff-saved flag is kept); `no_photo` stays until a photo is attached.

## Tests

| Command                                            | What                                                                                                                                                                                                                                                        |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @technova/backend test`             | unit tests (`src/**/__tests__/*.unit.spec.ts`), no DB                                                                                                                                                                                                       |
| `pnpm --filter @technova/backend test:integration` | `@medusajs/test-utils` HTTP and module tests (`integration-tests/**`, `src/**/__tests__/*.spec.ts`). Each run creates and drops its own throwaway DB (`medusa-integration-*`) on the compose Postgres; it never touches `medusa`. Needs `pnpm services:up`. |

## Staff roles and permissions (#281–#285)

- **Roles:** the ten default roles come from `packages/permissions/default-matrix.json` (owner-confirmed, data-model.md §2.9). `pnpm seed` creates or updates them (custom roles are never touched) and gives the **Owner** role to the first admin user, so run `user:bootstrap` before `seed` (re-run `seed` if the order was wrong). One role per user.
- **Enforcement:** `src/lib/rbac/guard.ts` runs on every `/admin/*` request after Medusa's login check. The route table (`src/lib/rbac/route-table.ts`) maps `METHOD path` to permission keys; **a route with no rule is Owner only**. Path segments match case-insensitively (as Medusa's router does); encoded `/` or `.`, backslashes, `;` and `//` are refused (400). A user with no role, a switched-off account or a deleted user gets 403 everywhere; secret API keys are refused; requests without a user reach only `/admin/invites/accept` and `/admin/feature-flags`. Denials are `403 {type: "not_allowed", message, required}` and log one line `[rbac] denied user=… role=… METHOD path required=… status=…` (no bodies, no query strings) for the monitoring alert. Customer export, payment refunds and credit lines also re-check their key on the exact route.
- **Request-dependent rules:** product text and media need `catalogue.edit_content`, but `handle`, `status` and any metadata other than `seo_title` / `seo_description` need `catalogue.edit` (`seo_noindex` also allowed with `content.publish`); a price (`unit_price`, `compare_at_unit_price`, `is_custom_price`, `custom_amount`) in a draft order or order edit also needs `prices.edit`; cancelling an order with a captured payment also needs `refunds.create`; mark-as-paid needs `payments.mark_paid`; system-default admin views need `settings.edit`.
- **Owner safety:** the last _active_ Owner (user exists, not switched off) cannot be demoted, switched off or deleted; the check runs under a lock with the change. Deleting a user removes their role and switches the account off (`user.deleted` subscriber).
- **Admin shell reads (#739):** `GET /admin/modules`, `/admin/layouts/configurations`, `/admin/layouts/:zone/configuration`, `/admin/search-indexes` and `/admin/cloud/announcements` are open to every signed-in staff member (no shop data); denying them made the dashboard retry in a loop on Settings pages. Their writes stay Owner only.
- **Order queue and batch invoices (security review M1):** `GET /admin/order-queue` follows the same rule as the core lists: without `customers.export` a role reads the first 200 rows of a result (`offset + limit ≤ 200`, else 403) and at most 31 days at a time (a wider or missing range is narrowed; the answer's `from` / `to` say what was used). `GET /admin/shipments` (#492) does the same, by the day the parcel was packed. `GET /admin/invoices` is limited to 30 requests per staff member in 15 minutes (429).
- **Staff login (L2):** `POST /auth/user/emailpass` allows 5 failed attempts per email and 10 per IP in 15 minutes, then 429; `GET` answers 405.
- **New admin route?** Add an exact rule to `ROUTE_TABLE`; the unit test `route-table.unit.spec.ts` fails CI for any route file under `src/api/admin` without one.
- **Cost price and margin:** only roles with `cost.view` get them; every admin JSON response is filtered (`COST_FIELDS`) for other roles. Without `customers.export`, the customer, order and draft-order lists return at most 50 rows a page and nothing past row 200 (`offset + limit ≤ 200`, else 403). By design, search and sort still find any single customer or order: the cap stops bulk copying, not lookups. Exports (`/admin/customers/export`, `/admin/orders/export`) need `customers.export`, because an order export holds every customer's email and addresses.
- **Draft orders:** setting a price (`unit_price`, `compare_at_unit_price`, `is_custom_price`, `custom_amount`, or a shipping `amount`) also needs `prices.edit`. Draft orders accept existing promotion codes; only the Owner creates codes (promotions are Owner only).
- **Export files:** `GET /admin/uploads/:id` returns a fresh download URL, so it needs the key of the export that made the file (customer and order exports `customers.export`, product exports `prices.view` (they contain prices), inventory exports `stock.view`; any other `private/` file or export `customers.export`). Export notifications (`/admin/notifications*`) lose their `file` link for roles that may not download it; for the others the stored URL (which expires after minutes) is replaced by the stable link `GET /admin/files/download?id=private/<name>`, which re-checks the export key and redirects to a freshly presigned URL. Product import chunks (`*.json`) are private too, and public uploads keep only their base name (no public key under `private/`). **Notifications on other channels than `feed`** (customer emails: recipient and data) need `customers.view` + `orders.view`; for everyone else the list is forced to `channel=feed` (`$or`/`$and` filters refused) and a single non-feed notification is 403. Medusa's export steps upload without `access`, so the R2 provider sends every file named `…-exports.<ext>` to the **private** bucket (`private/` key, presigned URLs only). Private ids contain one `/`: `GET /admin/uploads/private%2F<name>` is the only admin path where the guard accepts an encoded slash (safe characters only); everywhere else it stays 400.
- **Developer / our support:** assigning the Developer role switches the account off; the Owner switches it on (`POST /admin/users/:id/enable`) for a support session and off again afterwards.
- **Medusa Enterprise RBAC/audit** (`@medusajs/rbac`, `@medusajs/audit`) are proprietary and not used; their module keys `rbac` and `audit` are reserved, so ours are `staff_rbac` and `audit_log`. Core `/rbac/*` routes answer 404.
- **Core route map:** `route-table.unit.spec.ts` snapshots the requirement of every core Medusa admin route. After a Medusa upgrade, review the snapshot diff before updating it (`jest -u`).

## Search index (#161, ADR 0007)

- The backend **writes** the Meilisearch `products` index; the storefront reads it directly with the search-only key. Contract (fields, filters, facets, sorts): `docs/architecture/modules-and-apis.md` §2.1.
- Env: `MEILISEARCH_HOST`, `MEILISEARCH_API_KEY` (the backend key from `infra/scripts/deploy.sh`, limited to `products`). Without a host, syncing is skipped (dev without search).
- `CLIENT=<id> pnpm --filter @technova/backend search:reindex` applies the settings (synonyms: `src/lib/search/settings.ts` + optional `clients/<id>/search/synonyms.json`) and rebuilds every document; idempotent. Run it after the catalogue import.
- Subscriber `src/subscribers/search-sync.ts` re-indexes affected products on product, variant (price), category and inventory events. Failures are logged (`[search] sync failed`), never thrown.
- **Storefront revalidation (#737):** the same subscriber (plus price-list events) revalidates `product:<handle>` and `listing` through the signed `/api/revalidate` call (`src/lib/storefront-revalidate.ts`, needs `REVALIDATE_SECRET` and the storefront's address: `STOREFRONT_INTERNAL_URL`, or `STOREFRONT_URL` when that is unset). Changes within 1 s are sent as one call (≤ 100 tags each), so the go-live stock count is a handful of calls.
- Our own workflows that change brands, attribute values or price info end with `syncSearchStep({ brand_ids | product_ids | variant_ids })`. A nightly job (`src/jobs/search-reindex.ts`, 21:00 UTC = 03:00 Dhaka) runs the full reindex. `src/jobs/search-settings.ts` runs it within five minutes of an update that changed the index settings.
- `GET /store/categories/:handle/facets`: the category's facet definitions (contract in modules-and-apis §1.3).
- Never indexed: cost, margin, exact stock counts. Store product reads return `stock_state` `in` | `low` | `out` (+ `low_stock_qty` only when low) and never `inventory_quantity` (`src/lib/store-stock.ts`).

## Shop settings (#367, #627)

- Module `shop_settings` (service `getSetting(key)` → the validated value or `null`): keys `business`, `stock`, `demand`, `checkout`, `tax`, `order_alerts`. Schemas and seed defaults: `packages/clients/src/settings.ts`; contract: data-model.md §2.8.
- `pnpm seed` writes the first values from `clients/<id>/client.json`; existing keys are never overwritten.
- Admin: `GET /admin/settings/:key` → `{key, value}`, `POST /admin/settings/:key {value}` (whole value, validated, audited). `tax` is Owner only and updates Medusa's VAT rate and the BDT tax-inclusive preference in the same workflow; Content & SEO may save `business` when only `highlights` change.
- Store: `GET /store/settings/business` → `{business}` (all public: never put secrets there); `GET /store/settings/storefront` → delivery fees from the shipping options, plus `delivery.free_over`.
- Free home delivery (#964), `src/lib/free-delivery.ts`: optional, off on a fresh installation, and **not a stored setting**. The amount lives only in the prices of the home-delivery shipping options (every option of a "shipping" fulfillment set): beside each fee, a 0 price with the rule `item_total ≥ amount`. Medusa's own pricing then waives the fee in the checkout list, on the cart's shipping method when the cart changes, and on the order. `GET`/`POST /admin/settings/delivery` (admin Business & legal → Delivery; audited as `settings.delivery.update`) and Medusa's shipping-option price screen edit the same data. `delivery.free_over` on the Store API is an amount only when every home-delivery fee has such a waiver with one shared amount; otherwise `null`, so the shop never promises what checkout would not do. Saving on the Delivery tab replaces every `item_total` price on those options.
- A save of a storefront-visible key calls the storefront's `/api/revalidate` with tag `settings` (needs `REVALIDATE_SECRET` and `STOREFRONT_INTERNAL_URL`, or `STOREFRONT_URL` when that is unset; skipped with a warning otherwise).

- A new `stock.in_stock_min` (#314) also re-indexes search and revalidates every published product page and the listings, because the stock state of any product can change (`src/lib/stock-refresh.ts`, best effort).
- Only stock at locations linked to the shop's own sales channel counts (issue 1761, `sellableLocations` and `variantQty` in `src/lib/stock-state.ts`), as in Medusa's cart. Linking, unlinking or deleting a location refreshes the index and the pages the same way (`src/subscribers/stock-location-links.ts`). With no linked location nothing is shown as sold out: an alert is logged ([monitoring.md](../../docs/runbooks/monitoring.md)) and no "back in stock" email goes out.
- Admin screen: Settings → Business & legal → **Stock** tab (threshold, and the `demand` switches for Notify me and Request this product, #323).

## Stock count upload (#318)

- Admin: Inventory → **Stock count** (`stock.edit`: Owner, Manager, Warehouse / Stock, Developer). Download the sheet, upload the filled CSV, check the diff, apply.
- `GET /admin/stock-count/template` → `{csv}`; `POST /admin/stock-count/preview {csv}` → `{locations, counted, changes[], unchanged, correct[], issues[], token}` (changes nothing); `POST /admin/stock-count/apply {csv, token}` → `{batch_id, updated, unchanged, issues[]}`, or 409 when stock moved since the preview.
- Columns by header name: `sku`, `location` (may be blank with one stock location), `quantity` or `counted qty`; other columns are ignored, so the go-live count sheet (`count-sheet.csv`, #629) uploads as it is. The CSV reader and row rules are shared with that tool: `packages/clients/src/stock-count.ts`.
- Only rows in the file change; a blank quantity means "not counted" and is skipped. Rejected rows (unknown SKU, negative or non-digit quantity, duplicate, unknown location, stock not tracked) are listed and never applied.
- Levels are written by Medusa's `batchInventoryItemLevelsWorkflow`, so the inventory events re-index search and revalidate the storefront. One audit entry per changed level: action `stock.count`, `entity_type` `stock_count`, `entity_id` = the batch id (filter the Activity log by it). The same sheet again changes nothing.

## Audit log (#294)

- **Our writes** (roles, account on/off, cost, and settings next): the workflow ends with `recordAuditStep`. If the entry cannot be written, the workflow fails and the change is compensated (**fail-closed**). New workflows that change prices, stock, cost, settings or roles must end with this step.
- **Core Medusa writes:** `auditCoreWrites` (after the guard on `/admin/*`, same path normalisation) logs every successful non-GET request when the handler sends its response (also if the client has disconnected). Prices (variant, product and variant batches, price lists), stock (single and batch levels: the go-live count), order and payment status (`order.update`, `order.cancel` …) and tax rates get **before → after** snapshots (`SNAPSHOTS` in `src/lib/audit/core-writes.ts`); batch entries also keep the request. Customer routes record only the changed field names. Other routes record the validated request body. A failed write is retried 3 times, then a minimal entry (`after: {_unstorable: true}`) is written; only if that fails too, `[audit] ALERT …` is logged (the action and the record id only) (**fail-open**: the change already happened). `infra/scripts/log-alerts.sh` emails that line, at most once an hour.
- **Catalogue loader:** price and cost refreshes of existing products are written as `source: system` entries (`price.update`, `cost.update`, before → after).
- **Deep paging** (offset + limit over 200) through customers or orders is logged as `customers.list_deep` / `orders.list_deep`.
- Secrets are masked before storage: any key containing a word such as key, secret, token, pass…, credential, auth, signature, private, otp, pin, cvv, cookie or session (`isSecretKey`, split on `-`, `_` and camelCase). NUL characters are removed. `before` / `after` over 16 KB are cut and flagged `_truncated`.
- Append-only: there is no update or delete route, and DB triggers reject `UPDATE`, `DELETE` and `TRUNCATE` on `audit_entry` (TRUNCATE only with the session setting `technova.audit_allow_truncate = on`, which only the integration-test cleanup sets). The migration's `down()` refuses to drop a log that has entries.
- Read: `GET /admin/audit?action=price.&entity_id=…&from=…&to=…&limit=…&offset=…` (`audit.view`), newest first.

## Orders: COD calls, courier name, customer privacy (#343, #624)

- **COD confirmation calls:** `POST /admin/orders/:id/cod-call {outcome, note}` (`orders.edit`; outcome `confirmed` | `no_answer` | `call_again` | `cancel_requested`, note up to 500 characters). The server appends `{note, outcome, staff_id, staff_email, at}` to `metadata.cod_call` under a per-order lock (no client read-modify-write) and writes an `order.cod_call` audit entry in the same workflow (fail-closed).
- **Courier name:** Medusa's shipment workflow drops `metadata`, so `POST /admin/orders/:id/fulfillments/:fid/shipments` takes `additional_data: {courier}` (string, trimmed, max 60, optional; `orders.fulfil`) and the `shipmentCreated` hook (`src/workflows/hooks/shipment-courier.ts`) saves it as the fulfilment's `metadata.courier`.
- **Customers never see staff metadata:** the Store order routes (`/store/orders*`, `/store/customers/me/orders*`) keep only allowlisted `metadata` keys at any depth (`src/lib/order-privacy.ts`): `courier`, and `pickup_ready` reduced to `{at}`. Everything else (`cod_call`, future keys) is removed. Add a key there only if customers may see it.

## Customer login (phonepass, #213)

Customers sign in with a Bangladesh mobile number (or their email) and a password. The auth provider `phonepass` (`src/modules/auth-phonepass`) is the only customer login: core's `emailpass` is switched off for customers (`authMethodsPerActor` in `medusa-config.ts`; staff still use it). The routes and middlewares are in `src/lib/phonepass.ts` and `src/api/auth/customer/phonepass/`.

- **One account per number.** Numbers are stored as `01XXXXXXXXX` (`src/lib/bd-mobile.ts`; `01…`, `+8801…`, `8801…`, spaces, dashes and Bangla digits all normalise to it). The login is the provider identity's `entity_id`, and core's unique index on `provider_identity (entity_id, provider)` allows one login per number. A phonepass customer's phone is set from the login and cannot be changed or cleared in the store (`POST /store/customers/me` with another number, `null` or `""` → 400). Registering a number that any customer account already has is refused (409 `phone_taken`). Other login types (social login later) may add a number that no account has (409 otherwise). Registering with an email that an account already uses is refused too (409 `email_in_use`), before the login is made, so nothing half-made is left behind. `POST /store/customers` gives the same answer when the email got its account between the two calls.
- **Password:** 10–128 characters with at least one digit. Hashed with Node's scrypt (N=2^15, r=8, p=1, as emailpass) and a random salt, compared in constant time.
- **Unfinished sign-ups.** A phone login whose customer account was never made is deleted after a day by a nightly job (`src/jobs/prune-unfinished-signups.ts`), so the number can sign up again. A login with an account, a staff user or another way to sign in is never touched. `POST /store/customers` has a limit (429).
- **API** (no publishable key needed on `/auth/*`):

  | Call                                                                                   | Answer                                                                           |
  | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
  | `POST /auth/customer/phonepass/register {phone, password, email?}`                     | 200 `{token}` (registration token), 409 `{code: "phone_taken"}`, 400             |
  | `POST /store/customers {first_name, last_name, email?, …}` with that token             | 200 `{customer}`; email is optional for phonepass logins                         |
  | `POST /auth/customer/phonepass {identifier, password}` (phone in any format, or email) | 200 `{token}`, 401 "Wrong phone/email or password" (same for every failure), 429 |
  | `POST /auth/session` with the token                                                    | session cookie, as emailpass                                                     |
  | `POST /auth/customer/phonepass/reset-password {identifier, locale?: "en" \| "bn"}`     | always 201, before any lookup                                                    |
  | `POST /auth/customer/phonepass/update {token, password}`                               | 200, 401 (expired, used or not a reset token), 400                               |

- **Rate limits** (15-minute windows, `src/lib/rate-limit.ts`): login 5 failed attempts per account (counted on what was typed and again on the account's number, so a number and its email share the 5) and 30 per IP (only 401s count, counted atomically on entry and given back otherwise; many mobile users share one IP); register 5 per number, 20 per IP; reset 3 per identifier, 10 per IP; update 10 per IP. Identifiers are stored in Redis only as an HMAC keyed from `COOKIE_SECRET`. Core also logs in on `GET` with a JSON body, which would skip all of this: `GET /auth/customer/phonepass` and `/auth/customer/emailpass` answer 405, and Caddy lets only `POST` (and `OPTIONS`) through to `/auth/customer/*`.
- **Reset by email:** only accounts with an email get a link. It is valid for 30 minutes and works once (core's `auth_password_reset_token`, consumed on use); asking for a new link deletes the older ones. It is sent straight through Brevo (the `email` connector) to `/account/reset-password` or `/bn/account/reset-password`, so the link is never stored in a notification row or an event and never logged. Without a configured email connector, nothing is sent (a warning is logged). In production without `STOREFRONT_URL` nothing is sent either (an error is logged), rather than a link to the localhost fallback.
- **Phone-only accounts at the showroom** (no SMS at launch): staff cannot reset the password yet (issue 2000). Nobody in the admin can set, change or clear the email of a customer with an account: `POST /admin/customers/:id` answers 400 `account_email` and writes a `customer.email_edit_refused` audit entry (field names only). The customer changes it in the shop, with the current password. Guest customers' emails stay editable. Staff never see or set the password. Staff cannot change or clear a phonepass customer's phone in admin: `POST /admin/customers/:id` with another number answers 400 `phonepass_login_phone` (the login would stay on the old number) and writes a `customer.phone_edit_refused` audit entry (issue 778). Other customers' phones, and every other field, are editable as before.

**Threat assumptions:** an attacker can script the public routes and use many IPs; customers reuse weak passwords. The register route says when a number is taken (the design asks for "Sign in instead"), so it can confirm that a number has an account; it is rate-limited. Login and reset answers do not reveal whether an account exists. Tokens are Medusa JWTs (1 day): after a password change, older tokens can no longer be refreshed but stay valid until they expire (core behaviour, same as emailpass).

## Migrations and rollback

- Every custom module (`src/modules/*/migrations`) has a reversible migration: `npx medusa db:rollback <module>` (e.g. `brand`) runs its `down()` and drops that module's tables.
- **Module link tables are not part of a module's migrations.** `db:rollback brand` leaves the link table (`product_product_brand_brand`) and its rows in place; Medusa manages link tables with `db:sync-links` / `db:migrate`. To remove a link completely, delete its file in `src/links/`, then run `npx medusa db:sync-links` (it asks before dropping the table). Do this only on purpose: it deletes every product ↔ brand assignment.

## Files (R2, #22)

With `S3_BUCKET` set, files go to Cloudflare R2 through `src/modules/file-r2`: public media in the media bucket (served from `S3_FILE_URL`), **private files** (uploads with `access: "private"`, e.g. exports) in a separate private bucket under `private/`, reached only through presigned URLs valid `S3_PRIVATE_URL_SECONDS` (default 300). R2 has no per-object ACLs, so no ACL headers are sent. Without `S3_BUCKET` (local, tests) Medusa's local file provider is used. Env vars: `docs/architecture/environments.md` §3.1.

**Proxy:** Medusa sets Express `trust proxy` to `1` itself (`@medusajs/framework` express loader), which matches the single Caddy hop: `req.ip` (audit IP) comes from the `X-Forwarded-For` that Caddy sets from `CF-Connecting-IP`, and `req.secure` from `X-Forwarded-Proto`. If another proxy hop is ever added in front of Medusa, this must change.

## Notes

- `@technova/clients` is TypeScript ESM. Medusa runs it through Node 26's native type stripping (`ts-node` ignores `/packages/`), so the production image must include `packages/clients` and `clients/`. Likewise `packages/permissions` (its JSON is read at runtime).
- The admin build needs `@medusajs/*`, `@tanstack/react-query`, `react-i18next` and `react-router-dom` hoisted; the patterns are in the root `.npmrc`.
