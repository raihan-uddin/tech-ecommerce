# Data model

- **Status:** Proposed (3 Dec 2026), for owner review
- **Scope:** one installation (one client). Every table below exists once per client database (ADR 0004). Nothing has a `client_id`.
- **Related:** [ADR 0008 catalogue model](adr/0008-catalogue-data-model.md) (#58), [modules-and-apis.md](modules-and-apis.md)

Conventions:
- Medusa v2 data models get `id` (prefixed string), `created_at`, `updated_at` and `deleted_at` automatically. They are not repeated below.
- Money is stored as Medusa stores it: whole BDT amounts in the `BDT` currency. Prices are shown with no decimals (#5).
- `{en, bn}` means a JSON object with one string per locale. The storefront shows English only when the Bangla value is empty, and only where the spec allows it (#580).
- **Module isolation:** custom modules never hold foreign keys into Medusa core tables. They connect through **module links** (`defineLink`), which Medusa stores in its own link tables. A `*_id` column on a custom model means "the id of a record in another module, linked or read by id". This is Medusa's rule for modules (ADR 0002).

## 0. Launch scope (10 Dec 2026)
The owner moved the TMEBD public launch to **10 Dec 2026** (HANDOFF §2, "Owner decisions, 3 Dec 2026"). Build the **LAUNCH** modules first. **POST-LAUNCH** models stay in this document so the design is complete, but nobody builds them this week.

| Module | Launch | What ships at launch | Post-launch |
|---|---|---|---|
| `brand` (§2.1) | **LAUNCH** | all | — |
| `pricing_extras` (§2.2) | **LAUNCH** | `variant_cost` (cost price, role-protected), `variant_price_info` (card price, call for price) | `price_history`, margin guard |
| `attribute` (§2.3) | **LAUNCH** | `attribute`, `category_attribute`, `product_attribute_value` (filters) | `filter_page` |
| stock state (§2.5) | **LAUNCH**, no module | computed from Medusa inventory + `shop_settings.stock` thresholds: in stock / low / out of stock | `availability` module (`discontinued`, `expected_restock`): no "Expected" state at launch |
| `demand` (§2.6) | **LAUNCH** | all | — |
| `shop_settings` (§2.8) | **LAUNCH** | `setting` keys `business`, `stock`, `demand`, `accounts`, `checkout` (VAT is the Medusa tax rate, §1) | `notification_template` (launch emails use code templates) |
| `rbac` (§2.9) | **LAUNCH** (minimal) | `role`, `role_permission`, `user_role`, `staff_security` (lockout, disabled); 10 seeded roles; deny-by-default middleware; cost stripping | `user_location_scope`, custom-role editor, invite preview |
| `audit` (§2.10) | **LAUNCH** | all | export screen polish |
| `theme` (§2.11) | **LAUNCH** | `theme_version` (draft/publish) + flags | logo slots UI, versions list |
| `integrations` (§2.12) | **LAUNCH** (minimal) | `integration_connector` (encrypted credentials: email provider first) | `payment_method_config`, `integration_log` (`webhook_event` is built: courier callbacks, then online gateways) |
| `identity` (§2.14) | **LAUNCH** | `customer_phone` (unique) + `phonepass` auth provider | OTP (`verified_at`) |
| `seo` (§2.4) | POST-LAUNCH | SEO basics at launch come from code templates + product/category fields | overrides, category content, redirects manager |
| `installation` (§2.7) | POST-LAUNCH | — | bands |
| `shipping` (§2.13) | POST-LAUNCH | manual courier: Medusa manual fulfilment + tracking number (core `fulfillment` labels) | courier APIs, events, COD settlement |

Launch payments use Medusa core only: COD = `pp_system_default`; "pay at showroom" = a second manual provider (same tiny class, different id). Store pickup = a Medusa shipping option at the showroom location. One stock location (showroom) is seeded.

## 1. Medusa core entities we use

| Medusa module | Entities | How we use them |
|---|---|---|
| Product | `product`, `product_variant`, `product_option`, `product_category`, `product_tag`, `product_image` | Catalogue. One variant per product by default (#58). Category tree = `product_category` with `parent_category_id`. `product.handle` = URL slug with the model number (technical-seo-spec §2). `product.external_id` = ERP id. `variant.sku` = ERP code. `variant.ean`/`upc` = GTIN when known. |
| Pricing | `price_set`, `price`, `price_list`, `price_rule` | Cash price = the default BDT price (what the cart charges). Card/EMI price is **not** a Medusa price: it is a display field in `pricing_extras` (ADR 0008 §4). Dealer prices for Arvex later = price lists on a customer group. |
| Inventory | `inventory_item`, `inventory_level`, `reservation_item` | Stock per location. Reservations on order placement. |
| Stock location | `stock_location`, `stock_location_address` | Showroom and warehouse (#276). |
| Sales channel | `sales_channel` | `web` at launch; `pos` in P4. |
| Region / Currency / Tax | `region` (Bangladesh, BDT), `tax_region`, `tax_rate` | VAT from client config, default 0 % until confirmed (#5). |
| Customer | `customer`, `customer_address`, `customer_group` | Shoppers. Arvex dealers later = a customer group. |
| Auth | `auth_identity`, `provider_identity` | Customer and staff identities. Phone login adds a custom provider (ADR 0002). |
| User | `user`, `invite` | Staff accounts. Roles are ours (`rbac`). |
| Cart / Order | `cart`, `line_item`, `shipping_method`, `order`, `order_line_item`, `order_change`, `return`, `claim`, `exchange` | Checkout and order processing. Draft orders for phone/showroom sales (#346). |
| Payment | `payment_collection`, `payment_session`, `payment`, `capture`, `refund` | bKash, Nagad, SSLCOMMERZ, COD, pay at showroom via our payment providers. |
| Fulfillment | `fulfillment_set`, `service_zone`, `geo_zone`, `shipping_option`, `shipping_profile`, `fulfillment`, `fulfillment_label` | Courier delivery options and fulfilments via our courier providers. |
| Promotion | `promotion`, `promotion_rule`, `application_method`, `campaign` | Launch coupons/campaigns (#350). |
| Notification | `notification` | Email/WhatsApp/SMS sends through providers (#484). |
| API key | `api_key` | Publishable key for the storefront; secret keys for jobs. |
| Store | `store` | Store name, default currency, default sales channel and location. |
| Translation | translations for product, category and custom models | Not used for product or category text: Bangla product titles and descriptions and category names are product and category `metadata` keys (ADR 0008 §6, amended 24 Dec 2026; "Product text keys" below). |
| File | (provider only) | R2 through the S3 file provider (#22). |

Refund `metadata.gateway` (#491) is what a payment gateway's refund API answered, on the `refund` row it belongs to: Medusa has no column for it, and a failed attempt keeps its (soft-deleted) row, so no table of ours is needed. Written by `lib/payments/gateway-refunds.ts` only, under the payment's lock; absent on a refund staff sent from the merchant panel (for a payment that no order counts, #518, `refund.note` is the reference the panel gave). No refund is made without a staff member's approval, so a payment with a capture and no refund row is money the shop still holds.
```
metadata.gateway: {
  state: "sending" | "sent" | "unknown" | "not_sent" | "settled",
  request_id: "R…",                                  // ours, sent to the gateway; the same on a retry
  detail?: "why it is unknown, refused or settled",
  answered_at?: "ISO time staff answered that it was not sent",
  refund_trx_id?: "…",                               // bKash's reference of a sent refund
  refund_ref_id?: "…"                                // SSLCOMMERZ's
}
```
The amount is `refund.amount`, and `payment.data` holds nothing about refunds: neither is repeated.

Product `metadata` holds data we only display and never filter on (#58):
```
metadata: {
  model_number, mpn, research_confidence, needs_check, warranty,      // from ERP/research
  key_specs: { "Resolution": "4MP", ... },                            // display-only specs
  spec_groups: [ { group: {en,bn}, rows: [ {label:{en,bn}, value:{en,bn}} ] } ]
}
```
Anything that is filtered, sorted, faceted or used by the builder is **not** metadata: it is a typed attribute value (§2.3).

**Product text keys (issue 303).** Five more metadata keys hold staff-written product text. All are plain text (HTML is refused on save), trimmed, saved in Unicode's composed form (NFC), and `""` removes a key. Lengths count characters as a reader sees them (the admin counter's rule, issue 304).

| Key | Value and limit | Shown by |
|---|---|---|
| `title_bn` | one line, at most 200 | product page on `/bn`: heading and Product JSON-LD name; search (a Bangla query finds the product by it) and the names in search results and suggestions on `/bn` (issue 1714); English title when empty |
| `description_bn` | text with line breaks, at most 10,000 | product page on `/bn`: description tab and Product JSON-LD; English description when empty |
| `warranty_text` | text with line breaks, at most 600 | Warranty tab: the wording of the warranty. It must agree with the `warranty` months, which stay the number used everywhere else |
| `warranty_text_bn` | same, Bangla | Warranty tab on `/bn`; English wording when empty |
| `content_status` | `unique` or `distributor_copy` | staff only: the products overview. Never shown to customers |

- **Writers.** (1) `POST /admin/products/:id/content` (the admin's product text card; `catalogue.edit_content` or `catalogue.edit`, and a body with `warranty_text` or `warranty_text_bn` needs `catalogue.edit`; audited `product.content.update`). (2) The core product routes (`POST /admin/products`, `/admin/products/:id`, `/admin/products/batch`) and Medusa's CSV import accept the keys inside `metadata` and run the same validator (`checkProductText`), so every writer has one set of rules. (3) `import-page-content` writes them through the content route's workflow: **it overwrites what staff typed for every key in its file, warranty terms included**, and each overwrite is an audit entry. (4) The catalogue loader (`import-catalogue`) writes `content_status` only: `unique` when it puts the shop's own approved copy on the page (`own_copy` under the `ownCopy` rule), no mark when it writes other text (a `force-copy` run that replaces staff text also removes their mark), and `unique` on a page that already shows the own copy and that nobody marked. It never changes a mark staff gave to text it leaves alone.
- **One truth for "whose text".** `content_status` describes the English description. Any product update that changes the description (the core product routes, the batch route, Medusa's CSV import, our own workflows) clears the mark unless the same write sets a mark that differs from the stored one; an unchanged description, resent by Medusa's edit form or an exported file, does not. The rule runs in the `productsUpdated` hook (issue 1739). The stored mark sent back with new text does not count, because an exported file carries it in every row: after such a change, mark the text again in the product text card. The one exception is the catalogue loader: when the shop's approved own copy (`own_copy` under the `ownCopy` rule) replaces a description, it tells the hook so (`description_approved`), and the page stays `unique`. Each update that clears marks writes one activity log entry, `product.content_mark.clear`: who, the count, and the first 200 product ids under their old mark; an update that is undone writes none.
- **Readers.** The storefront product page (`productContent`, `withPageText`), the search document (`title_bn` only, ADR 0007) and the admin's products overview.
- **The one filter on metadata.** `GET /admin/products-overview` gives every product a computed `content_status` (`missing` without a description, `unique` only when marked, otherwise `distributor_copy`; `missing` is never stored) and filters and counts its `unique_content` and `distributor_copy` tabs. This is an in-memory filter over the rows the overview already loads for its other tabs, not a database query on `metadata`, so the rule above stands for the Store API, search and facets. If the mark ever has to be filtered in the database or in search, it becomes a column or a search document field first.

Fulfilment (parcel) `metadata.cod_amount` (#495): the cash, in whole taka, the parcel's courier was sent out to collect (0 = nothing). The server writes it once, when the parcel is booked by API, marked shipped, or marked delivered without either (#1890, Cash on Delivery orders only), and never changes it; a value in a request body is dropped. Absent = the parcel has not left, the amount was not certain, or it left before this key existed: never read that as 0. Read it only through `parcelCod` (`apps/backend/src/lib/courier-api/booking.ts`), which also decides the amount of parcels that have not left. `canHoldCash` in the same file says which parcels can have it: in an order with something to deliver, not a part packed without delivery (`requires_shipping` false), unless it left with an amount. A product without a shipping profile has that flag too, so in an order without anything to deliver every parcel can.

Own delivery (#483): `metadata.courier` = `own_delivery` when the shop's own people bring the parcel; it has no label row. `metadata.carried_by` (text, at most 60) is who carries it, if staff typed a name: staff only, never in a store answer, an email or on the parcel label. A courier booking (`metadata.courier_booking`) that was cancelled before the parcel left stays on it but no longer counts for its emails, tracking page and review request (`parcelBooking` in `lib/couriers.ts`, issue 1882).

**Return reason keys (issue 348).** Medusa's `return_reason` has one `label`, so two `metadata` keys go with the four reasons the seed creates:

| Key | Value | Used by |
|---|---|---|
| `seed_key` | `return_reason:<value>`, e.g. `return_reason:wrong_item` | the seed: a reason staff renamed or deleted is not created again |
| `label_bn` | the label in বাংলা | `GET /store/orders/:id/return-request` as `label.bn`; the storefront shows the English label on `/bn` when it is empty |

Staff add reasons under Settings → Return reasons, a Medusa page with no field for the বাংলা label yet: such a reason shows its English label on `/bn`.

**Our own index on a core table (issue 1619).** `IDX_technova_fulfillment_label_tracking_number` on `fulfillment_label (tracking_number)`, where `deleted_at is null`, for the order lookup by tracking number. Medusa has no index on that column. Its migration is ours, in the `integrations` module (`Migration20261224101619`), and changes no column or data. **Check on every Medusa upgrade** that the table and column still have these names, and drop our index if Medusa adds its own.

## 2. Custom modules

Thirteen small modules. Each one has a single owner (see `modules-and-apis.md`). Names match the issues.

### 2.1 `brand` (#299) · LAUNCH
| Field | Type | Notes |
|---|---|---|
| name | text | unique |
| handle | text | unique, URL slug for `/brand/{handle}` |
| logo_url | text | R2 |
| description | json `{en,bn}` | |
| website | text, null | |
| is_active | bool | |
| rank | int | sort order |

Link: `product` *—1 `brand` (many products, one brand). Brand is parsed from the ERP `model_name` at import (HANDOFF §3 Data).

### 2.2 `pricing_extras` (#300, #301, #352) · LAUNCH (`price_history` post-launch)
| Model | Field | Type | Notes |
|---|---|---|---|
| `variant_cost` | variant_id | text | linked 1–1 to `product_variant` |
| | cost_amount | int (BDT) | **role-protected**: only `cost.view` |
| | source | enum `erp_import` \| `manual` \| `po_landed` | |
| | updated_by | text (user id) | |
| `variant_price_info` | variant_id | text | linked 1–1 |
| | call_for_price | bool | hides price and Add to cart (#301) |
| | card_amount | int (BDT), null | regular card/EMI price shown next to the cash price; display only (ADR 0008 §4) |
| | price_updated_at | timestamptz | PDP "price updated" stamp |
| `price_history` | variant_id | text | |
| | price_type | enum `cash` \| `card` | |
| | amount | int (BDT) | |
| | valid_from | timestamptz | one row per change; feeds the 30-day strike-through rule (admin-panel-spec §2) and the PDP price history |

`variant_price_info` is readable on product reads through a read-only link (`fields=+variants.price_info.*`). `variant_cost` deliberately has **no** module link, so it can never be pulled into a product read; only permission-checked routes read it through the module service.

Margin is **computed**, never stored: `(cash_price − cost) / cash_price`. The minimum-margin guard value lives in `shop_settings` (`pricing.min_margin_pct`; 0 or none: the cost price itself is the limit).

### 2.3 `attribute`: spec attributes and filter pages (#302, #310, #311, #548) · LAUNCH (`filter_page` post-launch)
| Model | Field | Type | Notes |
|---|---|---|---|
| `attribute` | key | text, unique | e.g. `resolution_mp`, `channels`, `poe_budget_w` |
| | label | json `{en,bn}` | |
| | type | enum `enum` \| `enum_multi` \| `number` \| `boolean` \| `text` | `enum_multi`: several allowed values on one product (e.g. `power` = PoE + 12V; product-owner decision 3 Dec 2026) |
| | unit | text, null | `MP`, `W`, `TB`, `ch` |
| | options | json, null | allowed values for `enum`, each `{value, label:{en,bn}}` |
| | is_filter | bool | can be a facet |
| | is_builder_attr | bool | read by the Package Builder rules (P2) |
| `category_attribute` | category_id | text | linked to `product_category` |
| | attribute_id | fk → attribute | |
| | rank | int | facet order (drag in A06) |
| | is_facet | bool | |
| | display | enum `checkbox` \| `range` \| `chip` | `chip` draws the values as pills in the filter sidebar (issue 969) |
| `product_attribute_value` | product_id | text | linked to `product` |
| | attribute_id | fk → attribute | |
| | value_text | text, null | `enum` value or `text` |
| | value_list | text[], null | `enum_multi` values |
| | value_number | numeric, null | exact decimal (Medusa `bigNumber`) |
| | value_bool | bool, null | |
| `filter_page` | category_id | text | |
| | filters | json | `{attribute_key: [values]}` or a price band; max 2 filters |
| | path | text, unique | `/cctv-camera/dahua-4mp` |
| | title, h1, intro | json `{en,bn}` | |
| | search_demand | text | |
| | status | enum `indexed` \| `noindex` | only `indexed` goes in the sitemap |

Unique `(product_id, attribute_id)`. Typed columns let Postgres validate and let the indexer push clean facets to Meilisearch.

### 2.4 `seo` (#304, #309, #514, #517) · POST-LAUNCH
| Model | Field | Type | Notes |
|---|---|---|---|
| `seo_override` | entity_type | enum `product` \| `category` \| `brand` \| `filter_page` \| `page` | |
| | entity_id | text | |
| | title, meta_description | json `{en,bn}` | overrides on top of templates |
| | canonical | text, null | |
| | noindex | bool | |
| `category_content` | category_id | text | linked 1–1 to `product_category`. **Not built:** until then the same shapes live in category `metadata` and are edited through `POST /admin/categories/:id/content` (modules-and-apis.md §1.3b) |
| | h1, intro, bottom_text | json `{en,bn}` | |
| | faqs | json `[{q:{en,bn}, a:{en,bn}}]` | |
| `seo_template` | entity_type | enum | e.g. `{Model} Price in Bangladesh \| {Store}` |
| | title_template, description_template | json `{en,bn}` | |
| `redirect` | from_path | text, unique | |
| | to_path | text, null | null + `status 410` = gone |
| | status | int `301` \| `410` | |
| | source | enum `manual` \| `slug_change` | |

### 2.5 `availability`: stock state and expected restock (#182, #314, #319) · module POST-LAUNCH; computed state LAUNCH
| Model | Field | Type | Notes |
|---|---|---|---|
| `product_availability` | product_id | text | linked 1–1 to `product` |
| | discontinued | bool | |
| | successor_product_id | text, null | 301 or link to the newer model |
| `expected_restock` | variant_id | text | |
| | quantity | int | |
| | expected_date | date | |
| | supplier_name, reference | text | |
| | status | enum `open` \| `received` \| `cancelled` | replaced by purchase orders in P4 (#417) |
| `reorder_point` (#316, own module `reorder_point`) | variant_id | text | no foreign key (another module's table); rows of a deleted variant, product or stock location are soft-deleted by the subscriber `reorder-point-cleanup` |
| | location_id | text, null | null = over all locations |
| | quantity | int, check `>= 0` | reached when the units that can be sold (stocked − reserved) are at or below it |

`reorder_point` is unique per `(variant_id, location_id)` among live rows, plus one live all-locations row per variant (partial unique index on `variant_id` where `location_id` is null). It is staff-only purchasing data: it drives the "Reorder" badge on Stock by location and the daily reorder list, and never a "low" status. **"Low" in the admin always means the shop's stock state** (issue 1676): on a Stock by location row, what customers can buy of that variant over all the locations the shop sells from together (issue 1761), never the stock of one location.

**At launch** there is no `availability` module: the state is `in_stock` / `low_stock` / `out_of_stock` only.

`stock_state` is **computed** on read, never stored: the most units one order line can have, that is at the one location of the shop's sales channel with the most `available_quantity` (a set only where all its parts are, issue 1775), then
`discontinued` → `discontinued`; qty ≥ `in_stock_min` (default 4) → `in_stock`; 1..3 → `low_stock`; 0 and an open `expected_restock` → `expected`; else `out_of_stock`. Thresholds live in `shop_settings` (`stock.*`); a product can override `in_stock_min` with its own `metadata.in_stock_min` (issue 817, set only through `POST /admin/products/:id/stock-threshold`). The Meilisearch document stores the computed state so listings can sort out-of-stock last.

**Several cart lines of one product (issue 1775).** Medusa checks and reserves stock one line at a time, so a product in a builder package and on its own could be oversold. `lib/cart-stock.ts` judges all lines together per inventory item (a set counts its parts × `required_quantity`; one line comes from one location, two lines may come from two) when a cart is created, takes more, or is completed (before the order, and once more right after its reservations, for two checkouts at the same moment; there each line's reservations are also moved to its one location, as for a converted draft order), and refuses with Medusa's own stock error. Lowering or removing a line is always allowed; untracked and backorder products are never limited; when two such carts arrive together and there is stock for only one, both can be refused, and a retry gets the order; a cart whose money is taken at an online gateway, or may be, is not refused (issue 1820, `lib/payments/short-order.ts`): the order is reserved beyond the stock, and `order.metadata.stock_short` (server-owned; the Store API shows only yes or no) says what was missing (an empty list: nothing). For bKash, which takes the money during the checkout, a short cart is refused before that (400 `sold_out_not_charged`), unless an earlier attempt may have taken it: `payment_session.data.execute_sent_at` is written before each execute. Before an online payment starts, the whole cart is checked (issue 1795), and a paid order that still took more than there is gets one `order.paid_without_stock` audit entry (gateway, reference, amount, order number, products, how many short). A staff draft order is checked the same way when it is converted into an order (issue 1796): staff read which products are short and by how many; lines added with "allow backorder" are not limited.

**Which low-stock threshold a screen uses (issue 1676).** Three exist. The first two make the stock state above (low = units that can be sold are *below* the level), and only they decide "low"; the third is staff-only purchasing data (reached *at or below* the point) and only adds a "Reorder" badge.

| Screen | Threshold |
|---|---|
| Shop pages, Store API, search index, Package Builder | the product's `metadata.in_stock_min`, else `stock.in_stock_min` |
| Admin → Products overview (badge, "Low stock" tab), per product (its variants added up) | the same |
| Admin → Stock by location (Status), per variant, the location with the most | the same |
| Admin → Stock by location ("Reorder" badge, with the location's name or "All locations") | reorder points only (issue 316) |
| Admin → Stock by location (filter "Low, out or to reorder") | either: the status is low or out, or a reorder point is reached |
| Daily reorder list (issue 316) | reorder points only |

### 2.6 `demand`: notify me and product requests (#321, #324) · LAUNCH
| Model | Field | Type | Notes |
|---|---|---|---|
| `stock_alert` | variant_id, product_id | text | |
| | customer_id | text, null | guests allowed |
| | email | text | lower case; launch sends by email only |
| | phone | text, null | `01XXXXXXXXX` |
| | locale | enum `en` \| `bn` | language of the notice |
| | status | enum `active` \| `sending` \| `notified` \| `failed` \| `cancelled` | `sending` = back in stock, handed to the email provider; `notified` = email sent; `failed` = the last retry failed (#496) |
| | notified_at | timestamptz, null | |
| | rearm_count | integer, default 0 | times staff re-armed it (issue 857); part of the back-in-stock email key |
| `product_request` | variant_id, product_id | text, null | or free text |
| | product_text | text, null | |
| | quantity | int | |
| | name, phone | text | phone `01XXXXXXXXX` |
| | email, note | text, null | `note` is the customer's |
| | locale | enum `en` \| `bn` | |
| | status | enum `open` \| `called` \| `fulfilled` \| `closed` | |
| | staff_note | text, null | call-back notes |
| `account_deletion_request` | customer_id | text, **unique** | an open request to delete the account (issue 223); plain id, no link. Open requests only: withdrawing, closing and the erase delete the row, the audit log keeps the history. No contact details |
| `private_file_deletion` | file_key | text, **unique** | a private file that still has to be deleted (issue 1927): a contact ticket's attachment or a quotation's PDF, also of the `builder-account` module. Written with the change that takes the file off its record, deleted for good once the file is gone; the hourly job `delete-private-files` tries again. One file, one record: a copy of a quotation stores its own file. The file of the order list's Export button is listed when it is made, with `delete_after` (7 days later, issue 2524): the job leaves it alone until then; empty = delete now. No contact details |
| | locale | enum `en` \| `bn` | language of the emails about it |

Unique active alert per `(variant_id, email)` for guests and per `(variant_id, customer_id)` for signed-in customers (partial unique indexes, issue 1095); guest rows are never attached to an account by email. One back-in-stock email goes to each address per variant. All of it is PII: only admin routes with `demand.view` return it.

### 2.6b `reviews`: product reviews and questions (issue 903)
| Model | Field | Type | Notes |
|---|---|---|---|
| `product_review` | product_id, customer_id | text | plain ids, no link; **unique per `(product_id, customer_id)`** |
| | author_name | text, null | public name, first name + last initial ("Rahim U."), fixed when written |
| | rating | int | 1–5 (check constraint) |
| | title | text, null | up to 100 characters |
| | text | text | 10–2,000 characters, plain text |
| | status | enum `pending` \| `approved` \| `rejected` \| `hidden` | new and edited reviews are `pending`; `hidden` (issue 326) = staff took it off the page, kept and reversible |
| | reply, replied_at | text / timestamptz, null | the shop's public reply |
| `product_question` | product_id, customer_id | text | |
| | author_name | text, null | as above |
| | question | text | 10–500 characters, plain text |
| | status | enum `pending` \| `published` \| `rejected` \| `hidden` | `published` needs an answer |
| | answer, answered_at | text / timestamptz, null | from staff |
| | answered_by | text, null | issue 327: the staff display name shown with the answer (public: product page and FAQPage markup), fixed when it is chosen; null = the shop. Never an email or a user id |
| | show_in_faq | boolean, default false | issue 327: staff put this published question in the product FAQ block and its FAQPage markup; turned off when the question leaves the page. **Check `product_question_faq_published_check`:** `not show_in_faq or (status = 'published' and answer is not null)`, so no write can mark an unanswered or unpublished question |
| `review_block` | customer_id | text | issue 326: a customer who may not write reviews or questions; **unique**; unblocking deletes the row (the audit log keeps the history) |

Only signed-in customers write either. A review needs a delivered (or completed), not cancelled order of that account holding the product, so every review is a verified purchase. Store routes return `author_name` and the text only; the customer id never leaves the module. Staff delete a review or question with a soft delete (`deleted_at`): no route returns it or brings it back. Store routes never return a `hidden`, deleted or pending item, the word `hidden`, or anything about the block list.

### 2.6c `media`: the media library (issue 808) · POST-LAUNCH
| Model | Field | Type | Notes |
|---|---|---|---|
| `media_item` | url | text, unique (active) | public address; photos already on products, brand logos and banners are added by this address the first time the library is read |
| | file_key | text, null | provider key of a file the library stored (`media-<uuid>.<ext>`, generated, never the uploaded name); null for synced photos |
| | filename | text | display name only, sanitised, never a storage path |
| | mime_type, kind, source | text | `image/jpeg \| png \| webp \| avif` read from the bytes; `kind` `image` or `document` (`application/pdf`, up to 10 MB, no script or launch actions); `source` `upload \| product \| banner \| logo` |
| | size_bytes | int, null | |
| | alt, tags | json, null | alt `{en, bn}`; tags list |
| | uploaded_by | text, null | staff user id; null for synced |

A product's PDF downloads are `product.metadata.documents`: an ordered list of `{media_id, url, title: {en, bn?}, size_bytes}` set by `POST /admin/products/:id/documents` (at most 10; address and size copied from the library row; the storefront lists them under "Downloads"). "Where used" is computed live from every place in `apps/backend/src/lib/media-places.ts` (product, category and brand pages, banners, theme logos, payment method logos; issue 1970), never stored; a test fails when a field that holds a file's address is missing there; a file used anywhere cannot be deleted (409). Uploads travel as base64 JSON (`POST /admin/media`), up to 5 MB each.

### 2.7 `installation`: package-value bands (#336, #337) · POST-LAUNCH
| Model | Field | Type | Notes |
|---|---|---|---|
| `installation_band` | applies_to | enum `cctv` \| `security` \| `network` | |
| | min_amount | int | |
| | max_amount | int, null | null = and above |
| | price | int, null | null = site survey required |
| `installation_extra` | key | text | `outside_dhaka`, `above_15ft`, `conduit_per_m`, `extra_cable` |
| | label | json `{en,bn}` | |
| | pricing | enum `fixed` \| `per_unit` \| `quote` | |
| | amount | int, null | |

The pricing method (`bands` \| `per_device` \| `survey_only`) is a `shop_settings` key. Bands must not overlap or leave gaps (validated on save). A client with `flags.installation = false` keeps the module installed but unused (both TMEBD and Arvex install since 12 Dec 2026).

### 2.8 `shop_settings`: business settings and store rules (#367, #627, #323, #369) · LAUNCH (`notification_template` post-launch)
One module for everything that is "one value per store". Every key has a zod schema in `packages/clients/src/settings.ts` (shared by the backend and the storefront); `POST /admin/settings/:key` validates the whole value before saving.
| Model | Field | Type | Notes |
|---|---|---|---|
| `shop_setting` | key | text, unique | `business`, `stock`, `demand`, `checkout`, `tax`, `order_alerts`, `couriers`, `theme`, `payments` |
| | value | json | validated by the key's schema |
| | updated_by | text, null | user id; null = seed |
| `order_number_counter` (issue 2271, not used yet; migration only, no model: plain SQL, [why](order-numbers.md#52-table)) | id | text, PK | check `= 'order'`: one row, or none before the switch. No personal data |
| | first_number | int | `> 0`; first number of the series without gaps |
| | last_number | int | `>= first_number - 1`; highest number given |
| | spare | int[], default `{}` | numbers that came back, given out next; each within `first_number`..`last_number`, no null. |
| | created_at, updated_at | timestamptz | no `deleted_at` |
| `notification_template` (post-launch) | event | text | `order.placed`, `stock.back_in_stock` … |
| | channel | enum `email` \| `sms` \| `whatsapp` \| `push` | |
| | locale | enum `en` \| `bn` | |
| | subject, body | text | variables like `{order_no}` |

The `business` value (#367), returned as `{ "business": … }` by `GET /store/settings/business`. **Everything in it is public** (the footer shows the legal IDs); never put secrets in it. `{en,bn}` = EN + বাংলা text (Bangla may be empty until translated).
```
{ trading_name{en,bn}, legal_name, short_name, tagline{en,bn}, about{en,bn},
  hotline,                                   // BD mobile 01XXXXXXXXX
  phones:[{label: sales|support|installation|accounts|other, number}], whatsapp|null,
  emails:{info, sales, support} (each email|null), domain,
  address:{ en:{street, building, floor, shop, area, city, postcode},
            bn:{street, building, floor, shop, area, city, postcode},
            country (ISO-2), lat|null, lng|null, maps_url|null },
  opening_hours:[{day: sat…fri, open "HH:MM"|null, close "HH:MM"|null, closed}], holiday_note{en,bn},
  social:{facebook, youtube, instagram, tiktok, linkedin} (each url|null),
  legal:{trade_licence, tin (12 digits), bin (9 or 13 digits), dbid} (each |null),
  support:{hours, return_policy_summary{en,bn}},
  highlights:[{en,bn}] (up to 4 short claims, e.g. "Official warranty"; Owner or Content & SEO) }
```
Other keys: `stock {in_stock_min, out_of_stock_listing?}` (`last` | `natural` | `hide`, issue 817; absent = `last`), `demand {notify_me, product_requests, waiting_count?, waiting_count_min?}` (issue 817: the public waiting count, off by default, shown from `waiting_count_min` people, at least 2, default 3), `tax {vat_rate_pct, prices_include_tax}` (Owner only; a rate above 0 needs `prices_include_tax`, issue 2122; synced to Medusa's `vat` tax rate and the BDT currency and region price preferences in the same workflow; core `/admin/tax-rates` writes are blocked), `order_alerts {emails[]}`, `couriers {tracking_url_templates{<courier_slug>: "https://…{tracking_number}…"}}` (`settings.edit`; seeded empty; read by #624), `payments {methods[{code, name{en,bn}, min_order, max_order, districts[], fee_percent}]}` (#494; Admin → Settings → Business & legal → Payments; list order = checkout order; null limits and no districts = always offered; `fee_percent` 0–10 with 2 decimals on SSLCOMMERZ and bKash only, 0 by default and for rules saved before it existed: the customer's online-payment fee, charged as a server-written cart line item `metadata.payment_fee {code, percent}` when the gateway session is created; a method missing from the list follows with its defaults; seeded with the built-in names and no limits; applied by `GET /store/carts/:id/payment-methods` and again when the cart completes). Two optional keys beside `methods` hold the pickup hold time (issue 524): `pickup_hold_hours` (whole hours, 1–720; null or absent = never, the default), after which an unpaid "Pay at showroom" pickup order is cancelled and its stock released, and `pickup_hold_since` (ISO time the hold was last switched on, written by the server on save, whatever the request holds; a change of hours keeps it): orders placed before it count from that time.

`notifications {templates{<event>: {email?, sms?, push?}}, review_request_days?, review_request_since?}` (issue 368; shape in `packages/clients/src/notifications.ts`) holds the message texts staff edit; an event or channel that is not in it uses the built-in email, and sends no SMS or push. Issue 508 added three events for one parcel's status:

| Event in `templates` | `notification.template` of the queued email | Variables |
|---|---|---|
| `order_out_for_delivery` | `order-out-for-delivery` | `customer_name`, `order_no`, `total`, `store_name`, `tracking_url`, `courier`, `tracking_number` |
| `order_delivered` | `order-delivered` | `customer_name`, `order_no`, `total`, `store_name` |
| `order_delivery_failed` | `order-delivery-failed` | as `order_out_for_delivery` |

Their `notification.idempotency_key` (unique in Medusa) is `<template>:<fulfillment id>`, so each parcel gets each of these emails once; `notification.data` holds ids and the language only (`order_id`, `fulfillment_id`, `locale`).

`order_edited` (issue 2089, `order-edited`; `customer_name`, `order_no`, `total`, `store_name`) is about one confirmed order edit: key `order-edited:<order id>:<order version>`, data `order_id`, `locale`, `version`.

Seeded from `clients/<id>/client.json` (`defaultSettings`); the seed never overwrites a key that exists; the admin edits it. `GET /store/settings/storefront` adds the delivery fees from the shipping options.

### 2.9 `rbac`: roles and permissions (#281–#291) · LAUNCH (minimal)
| Model | Field | Type | Notes |
|---|---|---|---|
| `role` | key | text, unique | `owner`, `manager`, `sales`, … or `custom_<n>` |
| | name, description | json `{en,bn}` | |
| | is_default | bool | default roles are written by the seed, and changed in an installed shop only by a step (below); custom ones never |
| | base_role_key | text, null | for duplicated roles |
| | mfa_required | bool, default false | everyone with the role must sign in with two-factor authentication (#289); a copy takes it over, the seed and "Reset to default" leave it |
| | refund_limit | int, null | post-launch (Manager's refund limit when refunds ship) |
| `role_permission` | role_id | fk | |
| | permission_key | text | from `packages/permissions` |
| `user_role` | user_id | text | linked 1–1 to `user` (one role per user) |
| | role_id | fk | |
| `user_location_scope` (post-launch) | user_id | text | |
| | stock_location_id | text | for `stock.edit_own_location` |
| `staff_security` | user_id | text | linked 1–1 to `user` |
| | disabled | bool | offboarding (#290) |
| | sessions_revoked_at | timestamptz, null | set on disable and again on re-enable (#1636); a session or token issued before it gets 401 (#290) |
| | support_started_at, support_ends_at | timestamptz, null | the support access of a Developer account (#291); all five are set while it is stored and null after it ends; at most 72 hours, reason of 10 to 500 characters (check constraint). `disabled` stays **true** meanwhile: only `accountOff()` in the module lets the account in, so a release or a schema without these columns keeps it off. History: `breakglass.start` / `breakglass.end` in `audit_entry` |
| | support_reason | text, null | 10 to 500 characters; shown to `staff.manage` only, also in the activity log |
| | support_granted_by | text, null | user id |
| | support_extras | text[], null | keys added for this access only: `integrations.keys.edit`, `settings.edit`, `customers.export` |
| `staff_login_lock` (#288) | account_key | text | keyed hash of the lower-cased sign-in email, never the email; rows exist for addresses with no account too |
| | network | text | IPv4 /24 or IPv6 /64 of the client; `*` = all networks. Unique with account_key |
| | failures | int | wrong passwords in the running window |
| | window_started_at | timestamptz | the window is `lock_minutes` long |
| | locked_until | timestamptz, null | set when `failures` reaches the threshold; a sign-in with the account's own login that works deletes the row of its own network and the `*` row; an Owner unlock deletes all of the account's; the rest is pruned by a daily job once it ended more than a day ago (so within two days) |
| `staff_password_history` (#288) | account_key | text | keyed hash of the login's address exactly as stored: each login has a history of its own |
| | password_hash | text | scrypt hash of an earlier password; the newest `password_history` are kept; rows older than 30 days of a login that is no current staff member's are deleted daily |
| `staff_session` (#288) | id | text | one row per staff sign-in; the `sid` claim of its tokens and cookie session |
| | user_id | text | |
| | signed_in_at | timestamptz | never moves: the absolute limit counts from it |
| | last_seen_at | timestamptz | moved at most once a minute: the idle limit counts from it |
| | ended_at, end_reason | timestamptz, text, null | `idle`, `absolute`, `signed_out` or `revoked` (sessions ended by a switch-off, a switch-on or a password reset); rows are pruned by the daily job once the sign-in is more than two days ago (so within three days) |
| `staff_sign_in_log` (#288) | action | text | `auth.login`, `auth.login_failed`, `auth.lockout`, `auth.password_reset_requested`, `auth.password_reset_completed`, `auth.session_expired`. Its own table, not `audit_entry` (append-only, kept for ever): deleted after 180 days. At most 100 rows an hour, for the whole shop, on each counter: every row without a staff user whatever its action (`no_staff_user`), `auth.login_failed` of a staff account (a counter for each account), and `auth.password_reset_requested` of staff accounts; the rest of that hour is one row `auth.entries_left_out` per counter (`detail`: which and how many). Other rows of staff accounts are always written. `GET /admin/sign-in-log` (`staff.manage`: Owner only) |
| | user_id, email_hash | text, null | the staff user; for an address that is no staff account only the keyed hash |
| | detail | text, null | `wrong_password`, `locked`, `network`, `account`, `idle`, `absolute`, `two_factor_pending` (password right, code still to come), `two_factor` (the code worked or was refused), `switched_off` (`auth.login`: password or code right, but the account is switched off) |
| | ip, user_agent | text, null | of whoever submitted the form |

Staff 2FA uses **Medusa core MFA** (TOTP, built in since 2.15.5), so there are no TOTP columns here. A role can require it (`role.mfa_required`, #289): the admin guard then asks for an enabled `auth_mfa_factor` of the login and a sign-in completed with a code. At launch, Cloudflare Access is the required second factor in front of the admin (owner decision).

Permission keys are code, not data: the list and the default matrix live in `packages/permissions/default-matrix.json` (#281). The DB stores which keys each role has; the seed writes the defaults. The seed runs once, at the install. A later change to a default role reaches an installed shop through a step in `apps/backend/src/migration-scripts` (issue 2023): `medusa db:migrate` runs each step once per shop (Medusa's own `script_migrations` list), it adds or removes only the rights that changed, and writes `role.defaults_update` to the activity log. A test fails when the matrix changes without a step.

**Launch enforcement (minimal, lead decision 3 Dec):**
- a route table `METHOD /admin/path → permission key` covering every core and custom `/admin/*` route; unmapped routes → Owner only (deny by default)
- cost and margin stripped from every response, export and search document for roles without `cost.view`
- a list answers only with data the role may view (`apps/backend/src/lib/rbac/answer-fields.ts`: a permission for each type; a new module, link or route needs its line there before anyone but the Owner sees it). `GET /ready` answers 503 with `staff_lists: "down"` when that check cannot work
- 10 roles seeded; one role per user
- Developer accounts are created **disabled** and work only while the Owner gives them **support access** (#291): a reason and 1, 24 or 72 hours, on the server. The end time is checked on every request; a job each minute switches off what has run out and ends its sessions. `enable` refuses a Developer account, and its role cannot change while support access is stored. Start, end and everything a Developer does have `audit_entry.breakglass = true`

#### Default role matrix (owner-confirmed 3 Dec 2026)
✔ = granted. Keys follow #281. Launch-relevant keys only; post-launch keys (promotions, reviews, purchasing) are added with their features.

| Permission key | Owner | Manager | Order mgr | Sales/Showroom | Warehouse/Stock | Accounts | Content & SEO | Writer | Support (RO) | Developer* |
|---|---|---|---|---|---|---|---|---|---|---|
| `catalogue.view` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `catalogue.edit` (create/delete, categories, brands, attributes) | ✔ | ✔ | | | | | | | | ✔ |
| `catalogue.edit_content` (text, specs, media, Bangla, SEO fields) | ✔ | ✔ | | | | | ✔ | ✔ | | ✔ |
| `prices.view` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | | ✔ | ✔ |
| `prices.edit` | ✔ | ✔ | | | | | | | | ✔ |
| `cost.view` (cost price, margin) | ✔ | ✔ | | | | ✔ | | | | ✔ |
| `cost.edit` | ✔ | | | | | | | | | |
| `stock.view` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | | ✔ | ✔ |
| `stock.edit` (adjust, count) | ✔ | ✔ | | | ✔ | | | | | ✔ |
| `orders.view` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | | | ✔ | ✔ |
| `orders.create` (draft/phone/showroom orders) | ✔ | ✔ | ✔ | ✔ | | | | | | ✔ |
| `orders.edit` (confirm COD, cancel, notes, tracking no.) | ✔ | ✔ | ✔ | ✔ | | | | | | ✔ |
| `orders.fulfil` (pack, ship, pickup) | ✔ | ✔ | ✔ | | ✔ | | | | | ✔ |
| `refunds.create` (post-launch feature; Owner only until then) | ✔ | | | | | | | | | |
| `reports.view` (Insights sales reports: orders, revenue, top products and brands; issue 452, owner 2 Jan 2027) | ✔ | ✔ | | | | ✔ | | | | |
| `payments.mark_paid` (mark a COD / showroom payment as received; lead decision 3 Dec) | ✔ | ✔ | | | | ✔ | | | | |
| `customers.view` | ✔ | ✔ | ✔ | ✔ | | ✔ | | | ✔ | ✔ |
| `customers.export` | ✔ | ✔ | | | | ✔ | | | | |
| `demand.view` | ✔ | ✔ | ✔ | ✔ | ✔ | | ✔ | | ✔ | ✔ |
| `demand.edit` (call-back status) | ✔ | ✔ | ✔ | ✔ | | | | | | ✔ |
| `reviews.moderate` (approve reviews, answer questions; issue 903, lead proposal 12 Dec) | ✔ | ✔ | | ✔ | | | ✔ | | | ✔ |
| `theme.view` | ✔ | ✔ | | | | | ✔ | | ✔ | ✔ |
| `theme.edit` / `theme.publish` | ✔ | | | | | | | | | ✔ |
| `content.view` (Payload) | ✔ | ✔ | | | | | ✔ | ✔ | ✔ | ✔ |
| `content.edit` (drafts) | ✔ | ✔ | | | | | ✔ | ✔ | | ✔ |
| `content.publish` | ✔ | ✔ | | | | | ✔ | | | ✔ |
| `media.view` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `media.edit` (upload, edit, delete media library files; issue 808) | ✔ | ✔ | | | | | ✔ | ✔ | | |
| `settings.view` | ✔ | ✔ | | | | ✔ | | | | ✔ |
| `settings.edit` (business, stock, demand, checkout, tax) | ✔ | | | | | | | | | |
| `builder.edit` (Package Builder rules, B15; issue 566) | ✔ | | | | | | | | | ✔ |
| `integrations.keys.view_status` | ✔ | ✔ | | | | ✔ | | | | ✔ |
| `integrations.keys.edit` (all connectors except the admin access, email, payment and courier connectors, which are Owner only) | ✔ | | | | | | | | | |
| `staff.manage` (users, roles) | ✔ | | | | | | | | | |
| `staff.invite_limited` (Sales, Warehouse only) | | ✔ | | | | | | | | |
| `audit.view` | ✔ | ✔ | | | | ✔ | | | | ✔ |
| `audit.export` | ✔ | | | | | ✔ | | | | |

\* **Developer / our support**: works only during support access given by the Owner (#291). The Owner can add `integrations.keys.edit`, `settings.edit` and `customers.export` to one support access; they are gone when it ends. It never gets `cost.edit`, `refunds.create`, `staff.manage` or `audit.export`. The admin access (Cloudflare Access), email, payment and courier connectors are Owner only: changing them needs `staff.manage` as well as `integrations.keys.edit`.

`reviews.moderate` without `customers.view` (Content & SEO): in the reviews and questions lists, an author name that is an email address, a phone number or an account id is not returned; the screen shows "Customer" / "ক্রেতা". With `customers.view` it is returned as saved, with a note. Other names show to both (lead decision, 24 Dec 2026).

**The shop's own roles (#287)** are copies of a default role (not of Owner or Developer) made and changed by the Owner only. They never get the keys in `custom_role_denied` of `default-matrix.json`: `audit.export`, `builder.edit` (it also covers the door facts of the Security builder), `cost.edit`, `customers.export`, `refunds.create`, `staff.invite_limited`, `staff.manage`. The seed takes such a key away from an own role that has it (a later release can add to the list), audited `role.permissions`; a key this release does not know stays stored, gives nothing and goes at the next save. `needs` in the same file lists what a key must come with: a role that may change something may view it. A product or variant write or product import that changes a price needs `prices.edit` as well as `catalogue.edit`, and one that changes `manage_inventory`, `allow_backorder` or a stock item link needs `stock.edit` (`src/lib/rbac/product-write.ts`; the same value as stored is not a change). A copy of Sales / Showroom or Warehouse / Stock is for one location, like the original. They give no content (Payload) account.

Owner answers (3 Dec 2026): Accounts sees cost price and margin; **no refund feature at launch** (`refunds.create` Owner only, no Manager limit yet); Order manager has no refunds; Writer edits product text and Payload content; Content & SEO publishes directly.

### 2.10 `audit` (#294) · LAUNCH
| Field | Type | Notes |
|---|---|---|
| actor_user_id | text, null | null = system |
| actor_role | text | role at the time |
| breakglass | bool | support access (#291): its start and end, and every entry of a Developer account; filter `?breakglass=true` |
| action | text | `price.update`, `stock.adjust`, `refund.create`, `role.change`, `login.failed` … |
| entity_type, entity_id | text | |
| before, after | json | secrets masked |
| ip, user_agent | text | |
| source | enum `medusa` \| `payload` \| `system` | |
| created_at | timestamptz | indexed |

Append-only: no update or delete route, and a database trigger (set by migration) rejects every `UPDATE` and `DELETE` on this table, whoever runs it. (The app owns the table, so revoking its own grants would not hold.)

### 2.11 `theme`: Theme & Layout (#353–#357) · LAUNCH
| Model | Field | Type | Notes |
|---|---|---|---|
| `theme_version` | config | json | validated by the theme schema in `packages/config`: palette mode, appearance, fonts, home_layout, hero, header, login, card_style, radius, logos, flags |
| | status | enum `draft` \| `published` \| `archived` | at most one draft and one published |
| | note | text | |
| | created_by | text | |

Feature flags (#355) are part of `config.flags`, so they change only through a theme publish (audited).

### 2.12 `integrations`: connector and payment provider config (#432, #438, #494) · LAUNCH: `integration_connector` only
| Model | Field | Type | Notes |
|---|---|---|---|
| `integration_connector` | slug | text, unique | `bkash`, `nagad`, `sslcommerz`, `cod`, `pathao`, `steadfast`, `brevo`, `whatsapp`, `google_login` … |
| | category | enum `payment` \| `courier` \| `messaging` \| `login` \| `analytics` | |
| | environment | enum `sandbox` \| `live` | |
| | enabled | bool | |
| | status | enum `connected` \| `sandbox` \| `not_connected` \| `error` | |
| | credentials | jsonb `{field: envelope}` (AES-256-GCM per field, additional data `<slug>.<field>`) | key `SETTINGS_ENCRYPTION_KEY` from the server env file (boot secret); never returned in full. The same helper (`apps/backend/src/lib/secrets/encryption.ts`, key versioned for rotation) encrypts any secret value in `shop_settings` (e.g. social-login secrets); non-secret business settings stay plain JSON |
| | settings | json | public, non-secret settings |
| | last_test_at, last_test_result | | |
| `payment_method_config` | connector_id | fk | one per payment connector |
| | display_name | json `{en,bn}` | |
| | logo_url | text | |
| | group | enum `wallets` \| `card_emi` \| `pay_later` | |
| | rank | int | |
| | fee_pct, fee_fixed | numeric, int | passed to the customer as a separate line |
| | min_amount, max_amount | int, null | |
| | rules | json | display rules: districts, amount range, customer group, category exclusions, time window (AND-ed) |
| | options | json | auto-refund on cancel, COD partial advance threshold/amount … |
| `integration_log` | connector_id | fk | |
| | direction | enum `in` \| `out` | |
| | type | enum `request` \| `webhook` \| `test` \| `poll` | |
| | status_code, summary | | |
| | payload | json | redacted; 90-day retention |
| `webhook_event` | source | text | **built (#438, 24 Dec 2026)**: who sent the event, namespaced: `courier:<id>`, `payment:<id>` |
| | event_hash | text | sha-256 of source and body (a payment gateway's: of its signature, which covers every signed field); unique `(source, event_hash)` (where not deleted): an event sent twice is one row |
| | reference | text, null | what it is about on our side (order number); indexed |
| | payload | json | only the fields the source's code allows (no name, phone or address), text cut to 200 characters |
| | outcome | text, null | null until handled; check: `updated` \| `unchanged` \| `unmatched` \| `ignored` \| `failed` (`WEBHOOK_OUTCOMES`, one list for all sources) |
| | deliveries | int, default 1 | how often the same event arrived |
| | | | written only through `storeInboundEvent` (one `insert … on conflict … do update` that also counts a repeat); rows not touched for 90 days are deleted daily (`jobs/webhook-events-prune.ts`). No retry queue: the status job re-asks |
| `payment_check` | | | **built (#521, 27 Dec 2026)**: one row per payment started at a gateway; columns, checks and life in [`payment-check.md`](payment-check.md). Read and written only in `lib/payments/payment-checks.ts` |

### 2.13 `shipping`: courier shipments (#465, #486, #489, #499) · POST-LAUNCH
| Model | Field | Type | Notes |
|---|---|---|---|
| `shipment_event` | id | text | built (#483): `shev_` + sha-256 of the parcel and the form's key, so a form sent twice is one row |
| | fulfillment_id | text | the parcel **is** the Medusa `fulfillment` (no `shipment` table); indexed with `happened_at` |
| | status | text, null | `at_hub`, `out_for_delivery`, `failed_attempt`; null = only a note. A new one needs a migration |
| | branch, note, note_public | text, text, bool | at most 80 and 500 characters; a note is for staff unless `note_public` |
| | happened_at, created_by | timestamptz, text | when it happened (not when it was typed); staff user id. `deleted_at` = withdrawn |
| `courier_status_map` | courier | text | |
| | raw_status | text | |
| | store_status | enum | defaults seeded per provider |
| `courier_rule` | rank | int | auto-pick rules (#489) |
| | conditions | json | district, weight, COD amount |
| | courier | text | fallback = next rule |
| `cod_settlement` | courier, reference, amount, settled_at | | COD reconciliation (#499) |
| `cod_settlement_line` | settlement_id, fulfillment_id, amount, fee | | |

### 2.14 `identity`: phone-unique customers (#213, #217) · LAUNCH
| Model | Field | Type | Notes |
|---|---|---|---|
| `customer_phone` | customer_id | text | linked 1–1 to `customer` |
| | phone_e164 | text, **unique** | `+8801XXXXXXXXX` |
| | verified_at | timestamptz, null | set by OTP later (#536) |

Medusa's `customer.phone` is kept in sync for display, but uniqueness is enforced here because we cannot add a unique index to a core table. The `phonepass` auth provider looks up the customer by this table.

### 2.15 `email_change`: email-change links, the confirmed email and stopped emails (issues 789, 1588, 1738)
| Model | Field | Type | Notes |
|---|---|---|---|
| `email_change_token` | customer_id | text | plain id, no link; indexed |
| | token_hash | text, **unique** | SHA-256 of the link's token; the token itself is never stored |
| | old_email, new_email | text (old: null) | the address before and the one being confirmed |
| | locale | enum `en` \| `bn` | language of the emails |
| | expires_at, consumed_at | timestamptz (consumed: null) | 30 minutes, single use; rows deleted 30 days after use or expiry |
| `customer_email_confirmation` | customer_id | text, **unique** | one row per customer; plain id, no link |
| | email, confirmed_at, source | text / timestamptz / enum `google` \| `email_change` \| `link` \| `order`, null | the confirmed address (lower case), when and how; all three set or none (check constraint) |
| | token_hash, token_email, token_expires_at | text (**unique**) / text / timestamptz, null | the pending confirm-your-email link: SHA-256 only, the address it went to, 60 minutes; all three set or none (check constraint); cleared when used and nightly once expired |
| | holder_email | text, null | the address (lower case) the account's holder confirmed: a link opened while signed in to the account, or a Google sign-in with it (issue 2112); counts only while it equals the confirmed address |
| `email_opt_out` | email_hash, topic | text / enum `reviews` \| `alerts`, **unique together** | an address that asked for no more emails of that topic (issues 1738, 1718): plain SHA-256 of the lower-case address, no customer id (guests too); no row = may be sent; kept when the customer is erased; no route returns the hash |

A customer's email is confirmed only while `customer.email` (lower case) equals `customer_email_confirmation.email`, so the flag is read, never stored a second time, and any email change resets it. Quote emails and an account's price and stock alerts go only to a confirmed address.

**Orders placed without signing in (issue 2112).** Such an order belongs to the customer record without an account that Medusa keeps for the guest's email. It joins an account (`order.customer_id` only; `lib/order-join.ts`) when the account's holder confirmed its email (`holder_email`), the order has that email and the account's mobile number, no other account has either, no change is open on the order and staff never moved it. The activity-log entry `order.joined_account` has an id made from the order id, so an order joins by itself once; staff can move it back to the guest (`order.left_account`, `lib/order-join-undo.ts`). Nothing else is copied or moved: the guest record stays, and coupon uses are not counted again (a coupon limited per customer needs an account; a limit per email counts the order's email). An account that has a Google login for another address than its email, or an email change waiting for its link, joins nothing.

### 2.16 `builder_account`: columns of the shared-link cleanup (issue 1589)
The module's tables are described in its models (`apps/backend/src/modules/builder-account/models`). Two nullable columns let the daily job `prune-shared-packages` delete shared package links nobody uses:
| Model | Field | Type | Notes |
|---|---|---|---|
| `shared_package` | last_viewed_at | timestamptz, null | when the link was last opened or shared again, written at most once a day; null = not since it was made, so the job counts from `created_at`. Links older than the column started at the time of its migration |
| `quotation` | share_code | text, null; indexed (where not deleted) | `shared_package.code` of the link the quotation's PDF opens; plain text, no foreign key; null = the PDF opens the builder. Quotations older than the column got theirs in the same migration where a link matched |

A link not used for 12 months is deleted, except one a stored quotation points at (whatever its status) and one whose package a customer has saved.

**A quotation's own link (issue 1786, no new column).** A shopper's link has a `fingerprint` made from the package and its prices, so the same package gives the same code. A quotation's link has `quotation:{number}` instead, so it is never shared with another quotation or shopper. Withdrawing soft-deletes the row, sets its fingerprint to `withdrawn:{id}` and clears `quotation.share_code`; the next link of the same package or quotation is a new row with a new random code. Links of quotations made before this change stay one per package.

`shop_setting` key `quotations {link_days}` (1 to 365, null = off, the default): a quotation's own link stops opening that many days after `quotation.expires_at`, or after the link was made when that is later. Worked out on each request, never stored.

### 2.17 `return_notice`: what staff tell the customer about a return (issue 1835)
| Model | Field | Type | Notes |
|---|---|---|---|
| `return_notice` | return_id | text, **unique** | Medusa's return; plain id, no link and no foreign key (another module's table) |
| | message | text, null, check 1 to 500 characters | why staff declined the customer's request or cancelled their return, for the customer to read |
| | finished_at | timestamptz, null | staff marked their work on a received return as finished; says nothing about money |

One row per return at most; no row, or a row with both null, means staff said nothing. The table exists because Medusa soft-deletes a declined request and then no longer updates it, so `return.metadata` cannot hold the message. The order, the customer and the state are read from the return and never copied. Who wrote it is in the audit log (`order.return_notice`), without the text. Rows are never soft-deleted: a removed or erased message is null. Written only by `lib/return-notice.ts`: under the order's lock, the message only on a declined or cancelled return the customer began (never an exchange or a claim), `finished_at` only on a return that is received, fully or partly.

## 3. Payload (CMS) collections
Payload stores its data in the same Postgres server, in its **own database** `payload` (ADR 0003). It is not part of the Medusa model and never joins with it; it refers to Medusa records by id or handle only.

| Collection / global | Purpose | Issues |
|---|---|---|
| `pages` | About, contact, policies, help, landing pages | #245, #513 |
| `posts`, `authors`, `guide_categories` | Blog and guides | #513 |
| `faqs` | FAQ entries | #513 |
| `hero_slides` + global `hero_settings` | Home hero A/B/C, schedule, audience, linked variant id | #328, #329 |
| global `menus` | Mega menu and footer menus | #533 |
| `media` | CMS images on R2 under `cms/` | #583 |
| `users` | **Launch:** Payload's own editor accounts (email + password) behind Cloudflare Access, with role keys `content.*` copied from the matrix. **Post-launch:** shadow records from Medusa single sign-on (no passwords) | #577, #292, ADR 0003 |

All text fields localised `en`/`bn`; drafts and versions on.

## 4. ER diagram

Core Medusa entities are shown only where our modules link to them. Dashed lines (`..`) are **module links**, solid lines are foreign keys inside one module.

```mermaid
erDiagram
    PRODUCT ||--|{ PRODUCT_VARIANT : has
    PRODUCT }o--o{ PRODUCT_CATEGORY : "in"
    PRODUCT_VARIANT ||--|| PRICE_SET : "priced by (link)"
    PRICE_SET ||--|{ PRICE : "cash price"
    PRODUCT_VARIANT ||--|| INVENTORY_ITEM : "stocked as (link)"
    INVENTORY_ITEM ||--|{ INVENTORY_LEVEL : "per location"
    INVENTORY_LEVEL }o--|| STOCK_LOCATION : at
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--o{ FULFILLMENT : "fulfilled by"
    USER ||--o| USER_ROLE : ".."

    BRAND ||--o{ PRODUCT : ".. brand"
    PRODUCT_VARIANT ||--o| VARIANT_COST : ".. cost (role-protected)"
    PRODUCT_VARIANT ||--o| VARIANT_PRICE_INFO : ".. call for price"
    PRODUCT_VARIANT ||--o{ PRICE_HISTORY : ".."
    ATTRIBUTE ||--o{ CATEGORY_ATTRIBUTE : "facet of"
    PRODUCT_CATEGORY ||--o{ CATEGORY_ATTRIBUTE : ".."
    ATTRIBUTE ||--o{ PRODUCT_ATTRIBUTE_VALUE : "value of"
    PRODUCT ||--o{ PRODUCT_ATTRIBUTE_VALUE : ".."
    PRODUCT_CATEGORY ||--o{ FILTER_PAGE : ".."
    PRODUCT_CATEGORY ||--o| CATEGORY_CONTENT : ".."
    PRODUCT ||--o| PRODUCT_AVAILABILITY : ".. discontinued"
    PRODUCT_VARIANT ||--o{ EXPECTED_RESTOCK : ".."
    PRODUCT_VARIANT ||--o{ STOCK_ALERT : ".. notify me"
    PRODUCT_VARIANT ||--o{ PRODUCT_REQUEST : ".."
    CUSTOMER ||--o{ STOCK_ALERT : ".."
    CUSTOMER ||--|| CUSTOMER_PHONE : ".. unique phone"

    ROLE ||--|{ ROLE_PERMISSION : grants
    ROLE ||--o{ USER_ROLE : assigned
    USER ||--o{ USER_LOCATION_SCOPE : ".."
    USER ||--o| STAFF_SECURITY : ".. 2FA, lockout"
    USER ||--o{ AUDIT_ENTRY : "acts in"

    INTEGRATION_CONNECTOR ||--o| PAYMENT_METHOD_CONFIG : "payment display"
    INTEGRATION_CONNECTOR ||--o{ INTEGRATION_LOG : logs
    ORDER ||--o{ SHIPMENT : ".. parcels"
    FULFILLMENT ||--o| SHIPMENT : ".."
    SHIPMENT ||--|{ SHIPMENT_EVENT : events
    COD_SETTLEMENT ||--|{ COD_SETTLEMENT_LINE : lines
    SHIPMENT ||--o{ COD_SETTLEMENT_LINE : settled

    SETTING {
        text key UK
        json value
    }
    THEME_VERSION {
        json config
        enum status
    }
    INSTALLATION_BAND {
        enum applies_to
        int min_amount
        int max_amount
        int price
    }
    NOTIFICATION_TEMPLATE {
        text event
        enum channel
        enum locale
    }
    WEBHOOK_EVENT {
        text provider
        text external_id
    }
    REDIRECT {
        text from_path UK
        int status
    }
```

Standalone tables (`SETTING`, `THEME_VERSION`, `INSTALLATION_BAND`, `INSTALLATION_EXTRA`, `NOTIFICATION_TEMPLATE`, `WEBHOOK_EVENT`, `REDIRECT`, `SEO_TEMPLATE`, `COURIER_STATUS_MAP`, `COURIER_RULE`) hold store-wide configuration or technical records and link to nothing.

## 5. Left out on purpose
- **Multi-tenant columns** (`client_id`): one database per client.
- **Product variants for options** (colour, length): one variant per product until a product really needs options.
- **Stored stock state or margin**: always computed, so they cannot drift.
- **Purchase orders, suppliers, landed cost** (P4, #417): `expected_restock` stands in for the Expected state until then.
- **Serial/IMEI tracking** (P4, #430), **POS** (#397), **points/segments/trade accounts** (#419), **promotions engine beyond Medusa promotions** (#436), **warranty claims** (#349, its model is in the issue; added when the owner confirms it is needed at launch), **reviews and Q&A** (#325; a `review` module is added in S3 with its own design note).
- **ERP sync tables**: the import is one-time (HANDOFF §2.1). `product.external_id` keeps the ERP id for the pre-launch refresh (#67) only.
