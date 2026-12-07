# Modules and APIs

- **Status:** Proposed (3 Dec 2026). **Launch modules first** (TMEBD live on 10 Dec 2026). Post-launch modules are listed briefly at the end.
- **Related:** [data-model.md](data-model.md), [ADR 0002](adr/0002-medusa-commerce-engine.md), [ADR 0005](adr/0005-admin-api-first.md)

## Conventions (all modules)
- **Code lives in `apps/backend/src/`:**
  - `modules/<name>/` (models, service)
  - `links/<name>-*.ts`
  - `workflows/<name>/`
  - `api/store/...` and `api/admin/...`
  - `subscribers/`
  - `jobs/`
  - `admin/` (widgets, UI routes)
- **Writes go through workflows.** Every write is a workflow, so it gets compensation. Our own writes record their audit entry as a step of the same workflow (**fail-closed**). Core Medusa routes are audited by middleware and subscribers (**fail-open + Redis retry + alert**). The owner approves this rule (#294).
- **Admin routes** sit behind Cloudflare Access (`admin.<domain>`), the Medusa user session, and the permission middleware (§1.7). Every route below names its permission key. A CI check fails on any `/admin/*` route with no mapping.
- **Store routes** use the publishable key header. Public `POST` routes are rate-limited (Redis counter per IP + identifier) and checked with a honeypot field. Captcha is post-launch unless abuse appears.
- **Events:** our modules emit `<module>.<entity>.<action>`. Subscribers run in the **worker**.
- **Revalidation:** every catalogue-affecting event goes through the worker's 10 s batch, which reindexes Meilisearch, calls storefront `/api/revalidate`, and purges the PDP URL (ADR 0006).

## 1. Launch modules

### 1.1 `brand`: backend-engineer · #299, #59
| Kind | Items |
|---|---|
| Links | `product` *—1 `brand` |
| Workflows | `create-brand`, `update-brand`, `delete-brand` (blocked while products are linked), `link-product-brand` |
| Admin API | `GET/POST /admin/brands`, `GET/POST/DELETE /admin/brands/:id` (`catalogue.view` / `catalogue.edit`); brand id accepted on `POST /admin/products/:id` through `additional_data` (`catalogue.edit`) |
| Store API | `GET /store/brands`, `GET /store/brands/:handle`; product reads accept `fields=+brand.*` |
| Events → subscribers | `brand.updated` → revalidate `brand:{handle}`, reindex the brand's products |
| Admin UI | route `Catalogue → Brands`; widget `product.details.side.after` (brand picker) |

### 1.2 `pricing_extras` (cost and card price): backend-engineer · #300, #301, #285
| Kind | Items |
|---|---|
| Links | `product_variant` 1—1 `variant_cost`; `product_variant` 1—1 `variant_price_info` |
| Workflows | `update-variant-prices`: Medusa price + `card_amount` + `call_for_price` + `price_updated_at` + audit, in one workflow. `set-variant-cost`: cost + audit. |
| Admin API | `GET /admin/variants/:id/pricing` (`prices.view`; adds `cost`, `margin_pct` only with `cost.view`). `POST /admin/variants/:id/pricing {card_amount, call_for_price}` (`prices.edit`; a card price needs a cash price and must lie between it and 1.5 × it; workflow `update-variant-price-info`, audited `price.update`; call for price removes the cash price as the import does; the cash price itself is edited through core Medusa variant prices; answers like GET). `POST /admin/variants/:id/cost` (`cost.edit`). |
| Store API | none of our own. `card_amount` and `call_for_price` are added to product reads through a read-only link field. **Cost is never on any store route.** |
| Events | `pricing.variant.updated` → batch (reindex + revalidate + PDP purge) |
| Field stripping | a response serializer on every admin route that can return variants (core product routes included) removes `variant_cost` fields unless the user has `cost.view`. CSV export goes through our export route, which applies the same rule. |
| Admin UI | widget `product_variant.details.after`: cash price, card price, call for price; cost and margin only with `cost.view` |

### 1.2b Flash deals (no module: a marked sale price list) · issue 1073

Owner decision, 7 Dec 2026: a flash deal **is** a Medusa sale price list, so the deal price is the price cart and checkout charge. Nothing is stored outside the list (`apps/backend/src/lib/flash-deal.ts`).

| | |
|---|---|
| Mark | `metadata.flash_deal = true` on the price list (price lists have metadata since Medusa 2.14.2; a title convention would break on a rename, and price-list rules change who gets the price). Deal quantity per product: `metadata.flash_quantities = { <product id>: units }`. Prices taken out when a product sold out: `metadata.flash_sold_out = { <product id>: [{ variant_id, amount, currency_code, min_quantity, max_quantity, rules }] }`. |
| Live | status `active`, type `sale`, marked, **no price-list rules** (a list for a customer group is refused when marking and never served, so its products and counts cannot reach anonymous callers), and `starts_at` ≤ now < `ends_at` (both dates required). Several live at once: the one that **ends first** is shown, then the one that started first, then the lower id. |
| Claimed | Units of the product on real orders created from `starts_at` (not draft, not cancelled), capped at the quantity. Counted in SQL from `order_line_item` by `product_id` (its index), joined to the order at its current version; the public route reuses a count for 30 s, the admin widget always counts. Returned or refunded units still count. With nothing left the storefront says "All claimed", never "0 left". No quantity: `null`, and the storefront shows no bar. |
| Cap | **The quantity is a cap** (owner, 7 Dec 2026). Workflow `sync-flash-deal-sold-out`: when a product's claimed units reach its quantity, its prices are removed from the list (the normal price applies and its card leaves the deal row, because cards need a price from the deal list) and saved in `flash_sold_out`; when that stops being true (staff raise or remove the quantity, an order is cancelled, the mark is switched off) they are put back. Runs in a subscriber after `order.placed` and `order.canceled` for the order's products (system actor, fresh count) and after every widget save (the staff member). Audited as `price_list.flash_deal.sold_out` / `.restored` with the prices; a failed audit write undoes the change. Then the products are re-indexed and their storefront tags revalidated. Idempotent, and serialised per list inside one backend process. **Not solved:** a cart priced just before the last unit sold may still complete at the deal price, and two backend processes are not serialised against each other. A sold-out product stays in the Store response (`sold_out: true`) so its units stay in the bar. |
| Store API | `GET /store/flash-deals` → `{flash_deal: {id, starts_at, ends_at, products: [{id, quantity, claimed, sold_out}]} \| null}`. Storefront cache tag `listing` (the deal record also expires after 60 s). Only products that are published and in the publishable key's sales channel are named. Known exposure: per-product `quantity` and `claimed` are public, so anyone can read how many units of a deal product sold since the start. The storefront reads the first 100 products of a deal. The storefront shows a product only while its `calculated_price.calculated_price.price_list_id` is the deal's `id`. |
| Admin API | `GET /admin/price-lists/:id/flash-deal` (`prices.view`), `POST … {flash_deal?, quantities?}` (`prices.edit`; workflow `update-price-list-flash-deal`, audited `price_list.flash_deal.update`, in `SELF_AUDITED`). Widget "Flash deal" on the price list page. |
| Timing | Price-list edits already revalidate `listing` (search-sync subscriber). Job `flash-deal-boundaries` (every minute) sets a timer for each start and end between the previous run's horizon and a minute from now (a late run leaves no gap): re-indexes the list's products and revalidates the storefront. The storefront also compares `ends_at` with the clock on every render and hides the section in the browser at zero. |
| Storefront | Home section (T-01 198:144, TM-01 198:10595) and `/deals` (indexable and in the pages sitemap only while a deal is live; otherwise `noindex, follow`). `deals` is a reserved product slug. |

### 1.3 `attribute` (filters and specs): backend-engineer · #302, #310, #155
| Kind | Items |
|---|---|
| Links | `product_category` 1—* `category_attribute`; `product` 1—* `product_attribute_value` |
| Workflows | `upsert-attribute`, `set-category-attributes` (order, facet on/off), `set-product-attribute-values` (typed validation against the attribute), `update-category-facet-display` (display only, issue 969) |
| Admin API | Built (#302): `GET /admin/attributes` (`?category_id=` → that category's attributes in facet order with `{rank, is_facet, display}`) (`catalogue.view`); `GET /admin/products/:id/attributes` → `{attributes, values}` (the categories' attributes plus any the product already has a value for) (`catalogue.view`); `POST /admin/products/:id/attributes {values:[{attribute_id, value}]}` = full replace, typed validation, audited `product.attributes.update`, emits `attribute.product.updated {product_id}` (`catalogue.edit_content` or `catalogue.edit`). `POST /admin/categories/:id/attributes {attribute_id, display}` (`catalogue.edit`, issue 969) sets that link's `display` to `checkbox`, `range` or `chip`; workflow `update-category-facet-display`; audited `category.attributes.update` on the category. Not built yet: `POST /admin/attributes`, `POST /admin/attributes/:id`, and editing `rank` or `is_facet` (`GET /admin/attributes?category_id=` already returns them) |
| Store API | `GET /store/categories/:handle/facets` (publishable key) → `{category: {id, handle}, facets: [{key, label: {en, bn}, type, unit, display: "checkbox" \| "range" \| "chip" (`chip` = pill chips in the filter sidebar, issues 887 and 969), options: [{value, label: {en, bn}}] \| null}]}`: the category's `is_facet` attributes in `rank` order; `key` = Meilisearch `attrs.<key>`. Brand, price and stock facets are generic (not listed). 404 for an unknown or inactive category. Counts come from Meilisearch. Product reads accept `fields=+attribute_values.*,+attribute_values.attribute.*` (incl. `options`). |
| Events | `attribute.category.updated` → update Meilisearch `filterableAttributes`; `attribute.product.updated` → batch |
| Admin UI | route `Catalogue → Attributes`; widgets `product_category.details.after` (facets), `product.details.after` (spec values) |

### 1.3b Page content in `metadata`: admin-engineer · issues 309, 304, 303
Staff-written text for category and product pages. There is **no module**: the values live in the Medusa `metadata` keys the storefront already reads (the `category_content` and `seo_override` modules of data-model.md are still post-launch). One set of rules, `@technova/clients/content-rules` (read side: `safeOgImage`, `specPdfUrl`, the length caps) and `@technova/clients/content` (the strict zod schemas built on them), is used by the storefront readers, the admin routes and the admin widgets.

| Kind | Items |
|---|---|
| Keys (category) | `description` (the category's own column, English intro), metadata `name_bn` (Bangla name and page heading), `description_bn`, `note`, `note_bn`, `bottom_heading` and `bottom_text` (`{en,bn}`), `faqs` (`[{q:{en,bn}, a:{en,bn}}]`, at most 12), `seo_title`, `seo_description`, `seo_title_bn`, `seo_description_bn`, `og_image` |
| Keys (product SEO) | metadata `seo_title`, `seo_description`, `seo_title_bn`, `seo_description_bn`, `og_image`. `seo_noindex` stays on core `POST /admin/products/:id` |
| Keys (product notes) | metadata `pros`, `cons`, `best_for`, `in_box` (lists of one-line notes, at most 10 of 200 characters), `summary_bn`, `compare_with` (handles of other products that exist, at most 3), `spec_pdf` (https link to a `.pdf`) |
| Workflows | `update-category-page-content`, `update-product-page-content`: read → update (the product through Medusa's own update workflow; the category through our own step, because Medusa 2.23.1 does not restore category metadata on undo; both emit the usual updated event, so reindex and revalidation follow) → audit entry with before and after of the keys sent. A failed audit write undoes the update |
| Admin API | `POST /admin/categories/:id/content` (`catalogue.edit`, or `catalogue.edit_content` + `content.publish`; audited `category.content.update`; revalidates `listing` and `category:{handle}`). `POST /admin/products/:id/seo` and `POST /admin/products/:id/content` (`catalogue.edit_content` or `catalogue.edit`; audited `product.seo.update` / `product.content.update`; an unknown `compare_with` handle → 400). Bodies are patches: only the keys sent change, `""` or `[]` removes a key. Strict: unknown keys, HTML tags, text over the caps (title 120, description 320, note 80), an `og_image` that is not https or a site path, a bottom block or FAQ row without both parts in a language → 400 |
| Core route | content editors can no longer write `seo_title` / `seo_description` as raw metadata on `POST /admin/products/:id` (only `seo_noindex`, with `content.publish`). `catalogue.edit` can still edit raw metadata in Medusa's own metadata editor; the storefront ignores a value that breaks the rules |
| Store API | none of our own: the keys are returned by core `GET /store/product-categories` and `GET /store/products` (`fields=…,metadata`) |
| Admin UI | widget `product_category.details.after` "Category page text" (replaces the note-only widget); widget `product.details.side.after` "Search engines (SEO)"; widget `product.details.after` "Our notes on this product" |

### 1.3c Products overview: admin-engineer · issue 306
| Kind | Items |
|---|---|
| Admin API | `GET /admin/products-overview?tab=&q=&limit=&offset=` (`catalogue.view`) → `{products, count, counts, stock}`. Tabs: `all`, `published`, `draft`, `low_stock`, `out_of_stock`, `missing_seo` (no `seo_title` or no `seo_description`), `missing_content` (no description), `needs_photo` (`needs_photo` flag or no thumbnail), `noindex` (`seo_noindex`). `q` matches name, handle or SKU; `counts` are per tab for that search. Stock states and the two stock tabs only with `stock.view` (403 otherwise). No new storage: `lib/products-overview.ts` reads every product and filters in memory, with the shop's own stock state (`lib/stock-state.ts`) |
| Admin UI | route `Products → Products overview`: tabs with counts, search, table (product, SKU, stock, to-do badges, status); a row opens Medusa's product page |

### 1.4 Stock state (no module at launch): backend-engineer · #182, #183
| Kind | Items |
|---|---|
| Logic | a `getStockState(variantIds)` helper in `apps/backend/src/lib/stock-state.ts`: sums `available_quantity` over the `web` channel's locations and applies the `shop_settings.stock` thresholds (`in_stock_min` default 4) → `in_stock` / `low_stock` (with N) / `out_of_stock` |
| Store API | `/store/products` and `/store/products/:id` return `stock_state` (`in` | `low` | `out`) on each product and variant, plus `low_stock_qty` **only when low**; `inventory_quantity` is removed even when requested (`src/lib/store-stock.ts`) |
| Events | `inventory-level.updated`, `reservation-item.created/deleted` → batch; if the state changed → reindex + revalidate + PDP purge; `out_of_stock → in/low` → emits `stock.restocked {variant_id}` for `demand` |

### 1.5 `demand` (notify me, request this product): backend-engineer (API) + storefront-engineer (forms) + admin-engineer (board) · #321–#324, #185, #186
| Kind | Items |
|---|---|
| Links | none: `variant_id`, `product_id`, `customer_id` are plain ids (no link, so demand PII can never be pulled into a product read) |
| Workflows | `create-stock-alert` (one active alert per variant + email; a repeat answers the same), `create-product-request`, `update-product-request` + `update-stock-alert-status` (audited), `demand-back-in-stock` (active alerts of variants that now have stock → `sending`, oldest first; once marked they are not active, so a later stock change sends nothing) |
| Store API | `POST /store/demand/alerts {variant_id, email, phone?, locale?}`, `POST /store/demand/requests {variant_id?\|product_id?\|product_text?, quantity, name, phone, email?, note?, locale?}`: no account (a signed-in customer is linked), BD mobile via `normalizeBdMobile`, honeypot field `website`, rate-limited per IP before validation, then per IP and per contact (Redis; bounded in-memory fallback); answer `201 {ok: true}` only. Customer self-service (`/store/customers/me/stock-alerts`) post-launch |
| Store API (contact) | `POST /store/contact {name, phone?\|email?, order_number?, message, locale?}` (#248): no account, at least one of mobile or email, strict caps (message 2000), honeypot field `website`, rate-limited per IP before validation, then per IP and per reply address (10 / 3 per hour). Emails the `order_alerts` recipients through the `email` connector (nothing stored, no personal data logged); `503` when no connector or recipient is set (the form then tells the visitor to phone the hotline) or when Brevo refuses; `201 {ok: true}` otherwise |
| Admin API | `GET /admin/demand/summary` → `{alerts_active, requests_open, requests_called, created_last_7d}`; `GET /admin/demand/alerts` and `GET /admin/demand/requests` (`?status&q&limit&offset`; `status` may be a comma list; `q` matches name, phone, email, product) (`demand.view`; **without `customers.view` rows carry no name/phone/email or customer note (staff note stays) and `q` matches the product only**); `POST /admin/demand/requests/:id {status?, note?}` (`note` = staff note) and `POST /admin/demand/alerts/:id {status}` (`demand.edit`, audited) |
| Events | `demand.stock_alert.created`, `demand.product_request.created` `{id}` → email to staff; `demand.stock_alert.back_in_stock {id}` (one per alert) → the email provider sends it and sets the alert `notified` + `notified_at`. Triggered by `inventory-level.created/updated` and `reservation-item.deleted` (no `stock.restocked` event needed) |
| Jobs | none at launch |
| Admin UI | route `Demand` (KPIs + table); settings in `Settings → Business & legal → Stock` |

### 1.6 `shop_settings` (business details and store rules; renamed from `settings` because Medusa 2.23 core ships `@medusajs/settings`): backend-engineer + admin-engineer · #367, #323, #369
| Kind | Items |
|---|---|
| Keys at launch | `business` (#367, contract in data-model.md §2.8), `stock` (`in_stock_min`), `demand` (`notify_me`, `product_requests` switches), `checkout` (`cod_confirm_note` EN/বাংলা), `tax` (`vat_rate_pct`, `prices_include_tax`; kept in sync with Medusa's VAT rate and BDT price preference), `order_alerts` (`emails`; the only place order-alert recipients live), `couriers` (`tracking_url_templates` per courier slug, https with `{tracking_number}`). Schemas: `packages/clients/src/settings.ts` (shared with the storefront) |
| Workflows | `update-shop-setting` (save + Medusa tax sync for `tax` + audit step, fail-closed); `seedSettings` in `pnpm seed` (from `clients/<id>/client.json`, never overwrites) |
| Admin API | `GET /admin/settings/:key` → `{key, value}` (`settings.view`; `business` also `content.publish`); `POST /admin/settings/:key {value}` → whole value, 400 with readable errors (`settings.edit`; `tax` Owner only; a `business` save that changes only `highlights` also `content.publish`) |
| Store API | `GET /store/settings/business` → `{business}` (the whole value: it is public; never put secrets in it); `GET /store/settings/storefront` → `{storefront: {delivery: {inside_dhaka, outside_dhaka, pickup, free_over}, demand: {notify_me, product_requests}}}`: delivery read live from the seeded shipping options, `free_over` (#964: taka or `null`) derived from the same options' prices: an amount only when every home-delivery option has, beside each fee, a 0 price with the rule `item_total ≥ amount` and the amount is the same everywhere, so Medusa itself prices delivery at 0 in checkout and on the order. Not a stored setting: `GET`/`POST /admin/settings/delivery` (admin Delivery tab, audited `settings.delivery.update`) reads and writes those prices, `demand` from the `demand` setting (off = the storefront hides the button and the store route answers 400, #323). `payment_marks` (from `bkash`, `nagad`, `rocket`, `visa`, `mastercard`, `amex`) and `payment_gateway` (the card gateway's name or `null`) for the footer (#945): never stored, worked out by `paymentMarks` from the gateways the payment step offers (`offeredGateways`: "Show at checkout" on, every key saved, provider enabled on the store's default region), so a gateway switched off is gone from checkout and footer together; bKash → `bkash`, SSLCOMMERZ → the three card marks. Cache tag `settings` (a business or integration save revalidates it) |
| Revalidation | after a save of `business`, `stock`, `demand`, `checkout` or `tax`: signed `POST <STOREFRONT_INTERNAL_URL>/api/revalidate {tags: ["settings"]}` (best effort). Cloudflare purge-everything for header/footer changes is post-launch |
| Admin UI | settings route `Business & legal` with tabs (details, order alerts, `Stock` = threshold + demand switches, VAT, couriers, integrations) |

### 1.7 `staff_rbac` (minimal; not `rbac`, which Medusa 2.23 core reserves for its Enterprise RBAC module): backend-engineer, security-engineer review · #281, #282, #284, #285
| Kind | Items |
|---|---|
| Links | `user` 1—1 `user_role`; `user` 1—1 `staff_security` |
| Source of truth | `packages/permissions/default-matrix.json` (proposal, data-model.md §2.9) |
| Workflows | `seed-roles` (10 roles; updates default roles, never custom), `assign-role` (+ audit), `disable-user` (+ revoke sessions + audit) |
| Middleware | `apps/backend/src/lib/rbac/route-table.ts` + guard on `/admin/*` in `src/api/middlewares.ts`: route table `METHOD path → key` for **all** core and custom `/admin/*` routes, deny by default (unmapped → Owner only), 403 with a readable reason. A disabled-user check. Login lockout on `POST /auth/user/emailpass` is post-launch (Cloudflare Access is the gate at launch). Core `/rbac/*` routes answer 404. |
| Admin API | `GET /admin/me/permissions` (any signed-in user); `GET /admin/roles` (`staff.manage`); `POST /admin/users/:id/role` (`staff.manage`, or `staff.invite_limited` for the Sales/Warehouse roles); `POST /admin/users/:id/disable` and `/enable` (`staff.manage`); assigning Developer switches the account off; `GET /admin/staff` → `{staff:[{id,email,first_name,last_name,role,disabled,created_at}]}` and `POST /admin/staff/invites {email, role}` → `{invite:{id,email,role,expires_at,accepted}}` (no token: the invite email carries it) (`staff.manage`, or `staff.invite_limited` for Sales/Warehouse; nobody is invited as Owner; audited `staff.invite`). The role is kept server-side (`staff_invite_role`, #286) and given by the `invite.accepted` subscriber; core `POST /admin/invites` needs `staff.manage` and gives no role, and the account always gets the invited email |
| Admin UI | settings route `Roles & staff` (list, assign role, disable); `usePermission(key)` hook so our widgets hide what a role cannot use |
| Tests | matrix-driven: for each of the 10 roles × each mapped route, the expected 200/403 (#296) |
| Post-launch | location scope, break-glass grants, custom-role editor, invite preview, Payload SSO |

### 1.8 `audit_log` (not `audit`, reserved by Medusa 2.23 core for its Enterprise audit module): backend-engineer · #294, #295
| Kind | Items |
|---|---|
| Service | `recordAudit(container, {actor, action, entity_type, entity_id, before, after, source})` (`src/lib/audit/record.ts`) with secrets masked; append-only (no update/delete route; a DB trigger rejects UPDATE and DELETE) |
| Capture | (a) the step `recordAuditStep` at the end of our workflows (fail-closed: if it fails the change is compensated); (b) middleware on non-GET core `/admin/*` routes (`src/lib/audit/core-writes.ts`), fired when the handler responds: before → after snapshots for prices (incl. batches and price lists), stock levels (incl. batches), order/payment status and tax rates; customer routes store field names only; other routes the validated body; fail-open: 3 in-process retries, a minimal entry, then an `[audit] ALERT` log line without values; (c) the catalogue loader writes `source: system` price/cost entries. Login events, the CSV export and Payload ingest are post-launch. |
| Admin API | `GET /admin/audit` with filters `actor_user_id`, `action` (exact or prefix ending in "."), `entity_type`, `entity_id`, `source`, `from`, `to`, `limit` ≤ 200, `offset` (`audit.view`). Post-launch: `GET /admin/audit/export.csv` (`audit.export`), `POST /admin/audit/ingest` (Payload) |
| Admin UI | settings route `Activity log` |

### 1.9 `theme`: backend-engineer + admin-engineer + storefront-engineer · #354, #355, #358
**As built for launch (4 Dec 2026):** no separate module, drafts or versions. Theme & Layout is the `theme` key of `shop_settings` (§1.6): a save is validated, audited (`settings.theme.update`, before and after) and live at once. Drafts, versions, rollback and the preview token are post-launch.

| Kind | Items |
|---|---|
| Value | `{palette, hero, flags: {installation, shopper_dark_mode}}` (`hero` = `a`, `b` or `c`, the home hero version, issue 138; a value saved without it is hero A): only what is designed in Figma (lead decision, 4 Dec 2026; card style, corners and heading fonts join the schema once they are drawn). Schema and the flag registry (`FEATURE_FLAGS`): `packages/clients/src/settings.ts`. `palette` must be an id from `clients/<id>/theme.json` (the designed Figma modes); anything else is `400` |
| Admin API | `GET /admin/settings/theme` (`theme.view`; `null` until the shop saves); `POST /admin/settings/theme {value}` (`theme.edit` + `theme.publish`); `GET /admin/theme/options` → `{palettes, defaults}` (`theme.view`) |
| Store API | `GET /store/settings/storefront` → `storefront.theme` (the saved value or `null` = the look the storefront was built with) |
| Revalidation | storefront tag `settings` |
| Seed | `seedSettings` writes `defaultTheme(client)` (the client's own palette) where the key is missing |
| Admin UI | route `Theme & Layout` (designed options only) |

### 1.10 `integrations` (minimal: encrypted keys): integrations-engineer · #432
| Kind | Items |
|---|---|
| Launch use | the email provider (Brevo or Resend free tier) for order emails, demand notices and staff invites. Later: social login keys, gateways, couriers, SMS. |
| Service | `getConfig(slug)` (server-only, decrypted with `SETTINGS_ENCRYPTION_KEY`); writes through the `update-integration-connector` workflow (secrets encrypted in the route, so only ciphertext reaches the workflow) |
| Admin API | `GET /admin/integrations` (`integrations.keys.view_status`: status only, secrets masked `••••1234`); `POST /admin/integrations/:slug` (`integrations.keys.edit`; write-only secret fields; audited without the values); `POST /admin/integrations/:slug/test` |
| Notification provider | a Medusa notification provider `email-brevo` (or `email-resend`) that reads its key from this store at send time. Order emails: `order.placed`, `order.canceled`, `order.fulfillment_created` (tracking number), COD confirmation; templates are code (React Email or MJML) with EN + বাংলা |
| Admin UI | settings route `Integrations` (email card only at launch) |
| Courier APIs (#465, #468, #471) | Connectors `pathao` and `steadfast` (mode `off` / `sandbox` / `live`; off until every key is saved). Providers in `apps/backend/src/lib/courier-api/` share one interface (`book`, `track`). `POST /admin/orders/:id/fulfillments/:fulfillment_id/courier-booking {courier}` (`orders.fulfil`, audited as `courier.book`, ids only): books the parcel and marks the fulfilment shipped with the courier's tracking number; 400 when the courier is off, 422 with the courier's reason when it refuses. `GET /admin/couriers` adds `api: true` for a courier that is on. The booking lives on `fulfillment.metadata.courier_booking` (staff only). Job `courier-status` (every 15 min) polls booked parcels and marks "delivered". No webhook route. Runbook: `docs/runbooks/courier-api.md` |

### 1.11 `identity` + `phonepass` auth provider: backend-engineer, security-engineer review · #213, #214–#216
| Kind | Items |
|---|---|
| Module | `customer_phone` (unique `phone_e164`), linked to `customer` |
| Auth provider | `phonepass` (extends `AbstractAuthModuleProvider`): register/authenticate with **phone or email + password**; normalises BD numbers to `+8801XXXXXXXXX`; error `phone_taken`. `http.authMethodsPerActor`: customer → `phonepass` (+ `emailpass` for reset), user → `emailpass` only. `requireActorAssociation: true`. |
| Workflows | `register-customer-with-phone` (create customer + phone row + auth identity in one workflow, compensated) |
| Store API | core `POST /auth/customer/phonepass/register`, `POST /auth/customer/phonepass`; ours `POST /store/customers/phone-available` (rate-limited, returns a boolean only) |
| Password reset | email link via core `emailpass` reset (#216); SMS reset after launch |
| Post-launch | Google/Facebook/Apple + add-mobile step (#217), OTP (#536) |

### 1.12 Core Medusa used as-is at launch (configuration, no module)
| Need | How | Owner |
|---|---|---|
| COD | `pp_system_default`; order lands as "COD – awaiting confirmation"; staff confirm by phone (`orders.edit`) | backend-engineer |
| Pay at showroom | a second manual payment provider (`pp_showroom`, ~20 lines), shown only with store pickup | integrations-engineer |
| Store pickup | a shipping option on the showroom location (price 0) | backend-engineer |
| Home delivery, manual courier | a manual fulfilment provider with delivery options and fees per zone (Dhaka / outside Dhaka) from seed; staff create the fulfilment and enter the courier name + tracking number (core fulfilment labels) → `order.fulfillment_created` email | backend-engineer |
| VAT | the Medusa tax region `bd` default rate, seeded from `client.json` `seed.tax` and edited in Medusa admin (product-owner decision 3 Dec 2026; a `shop_settings` sync may come later) | backend-engineer |
| One stock location | seed "Showroom" linked to the `web` sales channel | backend-engineer |
| Search sync | `src/lib/search/*` (small HTTP client, document builder, settings) + subscriber `search-sync` + `pnpm --filter @technova/backend search:reindex` (ADR 0007; contract in §2.1) + nightly job `src/jobs/search-reindex.ts` | backend-engineer |
| Revalidation | worker subscriber → storefront `/api/revalidate` (HMAC) + Cloudflare URL purge (ADR 0006) | backend-engineer + storefront-engineer |
| Import | `import-erp-catalogue` workflow (idempotent per `external_id`) + `pnpm --filter backend import:tmebd` script (#57, #64, #67) | data-engineer |

## 2. Storefront data layer (`apps/storefront/lib/data/*`): storefront-engineer · #129, #130
| Source | Used for | How | Cache tags |
|---|---|---|---|
| **Medusa Store API** (JS SDK, publishable key, region `bd`) | categories, products, prices, `stock_state`, brands, facet definitions, settings, theme, cart, checkout, customer account, demand forms | server components via `lib/data/*.ts`; cart, checkout and account calls are uncached server actions or route handlers | `product:{handle}`, `category:{handle}`, `brand:{handle}`, `listing`, `settings`, `theme` |
| **Meilisearch** | search page, autocomplete, category listings + facet counts | server: `lib/search.ts` with the search key; browser: autocomplete via `/search/*` (Caddy allows two paths only) | `listing` (server reads) |
| **Payload Local API** (in-process) | pages, blog, FAQ, hero, menus | `getPayload()` with `overrideAccess: false`, `draft: false`, wrapped in `unstable_cache` | `cms:{collection}:{slug}`, `menu`, `home` |
| **Own route handlers** | `POST /api/revalidate` (HMAC), `GET /api/me/cart-count`, `/checkout/payment/return` (post-launch gateways) | | none |

Rules:
- Locale comes from the route (`/` or `/bn`) and is passed to every read (Medusa translations, Payload `locale`, Meilisearch `*_bn` fields).
- No component calls `fetch` directly; everything goes through `lib/data` (one place for tags and errors).
- Errors: network → 503 page; not found → `notFound()`.

### 2.1 Search index contract (#161, #155; ADR 0007), set 3 Dec 2026
The storefront queries Meilisearch **directly** (server: `lib/search.ts`; browser autocomplete via Caddy), with the search-only key limited to index `products`. There is **no** backend search route. The backend only writes the index (`MEILISEARCH_HOST` + `MEILISEARCH_API_KEY` = the backend-scoped key).

**Index** `products`, primary key `id`, one document per **published** product (drafts, deleted and unpublished products are removed).

| Field | Type | Search | Filter | Sort | Notes |
|---|---|---|---|---|---|
| `id`, `handle` | string | | | | link: `/{handle}` |
| `title` | string | yes (3rd) | | | English at launch |
| `model_number` | string \| null | yes (1st) | | | from product `metadata.model_number` |
| `model_compact` | string \| null | yes (2nd, no typos) | | | lower case, `-` `/` `.` `_` spaces removed: `ipc3612` finds `IPC3612LB-AF28K-DL` |
| `brand`, `brand_handle` | string \| null | `brand` yes | `brand_handle` | | facet on `brand_handle`; names from `/store/brands` |
| `category_ids`, `category_handles` | string[] | | yes | | the product's categories **and all ancestors** (a parent facet works) |
| `category_names_en`, `category_names_bn` | string[] | yes | | | `name_bn` from category metadata |
| `category_paths` | string[] | | | | `"CCTV > IP Camera"`, one per assigned category (display) |
| `attrs.<key>` | string \| string[] \| number \| boolean | | yes (any key) | | typed attribute values: `enum`/`text` string, `enum_multi` string[], `number` number (use `>=`, `<=`, `TO`), `boolean`. Keys and labels `{en,bn}` from the attribute definitions |
| `price` | number \| null | | yes | yes | lowest of the variants' **calculated** prices, whole BDT: Medusa's own calculation for the store's default region and currency, the same `calculated_price` the Store API returns to the product page and checkout (an active sale applied); `null` when call for price or unpriced (sorts last) |
| `call_for_price` | boolean | | yes | | hide price and Add to cart |
| `stock_state` | `in` \| `low` \| `out` | | yes | | same values as the Store API; from stock summed over locations vs `shop_settings.stock.in_stock_min` (default 4) |
| `in_stock` | boolean | | yes | yes | `stock_state != out` ("In stock only" toggle; first key of the price and newest sorts) |
| `stock_rank` | 0 \| 1 \| 2 | | | yes | in, low, out; last ranking rule, so out of stock sorts last |
| `seo_noindex` | boolean | | yes | | |
| `per_metre` | boolean | | | | sold by the metre (product `metadata.unit = "m"`): cards show "per metre" after the price, as the product page does |
| `discontinued` | boolean | | | | the maker stopped the model (product `metadata.manufacturer_discontinued = true`): a sold-out card offers no Notify me, as the product page does |
| `key_specs` | string[] | | | | the card's spec lines: up to 3 `"Label: value"` strings from product `metadata.key_specs`, in its order (text and number values only), exactly as the storefront builds them from the Store API |
| `warranty_months` | number \| null | | | | product `metadata.warranty` in months; `null` when none. Above 0, an in-stock card says "official warranty" |
| `variant_id` | string, optional | | | | only when the product has **exactly one** variant: Add to Cart and Quick view on a card use it with no lookup. Absent for several variants |
| `has_options` | boolean | | | | the product has more than one variant: the card links to the product page ("Choose Options") and never adds a variant for the shopper |
| `compare_at` | number, optional | | | | former price while on sale: the `original_amount` of the variant that gives `price`, when above it, as the Store API card derives it. Which sale applies is decided by Medusa's price calculation only (the index holds no second copy of that logic). Absent otherwise. Needs `search:reindex` |
| `needs_photo` | boolean | | | | product `metadata.needs_photo`: the card shows the placeholder whatever `thumbnail` holds, as the Store API card does. Needs `search:reindex` |
| `thumbnail` | string \| null | | | | |
| `created_at` | number | | | yes | Unix seconds ("Newest") |

**Never in the index:** cost, margin, supplier, the exact stock quantity (no `inventory_quantity`, no counts; `low_stock_qty` only on the Store API).

**Settings:** ranking rules `words, sort, typo, proximity, attribute, exactness, stock_rank:asc` (relevance first, exact model wins; a caller `sort` applies right after word matching). Typo tolerance on, off for numbers (`4MP` ≠ `8MP`) and for `model_compact`. Synonyms: common CCTV/IT terms in English, Banglish and বাংলা (`src/lib/search/settings.ts`) plus optional `clients/<id>/search/synonyms.json`. `faceting.maxValuesPerFacet` 100; `pagination.maxTotalHits` 5000.

**Queries the storefront sends** (`POST /indexes/products/search`):
| Listing state | Meilisearch parameter |
|---|---|
| `?q=` | `q` |
| `page`, `limit` (20/40/60) | `page`, `hitsPerPage` (gives `totalHits`, `totalPages`) |
| sort `recommended` | no `sort` |
| sort `price_asc` / `price_desc` / `newest` | `sort: ["in_stock:desc", "price:asc"]` / `["in_stock:desc", "price:desc"]` / `["in_stock:desc", "created_at:desc"]` (in and low stock in one order, out of stock last) |
| `in_stock=1` | `filter: "in_stock = true"` |
| `price_min=1000&price_max=5000` (whole taka, either end) | `filter: "price >= 1000"`, `"price <= 5000"` |
| category page | `filter: 'category_handles = "<handle>"'` |
| brand | `filter: 'brand_handle IN ["a", "b"]'` |
| spec filters | `filter: 'attrs.<key> = "<value>"'`, numbers `attrs.<key> >= n` |
| facets | `facets: ["brand_handle", "stock_state", "attrs.<key>", …]` (the category's facet attributes) → `facetDistribution` counts; `facetStats.price` for the price slider. The storefront asks for `in_stock` (the "In Stock (n)" count) and `price` (for `facetStats.price`) as facets too; with a price range applied it asks for the price stats again without that range, so the slider keeps its ends |

Quote filter values with `"` and escape `"` and `\` inside them; take attribute keys only from the facet definitions (`[a-z0-9_]+`).

**Freshness:** subscriber `search-sync` re-indexes the affected products on `product.*`, `product-variant.*` (incl. price edits), `product-category.updated`, `inventory-item.updated` and inventory module level/reservation events; usually within a second or two. Our own workflows (brand, attribute values, price info) end with `syncSearchStep({brand_ids | product_ids | variant_ids})` (`src/workflows/search/sync-search-step.ts`). A **nightly job** (`src/jobs/search-reindex.ts`, 03:00 Dhaka) runs the full reindex; run `search:reindex` by hand after the catalogue import.

## 3. Payload (in the storefront): storefront-engineer (collections) + admin-engineer (admin theme) · #574–#589
| Kind | Items |
|---|---|
| Collections | `pages`, `posts`, `authors`, `faqs`, `hero_slides`, `media`, `users` (launch: own editor accounts); globals `menus`, `hero_settings` |
| Hooks | `afterChange`/`afterDelete` → `revalidateTag` + URL purge; audit to `POST /admin/audit/ingest` |
| Access | `users.roles` hold the `content.*` keys from the matrix (Writer: view + edit; Content & SEO: + publish; Owner/Manager: all) |
| Routes | admin `/cms`, REST `/cms-api` on `cms.<domain>` only |

## 4. Issue coverage (launch)
| Part | Issues served |
|---|---|
| brand | #59, #299, #164 |
| pricing_extras | #300, #301, #285 |
| attribute | #302, #310, #155, #156–#158 |
| stock state | #182, #183, #184 |
| demand | #181, #185, #186, #320–#324 |
| settings | #366, #367, #323, #369 (accounts part) |
| rbac + audit | #280, #281, #282, #284, #285, #290, #294, #295, #296 |
| theme | #353–#356, #358 |
| integrations (min) | #432, #487 |
| identity / phonepass | #212–#216 |
| core config | #5, #274–#276, #341, #346, #509 (COD), #524 (showroom), #22, #25 |
| search | #160–#163 |
| storefront data layer | #129, #130, #23 |
| Payload | #574, #577, #580, #583, #586 |

## 5. Post-launch modules (design kept, not built this week)
| Module / feature | Main items | Owner | Issues |
|---|---|---|---|
| Online payments | providers `pp_bkash`, `pp_nagad`, `pp_sslcommerz`; `payment_method_config`; eligible-methods route `GET /store/carts/:id/payment-methods`; callback routes `/payments/{provider}/callback`; webhooks `/hooks/payment/{id}`; `webhook_event` idempotency; reconciliation job every 5 min; refunds | integrations-engineer | #491–#528 |
| Couriers | `shipping` module; fulfilment providers per courier; status maps; webhooks + polling job (15 min); auto-pick rules; labels; COD settlement; `GET /store/track/:id` | integrations-engineer | #462–#508 |
| `availability` | discontinued + successor; `expected_restock` and the Expected state | backend-engineer | #314, #319 |
| `seo` | overrides, category content, title templates, redirects, IndexNow job, robots | backend-engineer + storefront | #304, #309, #311, #511–#529 |
| `installation` | bands, extras, `POST /store/installation/quote` | backend-engineer | #336–#338 |
| `pricing_extras.price_history` + margin guard | 30-day strike-through rule | backend-engineer | #301, #352 |
| `notification_template` | template editor | admin-engineer | #368 |
| rbac extras | location scope, break-glass, custom roles, invite preview, Payload SSO (ADR 0003) | backend-engineer | #283, #286, #287, #291, #292, #293 |
| Social login, OTP | providers + add-mobile step; SMS gateway | backend + integrations | #217, #218, #531–#543 |
| Reviews/Q&A, warranty, promotions, Package Builder, B · Modern | own design notes when scheduled | various | #325, #349, #350, #545+, #374+ |
