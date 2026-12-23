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

| Module                  | Launch                | What ships at launch                                                                                                                      | Post-launch                                                                               |
| ----------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `brand` (§2.1)          | **LAUNCH**            | all                                                                                                                                       | —                                                                                         |
| `pricing_extras` (§2.2) | **LAUNCH**            | `variant_cost` (cost price, role-protected), `variant_price_info` (card price, call for price)                                            | `price_history`, margin guard                                                             |
| `attribute` (§2.3)      | **LAUNCH**            | `attribute`, `category_attribute`, `product_attribute_value` (filters)                                                                    | `filter_page`                                                                             |
| stock state (§2.5)      | **LAUNCH**, no module | computed from Medusa inventory + `shop_settings.stock` thresholds: in stock / low / out of stock                                          | `availability` module (`discontinued`, `expected_restock`): no "Expected" state at launch |
| `demand` (§2.6)         | **LAUNCH**            | all                                                                                                                                       | —                                                                                         |
| `shop_settings` (§2.8)  | **LAUNCH**            | `setting` keys `business`, `stock`, `demand`, `accounts`, `checkout` (VAT is the Medusa tax rate, §1)                                     | `notification_template` (launch emails use code templates)                                |
| `rbac` (§2.9)           | **LAUNCH** (minimal)  | `role`, `role_permission`, `user_role`, `staff_security` (lockout, disabled); 10 seeded roles; deny-by-default middleware; cost stripping | `user_location_scope`, `breakglass_grant` UI, custom-role editor, invite preview          |
| `audit` (§2.10)         | **LAUNCH**            | all                                                                                                                                       | export screen polish                                                                      |
| `theme` (§2.11)         | **LAUNCH**            | `theme_version` (draft/publish) + flags                                                                                                   | logo slots UI, versions list                                                              |
| `integrations` (§2.12)  | **LAUNCH** (minimal)  | `integration_connector` (encrypted credentials: email provider first)                                                                     | `payment_method_config`, `integration_log`, `webhook_event` (online gateways)             |
| `identity` (§2.14)      | **LAUNCH**            | `customer_phone` (unique) + `phonepass` auth provider                                                                                     | OTP (`verified_at`)                                                                       |
| `seo` (§2.4)            | POST-LAUNCH           | SEO basics at launch come from code templates + product/category fields                                                                   | overrides, category content, redirects manager                                            |
| `installation` (§2.7)   | POST-LAUNCH           | —                                                                                                                                         | bands                                                                                     |
| `shipping` (§2.13)      | POST-LAUNCH           | manual courier: Medusa manual fulfilment + tracking number (core `fulfillment` labels)                                                    | courier APIs, events, COD settlement                                                      |

Launch payments use Medusa core only: COD = `pp_system_default`; "pay at showroom" = a second manual provider (same tiny class, different id). Store pickup = a Medusa shipping option at the showroom location. One stock location (showroom) is seeded.

## 1. Medusa core entities we use

| Medusa module           | Entities                                                                                                                 | How we use them                                                                                                                                                                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product                 | `product`, `product_variant`, `product_option`, `product_category`, `product_tag`, `product_image`                       | Catalogue. One variant per product by default (#58). Category tree = `product_category` with `parent_category_id`. `product.handle` = URL slug with the model number (technical-seo-spec §2). `product.external_id` = ERP id. `variant.sku` = ERP code. `variant.ean`/`upc` = GTIN when known. |
| Pricing                 | `price_set`, `price`, `price_list`, `price_rule`                                                                         | Cash price = the default BDT price (what the cart charges). Card/EMI price is **not** a Medusa price: it is a display field in `pricing_extras` (ADR 0008 §4). Dealer prices for Arvex later = price lists on a customer group.                                                                |
| Inventory               | `inventory_item`, `inventory_level`, `reservation_item`                                                                  | Stock per location. Reservations on order placement.                                                                                                                                                                                                                                           |
| Stock location          | `stock_location`, `stock_location_address`                                                                               | Showroom and warehouse (#276).                                                                                                                                                                                                                                                                 |
| Sales channel           | `sales_channel`                                                                                                          | `web` at launch; `pos` in P4.                                                                                                                                                                                                                                                                  |
| Region / Currency / Tax | `region` (Bangladesh, BDT), `tax_region`, `tax_rate`                                                                     | VAT from client config, default 0 % until confirmed (#5).                                                                                                                                                                                                                                      |
| Customer                | `customer`, `customer_address`, `customer_group`                                                                         | Shoppers. Arvex dealers later = a customer group.                                                                                                                                                                                                                                              |
| Auth                    | `auth_identity`, `provider_identity`                                                                                     | Customer and staff identities. Phone login adds a custom provider (ADR 0002).                                                                                                                                                                                                                  |
| User                    | `user`, `invite`                                                                                                         | Staff accounts. Roles are ours (`rbac`).                                                                                                                                                                                                                                                       |
| Cart / Order            | `cart`, `line_item`, `shipping_method`, `order`, `order_line_item`, `order_change`, `return`, `claim`, `exchange`        | Checkout and order processing. Draft orders for phone/showroom sales (#346).                                                                                                                                                                                                                   |
| Payment                 | `payment_collection`, `payment_session`, `payment`, `capture`, `refund`                                                  | bKash, Nagad, SSLCOMMERZ, COD, pay at showroom via our payment providers.                                                                                                                                                                                                                      |
| Fulfillment             | `fulfillment_set`, `service_zone`, `geo_zone`, `shipping_option`, `shipping_profile`, `fulfillment`, `fulfillment_label` | Courier delivery options and fulfilments via our courier providers.                                                                                                                                                                                                                            |
| Promotion               | `promotion`, `promotion_rule`, `application_method`, `campaign`                                                          | Launch coupons/campaigns (#350).                                                                                                                                                                                                                                                               |
| Notification            | `notification`                                                                                                           | Email/WhatsApp/SMS sends through providers (#484).                                                                                                                                                                                                                                             |
| API key                 | `api_key`                                                                                                                | Publishable key for the storefront; secret keys for jobs.                                                                                                                                                                                                                                      |
| Store                   | `store`                                                                                                                  | Store name, default currency, default sales channel and location.                                                                                                                                                                                                                              |
| Translation             | translations for product, category and custom models                                                                     | Bangla product titles, descriptions and category names (ADR 0008 §6).                                                                                                                                                                                                                          |
| File                    | (provider only)                                                                                                          | R2 through the S3 file provider (#22).                                                                                                                                                                                                                                                         |

Product `metadata` holds data we only display and never filter on (#58):

```
metadata: {
  model_number, mpn, research_confidence, needs_check, warranty,      // from ERP/research
  key_specs: { "Resolution": "4MP", ... },                            // display-only specs
  spec_groups: [ { group: {en,bn}, rows: [ {label:{en,bn}, value:{en,bn}} ] } ]
}
```

Anything that is filtered, sorted, faceted or used by the builder is **not** metadata: it is a typed attribute value (§2.3).

## 2. Custom modules

Thirteen small modules. Each one has a single owner (see `modules-and-apis.md`). Names match the issues.

### 2.1 `brand` (#299) · LAUNCH

| Field       | Type           | Notes                                  |
| ----------- | -------------- | -------------------------------------- |
| name        | text           | unique                                 |
| handle      | text           | unique, URL slug for `/brand/{handle}` |
| logo_url    | text           | R2                                     |
| description | json `{en,bn}` |                                        |
| website     | text, null     |                                        |
| is_active   | bool           |                                        |
| rank        | int            | sort order                             |

Link: `product` *—1 `brand` (many products, one brand). Brand is parsed from the ERP `model_name` at import (HANDOFF §3 Data).

### 2.2 `pricing_extras` (#300, #301, #352) · LAUNCH (`price_history` post-launch)

| Model                | Field            | Type                                         | Notes                                                                                                    |
| -------------------- | ---------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `variant_cost`       | variant_id       | text                                         | linked 1–1 to `product_variant`                                                                          |
|                      | cost_amount      | int (BDT)                                    | **role-protected**: only `cost.view`                                                                     |
|                      | source           | enum `erp_import` \| `manual` \| `po_landed` |                                                                                                          |
|                      | updated_by       | text (user id)                               |                                                                                                          |
| `variant_price_info` | variant_id       | text                                         | linked 1–1                                                                                               |
|                      | call_for_price   | bool                                         | hides price and Add to cart (#301)                                                                       |
|                      | card_amount      | int (BDT), null                              | regular card/EMI price shown next to the cash price; display only (ADR 0008 §4)                          |
|                      | price_updated_at | timestamptz                                  | PDP "price updated" stamp                                                                                |
| `price_history`      | variant_id       | text                                         |                                                                                                          |
|                      | price_type       | enum `cash` \| `card`                        |                                                                                                          |
|                      | amount           | int (BDT)                                    |                                                                                                          |
|                      | valid_from       | timestamptz                                  | one row per change; feeds the 30-day strike-through rule (admin-panel-spec §2) and the PDP price history |

`variant_price_info` is readable on product reads through a read-only link (`fields=+variants.price_info.*`). `variant_cost` deliberately has **no** module link, so it can never be pulled into a product read; only permission-checked routes read it through the module service.

Margin is **computed**, never stored: `(cash_price − cost) / cash_price`. The minimum-margin guard value lives in `shop_settings` (`pricing.min_margin_pct`).

### 2.3 `attribute`: spec attributes and filter pages (#302, #310, #311, #548) · LAUNCH (`filter_page` post-launch)

| Model                     | Field            | Type                                                           | Notes                                                                                                             |
| ------------------------- | ---------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `attribute`               | key              | text, unique                                                   | e.g. `resolution_mp`, `channels`, `poe_budget_w`                                                                  |
|                           | label            | json `{en,bn}`                                                 |                                                                                                                   |
|                           | type             | enum `enum` \| `enum_multi` \| `number` \| `boolean` \| `text` | `enum_multi`: several allowed values on one product (e.g. `power` = PoE + 12V; product-owner decision 3 Dec 2026) |
|                           | unit             | text, null                                                     | `MP`, `W`, `TB`, `ch`                                                                                             |
|                           | options          | json, null                                                     | allowed values for `enum`, each `{value, label:{en,bn}}`                                                          |
|                           | is_filter        | bool                                                           | can be a facet                                                                                                    |
|                           | is_builder_attr  | bool                                                           | read by the Package Builder rules (P2)                                                                            |
| `category_attribute`      | category_id      | text                                                           | linked to `product_category`                                                                                      |
|                           | attribute_id     | fk → attribute                                                 |                                                                                                                   |
|                           | rank             | int                                                            | facet order (drag in A06)                                                                                         |
|                           | is_facet         | bool                                                           |                                                                                                                   |
|                           | display          | enum `checkbox` \| `range` \| `chip`                           | `chip` draws the values as pills in the filter sidebar (issue 969)                                                |
| `product_attribute_value` | product_id       | text                                                           | linked to `product`                                                                                               |
|                           | attribute_id     | fk → attribute                                                 |                                                                                                                   |
|                           | value_text       | text, null                                                     | `enum` value or `text`                                                                                            |
|                           | value_list       | text[], null                                                   | `enum_multi` values                                                                                               |
|                           | value_number     | numeric, null                                                  | exact decimal (Medusa `bigNumber`)                                                                                |
|                           | value_bool       | bool, null                                                     |                                                                                                                   |
| `filter_page`             | category_id      | text                                                           |                                                                                                                   |
|                           | filters          | json                                                           | `{attribute_key: [values]}` or a price band; max 2 filters                                                        |
|                           | path             | text, unique                                                   | `/cctv-camera/dahua-4mp`                                                                                          |
|                           | title, h1, intro | json `{en,bn}`                                                 |                                                                                                                   |
|                           | search_demand    | text                                                           |                                                                                                                   |
|                           | status           | enum `indexed` \| `noindex`                                    | only `indexed` goes in the sitemap                                                                                |

Unique `(product_id, attribute_id)`. Typed columns let Postgres validate and let the indexer push clean facets to Meilisearch.

### 2.4 `seo` (#304, #309, #514, #517) · POST-LAUNCH

| Model              | Field                                | Type                                                               | Notes                                                                                                                                                                                           |
| ------------------ | ------------------------------------ | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seo_override`     | entity_type                          | enum `product` \| `category` \| `brand` \| `filter_page` \| `page` |                                                                                                                                                                                                 |
|                    | entity_id                            | text                                                               |                                                                                                                                                                                                 |
|                    | title, meta_description              | json `{en,bn}`                                                     | overrides on top of templates                                                                                                                                                                   |
|                    | canonical                            | text, null                                                         |                                                                                                                                                                                                 |
|                    | noindex                              | bool                                                               |                                                                                                                                                                                                 |
| `category_content` | category_id                          | text                                                               | linked 1–1 to `product_category`. **Not built:** until then the same shapes live in category `metadata` and are edited through `POST /admin/categories/:id/content` (modules-and-apis.md §1.3b) |
|                    | h1, intro, bottom_text               | json `{en,bn}`                                                     |                                                                                                                                                                                                 |
|                    | faqs                                 | json `[{q:{en,bn}, a:{en,bn}}]`                                    |                                                                                                                                                                                                 |
| `seo_template`     | entity_type                          | enum                                                               | e.g. `{Model} Price in Bangladesh \| {Store}`                                                                                                                                                   |
|                    | title_template, description_template | json `{en,bn}`                                                     |                                                                                                                                                                                                 |
| `redirect`         | from_path                            | text, unique                                                       |                                                                                                                                                                                                 |
|                    | to_path                              | text, null                                                         | null + `status 410` = gone                                                                                                                                                                      |
|                    | status                               | int `301` \| `410`                                                 |                                                                                                                                                                                                 |
|                    | source                               | enum `manual` \| `slug_change`                                     |                                                                                                                                                                                                 |

### 2.5 `availability`: stock state and expected restock (#182, #314, #319) · module POST-LAUNCH; computed state LAUNCH

| Model                  | Field                    | Type                                     | Notes                                    |
| ---------------------- | ------------------------ | ---------------------------------------- | ---------------------------------------- |
| `product_availability` | product_id               | text                                     | linked 1–1 to `product`                  |
|                        | discontinued             | bool                                     |                                          |
|                        | successor_product_id     | text, null                               | 301 or link to the newer model           |
| `expected_restock`     | variant_id               | text                                     |                                          |
|                        | quantity                 | int                                      |                                          |
|                        | expected_date            | date                                     |                                          |
|                        | supplier_name, reference | text                                     |                                          |
|                        | status                   | enum `open` \| `received` \| `cancelled` | replaced by purchase orders in P4 (#417) |

**At launch** there is no `availability` module: the state is `in_stock` / `low_stock` / `out_of_stock` only.

`stock_state` is **computed** on read, never stored: sum of `inventory_level.available_quantity` over locations in the `web` sales channel, then
`discontinued` → `discontinued`; qty ≥ `in_stock_min` (default 4) → `in_stock`; 1..3 → `low_stock`; 0 and an open `expected_restock` → `expected`; else `out_of_stock`. Thresholds live in `shop_settings` (`stock.*`); a product can override `in_stock_min` with its own `metadata.in_stock_min` (issue 817, set only through `POST /admin/products/:id/stock-threshold`). The Meilisearch document stores the computed state so listings can sort out-of-stock last.

### 2.6 `demand`: notify me and product requests (#321, #324) · LAUNCH

| Model             | Field                  | Type                                                                | Notes                                                                                                                     |
| ----------------- | ---------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `stock_alert`     | variant_id, product_id | text                                                                |                                                                                                                           |
|                   | customer_id            | text, null                                                          | guests allowed                                                                                                            |
|                   | email                  | text                                                                | lower case; launch sends by email only                                                                                    |
|                   | phone                  | text, null                                                          | `01XXXXXXXXX`                                                                                                             |
|                   | locale                 | enum `en` \| `bn`                                                   | language of the notice                                                                                                    |
|                   | status                 | enum `active` \| `sending` \| `notified` \| `failed` \| `cancelled` | `sending` = back in stock, handed to the email provider; `notified` = email sent; `failed` = the last retry failed (#496) |
|                   | notified_at            | timestamptz, null                                                   |                                                                                                                           |
|                   | rearm_count            | integer, default 0                                                  | times staff re-armed it (issue 857); part of the back-in-stock email key                                                  |
| `product_request` | variant_id, product_id | text, null                                                          | or free text                                                                                                              |
|                   | product_text           | text, null                                                          |                                                                                                                           |
|                   | quantity               | int                                                                 |                                                                                                                           |
|                   | name, phone            | text                                                                | phone `01XXXXXXXXX`                                                                                                       |
|                   | email, note            | text, null                                                          | `note` is the customer's                                                                                                  |
|                   | locale                 | enum `en` \| `bn`                                                   |                                                                                                                           |
|                   | status                 | enum `open` \| `called` \| `fulfilled` \| `closed`                  |                                                                                                                           |
|                   | staff_note             | text, null                                                          | call-back notes                                                                                                           |

Unique active alert per `(variant_id, email)` for guests and per `(variant_id, customer_id)` for signed-in customers (partial unique indexes, issue 1095); guest rows are never attached to an account by email. One back-in-stock email goes to each address per variant. All of it is PII: only admin routes with `demand.view` return it.

### 2.6b `reviews`: product reviews and questions (issue 903)

| Model              | Field                   | Type                                                    | Notes                                                                                                                                                                                                                                                                                                                        |
| ------------------ | ----------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `product_review`   | product_id, customer_id | text                                                    | plain ids, no link; **unique per `(product_id, customer_id)`**                                                                                                                                                                                                                                                               |
|                    | author_name             | text, null                                              | public name, first name + last initial ("Rahim U."), fixed when written                                                                                                                                                                                                                                                      |
|                    | rating                  | int                                                     | 1–5 (check constraint)                                                                                                                                                                                                                                                                                                       |
|                    | title                   | text, null                                              | up to 100 characters                                                                                                                                                                                                                                                                                                         |
|                    | text                    | text                                                    | 10–2,000 characters, plain text                                                                                                                                                                                                                                                                                              |
|                    | status                  | enum `pending` \| `approved` \| `rejected` \| `hidden`  | new and edited reviews are `pending`; `hidden` (issue 326) = staff took it off the page, kept and reversible                                                                                                                                                                                                                 |
|                    | reply, replied_at       | text / timestamptz, null                                | the shop's public reply                                                                                                                                                                                                                                                                                                      |
| `product_question` | product_id, customer_id | text                                                    |                                                                                                                                                                                                                                                                                                                              |
|                    | author_name             | text, null                                              | as above                                                                                                                                                                                                                                                                                                                     |
|                    | question                | text                                                    | 10–500 characters, plain text                                                                                                                                                                                                                                                                                                |
|                    | status                  | enum `pending` \| `published` \| `rejected` \| `hidden` | `published` needs an answer                                                                                                                                                                                                                                                                                                  |
|                    | answer, answered_at     | text / timestamptz, null                                | from staff                                                                                                                                                                                                                                                                                                                   |
|                    | answered_by             | text, null                                              | issue 327: the staff display name shown with the answer, fixed when it is chosen; null = the shop. Never an email or a user id                                                                                                                                                                                               |
|                    | show_in_faq             | boolean, default false                                  | issue 327: staff put this published question in the product FAQ block and its FAQPage markup; turned off when the question leaves the page. **Check `product_question_faq_published_check`:** `not show_in_faq or (status = 'published' and answer is not null)`, so no write can mark an unanswered or unpublished question |
| `review_block`     | customer_id             | text                                                    | issue 326: a customer who may not write reviews or questions; **unique**; unblocking deletes the row (the audit log keeps the history)                                                                                                                                                                                       |

Only signed-in customers write either. A review needs a delivered (or completed), not cancelled order of that account holding the product, so every review is a verified purchase. Store routes return `author_name` and the text only; the customer id never leaves the module. Staff delete a review or question with a soft delete (`deleted_at`): no route returns it or brings it back. Store routes never return a `hidden`, deleted or pending item, the word `hidden`, or anything about the block list.

### 2.6c `media`: the media library (issue 808) · POST-LAUNCH

| Model        | Field                   | Type                  | Notes                                                                                                                                                                                               |
| ------------ | ----------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `media_item` | url                     | text, unique (active) | public address; photos already on products, brand logos and banners are added by this address the first time the library is read                                                                    |
|              | file_key                | text, null            | provider key of a file the library stored (`media-<uuid>.<ext>`, generated, never the uploaded name); null for synced photos                                                                        |
|              | filename                | text                  | display name only, sanitised, never a storage path                                                                                                                                                  |
|              | mime_type, kind, source | text                  | `image/jpeg \| png \| webp \| avif` read from the bytes; `kind` `image` or `document` (`application/pdf`, up to 10 MB, no script or launch actions); `source` `upload \| product \| banner \| logo` |
|              | size_bytes              | int, null             |                                                                                                                                                                                                     |
|              | alt, tags               | json, null            | alt `{en, bn}`; tags list                                                                                                                                                                           |
|              | uploaded_by             | text, null            | staff user id; null for synced                                                                                                                                                                      |

A product's PDF downloads are `product.metadata.documents`: an ordered list of `{media_id, url, title: {en, bn?}, size_bytes}` set by `POST /admin/products/:id/documents` (at most 10; address and size copied from the library row; the storefront lists them under "Downloads"). "Where used" is computed live from products (images, thumbnail, documents), brand logos and the banner settings, never stored; a file used anywhere cannot be deleted (409). Uploads travel as base64 JSON (`POST /admin/media`), up to 5 MB each.

### 2.7 `installation`: package-value bands (#336, #337) · POST-LAUNCH

| Model                | Field      | Type                                   | Notes                                                         |
| -------------------- | ---------- | -------------------------------------- | ------------------------------------------------------------- |
| `installation_band`  | applies_to | enum `cctv` \| `security` \| `network` |                                                               |
|                      | min_amount | int                                    |                                                               |
|                      | max_amount | int, null                              | null = and above                                              |
|                      | price      | int, null                              | null = site survey required                                   |
| `installation_extra` | key        | text                                   | `outside_dhaka`, `above_15ft`, `conduit_per_m`, `extra_cable` |
|                      | label      | json `{en,bn}`                         |                                                               |
|                      | pricing    | enum `fixed` \| `per_unit` \| `quote`  |                                                               |
|                      | amount     | int, null                              |                                                               |

The pricing method (`bands` \| `per_device` \| `survey_only`) is a `shop_settings` key. Bands must not overlap or leave gaps (validated on save). A client with `flags.installation = false` keeps the module installed but unused (both TMEBD and Arvex install since 12 Dec 2026).

### 2.8 `shop_settings`: business settings and store rules (#367, #627, #323, #369) · LAUNCH (`notification_template` post-launch)

One module for everything that is "one value per store". Every key has a zod schema in `packages/clients/src/settings.ts` (shared by the backend and the storefront); `POST /admin/settings/:key` validates the whole value before saving.

| Model                                 | Field         | Type                                          | Notes                                                                                             |
| ------------------------------------- | ------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `shop_setting`                        | key           | text, unique                                  | `business`, `stock`, `demand`, `checkout`, `tax`, `order_alerts`, `couriers`, `theme`, `payments` |
|                                       | value         | json                                          | validated by the key's schema                                                                     |
|                                       | updated_by    | text, null                                    | user id; null = seed                                                                              |
| `notification_template` (post-launch) | event         | text                                          | `order.placed`, `stock.back_in_stock` …                                                           |
|                                       | channel       | enum `email` \| `sms` \| `whatsapp` \| `push` |                                                                                                   |
|                                       | locale        | enum `en` \| `bn`                             |                                                                                                   |
|                                       | subject, body | text                                          | variables like `{order_no}`                                                                       |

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

Other keys: `stock {in_stock_min, out_of_stock_listing?}` (`last` | `natural` | `hide`, issue 817; absent = `last`), `demand {notify_me, product_requests, waiting_count?, waiting_count_min?}` (issue 817: the public waiting count, off by default, shown from `waiting_count_min` people, at least 2, default 3), `checkout {cod_confirm_note{en,bn}}`, `tax {vat_rate_pct, prices_include_tax}` (Owner only; synced to Medusa's `vat` tax rate and the BDT currency and region price preferences in the same workflow; core `/admin/tax-rates` writes are blocked), `order_alerts {emails[]}`, `couriers {tracking_url_templates{<courier_slug>: "https://…{tracking_number}…"}}` (`settings.edit`; seeded empty; read by #624), `payments {methods[{code, name{en,bn}, min_order, max_order, districts[], fee_percent}]}` (#494; Admin → Settings → Business & legal → Payments; list order = checkout order; null limits and no districts = always offered; `fee_percent` 0–10 with 2 decimals on SSLCOMMERZ and bKash only, 0 by default and for rules saved before it existed: the customer's online-payment fee, charged as a server-written cart line item `metadata.payment_fee {code, percent}` when the gateway session is created; a method missing from the list follows with its defaults; seeded with the built-in names and no limits; applied by `GET /store/carts/:id/payment-methods` and again when the cart completes).

Seeded from `clients/<id>/client.json` (`defaultSettings`); the seed never overwrites a key that exists; the admin edits it. `GET /store/settings/storefront` adds the delivery fees from the shipping options.

### 2.9 `rbac`: roles and permissions (#281–#291) · LAUNCH (minimal)

| Model                               | Field                        | Type              | Notes                                                                                     |
| ----------------------------------- | ---------------------------- | ----------------- | ----------------------------------------------------------------------------------------- |
| `role`                              | key                          | text, unique      | `owner`, `manager`, `sales`, … or `custom_<n>`                                            |
|                                     | name, description            | json `{en,bn}`    |                                                                                           |
|                                     | is_default                   | bool              | default roles are updated by the seed; custom ones never                                  |
|                                     | base_role_key                | text, null        | for duplicated roles                                                                      |
|                                     | refund_limit                 | int, null         | post-launch (Manager's refund limit when refunds ship)                                    |
| `role_permission`                   | role_id                      | fk                |                                                                                           |
|                                     | permission_key               | text              | from `packages/permissions`                                                               |
| `user_role`                         | user_id                      | text              | linked 1–1 to `user` (one role per user)                                                  |
|                                     | role_id                      | fk                |                                                                                           |
| `user_location_scope` (post-launch) | user_id                      | text              |                                                                                           |
|                                     | stock_location_id            | text              | for `stock.edit_own_location`                                                             |
| `staff_security`                    | user_id                      | text              | linked 1–1 to `user`                                                                      |
|                                     | failed_logins                | int               |                                                                                           |
|                                     | locked_until                 | timestamptz, null |                                                                                           |
|                                     | disabled                     | bool              | offboarding (#290)                                                                        |
|                                     | sessions_revoked_at          | timestamptz, null | set on disable; a session or token issued before it gets 401, also after re-enable (#290) |
| `breakglass_grant` (post-launch)    | granted_by                   | text (Owner)      |                                                                                           |
|                                     | grantee_user_id              | text              |                                                                                           |
|                                     | reason                       | text              |                                                                                           |
|                                     | starts_at, ends_at, ended_at | timestamptz       |                                                                                           |

Staff 2FA uses **Medusa core MFA** (TOTP, built in since 2.15.5), so there are no TOTP columns here. At launch, Cloudflare Access is the required second factor in front of the admin (owner decision).

Permission keys are code, not data: the list and the default matrix live in `packages/permissions/default-matrix.json` (#281). The DB stores which keys each role has; the seed writes the defaults.

**Launch enforcement (minimal, lead decision 3 Dec):**

- a route table `METHOD /admin/path → permission key` covering every core and custom `/admin/*` route; unmapped routes → Owner only (deny by default)
- cost and margin stripped from every response, export and search document for roles without `cost.view`
- 10 roles seeded; one role per user
- Developer accounts are created **disabled**. The Owner enables one when support is needed (audited). This manual step stands in for the break-glass flow until after launch.

#### Default role matrix (owner-confirmed 3 Dec 2026)

✔ = granted. Keys follow #281. Launch-relevant keys only; post-launch keys (promotions, reviews, purchasing) are added with their features.

| Permission key                                                                          | Owner | Manager | Order mgr | Sales/Showroom | Warehouse/Stock | Accounts | Content & SEO | Writer | Support (RO) | Developer* |
| --------------------------------------------------------------------------------------- | ----- | ------- | --------- | -------------- | --------------- | -------- | ------------- | ------ | ------------ | ---------- |
| `catalogue.view`                                                                        | ✔     | ✔       | ✔         | ✔              | ✔               | ✔        | ✔             | ✔      | ✔            | ✔          |
| `catalogue.edit` (create/delete, categories, brands, attributes)                        | ✔     | ✔       |           |                |                 |          |               |        |              | ✔          |
| `catalogue.edit_content` (text, specs, media, Bangla, SEO fields)                       | ✔     | ✔       |           |                |                 |          | ✔             | ✔      |              | ✔          |
| `prices.view`                                                                           | ✔     | ✔       | ✔         | ✔              | ✔               | ✔        | ✔             |        | ✔            | ✔          |
| `prices.edit`                                                                           | ✔     | ✔       |           |                |                 |          |               |        |              | ✔          |
| `cost.view` (cost price, margin)                                                        | ✔     | ✔       |           |                |                 | ✔        |               |        |              | ✔          |
| `cost.edit`                                                                             | ✔     |         |           |                |                 |          |               |        |              |            |
| `stock.view`                                                                            | ✔     | ✔       | ✔         | ✔              | ✔               | ✔        | ✔             |        | ✔            | ✔          |
| `stock.edit` (adjust, count)                                                            | ✔     | ✔       |           |                | ✔               |          |               |        |              | ✔          |
| `orders.view`                                                                           | ✔     | ✔       | ✔         | ✔              | ✔               | ✔        |               |        | ✔            | ✔          |
| `orders.create` (draft/phone/showroom orders)                                           | ✔     | ✔       | ✔         | ✔              |                 |          |               |        |              | ✔          |
| `orders.edit` (confirm COD, cancel, notes, tracking no.)                                | ✔     | ✔       | ✔         | ✔              |                 |          |               |        |              | ✔          |
| `orders.fulfil` (pack, ship, pickup)                                                    | ✔     | ✔       | ✔         |                | ✔               |          |               |        |              | ✔          |
| `refunds.create` (post-launch feature; Owner only until then)                           | ✔     |         |           |                |                 |          |               |        |              |            |
| `payments.mark_paid` (mark a COD / showroom payment as received; lead decision 3 Dec)   | ✔     | ✔       |           |                |                 | ✔        |               |        |              |            |
| `customers.view`                                                                        | ✔     | ✔       | ✔         | ✔              |                 | ✔        |               |        | ✔            | ✔          |
| `customers.export`                                                                      | ✔     | ✔       |           |                |                 | ✔        |               |        |              |            |
| `demand.view`                                                                           | ✔     | ✔       | ✔         | ✔              | ✔               |          | ✔             |        | ✔            | ✔          |
| `demand.edit` (call-back status)                                                        | ✔     | ✔       | ✔         | ✔              |                 |          |               |        |              | ✔          |
| `reviews.moderate` (approve reviews, answer questions; issue 903, lead proposal 12 Dec) | ✔     | ✔       |           | ✔              |                 |          | ✔             |        |              | ✔          |
| `theme.view`                                                                            | ✔     | ✔       |           |                |                 |          | ✔             |        | ✔            | ✔          |
| `theme.edit` / `theme.publish`                                                          | ✔     |         |           |                |                 |          |               |        |              | ✔          |
| `content.view` (Payload)                                                                | ✔     | ✔       |           |                |                 |          | ✔             | ✔      | ✔            | ✔          |
| `content.edit` (drafts)                                                                 | ✔     | ✔       |           |                |                 |          | ✔             | ✔      |              | ✔          |
| `content.publish`                                                                       | ✔     | ✔       |           |                |                 |          | ✔             |        |              | ✔          |
| `media.view`                                                                            | ✔     | ✔       | ✔         | ✔              | ✔               | ✔        | ✔             | ✔      | ✔            | ✔          |
| `media.edit` (upload, edit, delete media library files; issue 808)                      | ✔     | ✔       |           |                |                 |          | ✔             | ✔      |              |            |
| `settings.view`                                                                         | ✔     | ✔       |           |                |                 | ✔        |               |        |              | ✔          |
| `settings.edit` (business, stock, demand, checkout, tax)                                | ✔     |         |           |                |                 |          |               |        |              | ✔          |
| `builder.edit` (Package Builder rules, B15; issue 566: the holders of settings.edit)    | ✔     |         |           |                |                 |          |               |        |              | ✔          |
| `integrations.keys.view_status`                                                         | ✔     | ✔       |           |                |                 | ✔        |               |        |              | ✔          |
| `integrations.keys.edit`                                                                | ✔     |         |           |                |                 |          |               |        |              | ✔          |
| `staff.manage` (users, roles)                                                           | ✔     |         |           |                |                 |          |               |        |              |            |
| `staff.invite_limited` (Sales, Warehouse only)                                          |       | ✔       |           |                |                 |          |               |        |              |            |
| `audit.view`                                                                            | ✔     | ✔       |           |                |                 | ✔        |               |        |              | ✔          |
| `audit.export`                                                                          | ✔     |         |           |                |                 | ✔        |               |        |              |            |

\* **Developer / our support**: disabled by default; the Owner switches the account on for a support session and off afterwards (audited). It never gets `cost.edit`, `refunds.create`, `customers.export`, `staff.manage` or `audit.export`.

Owner answers (3 Dec 2026): Accounts sees cost price and margin; **no refund feature at launch** (`refunds.create` Owner only, no Manager limit yet); Order manager has no refunds; Writer edits product text and Payload content; Content & SEO publishes directly.

### 2.10 `audit` (#294) · LAUNCH

| Field                  | Type                                   | Notes                                                                            |
| ---------------------- | -------------------------------------- | -------------------------------------------------------------------------------- |
| actor_user_id          | text, null                             | null = system                                                                    |
| actor_role             | text                                   | role at the time                                                                 |
| breakglass             | bool                                   |                                                                                  |
| action                 | text                                   | `price.update`, `stock.adjust`, `refund.create`, `role.change`, `login.failed` … |
| entity_type, entity_id | text                                   |                                                                                  |
| before, after          | json                                   | secrets masked                                                                   |
| ip, user_agent         | text                                   |                                                                                  |
| source                 | enum `medusa` \| `payload` \| `system` |                                                                                  |
| created_at             | timestamptz                            | indexed                                                                          |

Append-only: no update or delete route, and a database trigger (set by migration) rejects every `UPDATE` and `DELETE` on this table, whoever runs it. (The app owns the table, so revoking its own grants would not hold.)

### 2.11 `theme`: Theme & Layout (#353–#357) · LAUNCH

| Model           | Field      | Type                                      | Notes                                                                                                                                                   |
| --------------- | ---------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme_version` | config     | json                                      | validated by the theme schema in `packages/config`: palette mode, appearance, fonts, home_layout, hero, header, login, card_style, radius, logos, flags |
|                 | status     | enum `draft` \| `published` \| `archived` | at most one draft and one published                                                                                                                     |
|                 | note       | text                                      |                                                                                                                                                         |
|                 | created_by | text                                      |                                                                                                                                                         |

Feature flags (#355) are part of `config.flags`, so they change only through a theme publish (audited).

### 2.12 `integrations`: connector and payment provider config (#432, #438, #494) · LAUNCH: `integration_connector` only

| Model                   | Field                          | Type                                                                                | Notes                                                                                                                                                                                                                                                                                                           |
| ----------------------- | ------------------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `integration_connector` | slug                           | text, unique                                                                        | `bkash`, `nagad`, `sslcommerz`, `cod`, `pathao`, `steadfast`, `brevo`, `whatsapp`, `google_login` …                                                                                                                                                                                                             |
|                         | category                       | enum `payment` \| `courier` \| `messaging` \| `login` \| `analytics`                |                                                                                                                                                                                                                                                                                                                 |
|                         | environment                    | enum `sandbox` \| `live`                                                            |                                                                                                                                                                                                                                                                                                                 |
|                         | enabled                        | bool                                                                                |                                                                                                                                                                                                                                                                                                                 |
|                         | status                         | enum `connected` \| `sandbox` \| `not_connected` \| `error`                         |                                                                                                                                                                                                                                                                                                                 |
|                         | credentials                    | jsonb `{field: envelope}` (AES-256-GCM per field, additional data `<slug>.<field>`) | key `SETTINGS_ENCRYPTION_KEY` from the server env file (boot secret); never returned in full. The same helper (`apps/backend/src/lib/secrets/encryption.ts`, key versioned for rotation) encrypts any secret value in `shop_settings` (e.g. social-login secrets); non-secret business settings stay plain JSON |
|                         | settings                       | json                                                                                | public, non-secret settings                                                                                                                                                                                                                                                                                     |
|                         | last_test_at, last_test_result |                                                                                     |                                                                                                                                                                                                                                                                                                                 |
| `payment_method_config` | connector_id                   | fk                                                                                  | one per payment connector                                                                                                                                                                                                                                                                                       |
|                         | display_name                   | json `{en,bn}`                                                                      |                                                                                                                                                                                                                                                                                                                 |
|                         | logo_url                       | text                                                                                |                                                                                                                                                                                                                                                                                                                 |
|                         | group                          | enum `wallets` \| `card_emi` \| `pay_later`                                         |                                                                                                                                                                                                                                                                                                                 |
|                         | rank                           | int                                                                                 |                                                                                                                                                                                                                                                                                                                 |
|                         | fee_pct, fee_fixed             | numeric, int                                                                        | passed to the customer as a separate line                                                                                                                                                                                                                                                                       |
|                         | min_amount, max_amount         | int, null                                                                           |                                                                                                                                                                                                                                                                                                                 |
|                         | rules                          | json                                                                                | display rules: districts, amount range, customer group, category exclusions, time window (AND-ed)                                                                                                                                                                                                               |
|                         | options                        | json                                                                                | auto-refund on cancel, COD partial advance threshold/amount …                                                                                                                                                                                                                                                   |
| `integration_log`       | connector_id                   | fk                                                                                  |                                                                                                                                                                                                                                                                                                                 |
|                         | direction                      | enum `in` \| `out`                                                                  |                                                                                                                                                                                                                                                                                                                 |
|                         | type                           | enum `request` \| `webhook` \| `test` \| `poll`                                     |                                                                                                                                                                                                                                                                                                                 |
|                         | status_code, summary           |                                                                                     |                                                                                                                                                                                                                                                                                                                 |
|                         | payload                        | json                                                                                | redacted; 90-day retention                                                                                                                                                                                                                                                                                      |
| `webhook_event`         | provider                       | text                                                                                | idempotency (#438)                                                                                                                                                                                                                                                                                              |
|                         | external_id                    | text                                                                                | unique `(provider, external_id)`                                                                                                                                                                                                                                                                                |
|                         | payload_hash                   | text                                                                                |                                                                                                                                                                                                                                                                                                                 |
|                         | status                         | enum `received` \| `processed` \| `failed` \| `dead`                                |                                                                                                                                                                                                                                                                                                                 |
|                         | attempts                       | int                                                                                 |                                                                                                                                                                                                                                                                                                                 |

### 2.13 `shipping`: courier shipments (#465, #486, #489, #499) · POST-LAUNCH

| Model                 | Field                                   | Type              | Notes                                                                                                                      |
| --------------------- | --------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `shipment`            | order_id                                | text              | linked to `order` (one order, many parcels)                                                                                |
|                       | fulfillment_id                          | text              | linked to Medusa `fulfillment`                                                                                             |
|                       | parcel_no                               | int               | "Parcel 1 of 2"                                                                                                            |
|                       | courier                                 | text              | connector slug                                                                                                             |
|                       | consignment_id                          | text              | indexed                                                                                                                    |
|                       | service, weight_g                       |                   |                                                                                                                            |
|                       | cod_amount                              | int               |                                                                                                                            |
|                       | store_status                            | enum              | Packed, Handed to courier, In transit, At hub, Out for delivery, Delivered, Failed attempt, Returning, Returned, Cancelled |
|                       | raw_status                              | text              |                                                                                                                            |
|                       | rider                                   | json, null        | name, phone, vehicle                                                                                                       |
|                       | last_location                           | json, null        | lat, lng, at                                                                                                               |
|                       | eta_from, eta_to                        | timestamptz, null |                                                                                                                            |
|                       | delivery_code                           | text, null        |                                                                                                                            |
|                       | proof                                   | json, null        | photo/signature URL, receiver                                                                                              |
|                       | attempts                                | int               |                                                                                                                            |
| `shipment_event`      | shipment_id                             | fk                |                                                                                                                            |
|                       | at, location, text, raw                 |                   | courier event log for `/track/{order}`                                                                                     |
| `courier_status_map`  | courier                                 | text              |                                                                                                                            |
|                       | raw_status                              | text              |                                                                                                                            |
|                       | store_status                            | enum              | defaults seeded per provider                                                                                               |
| `courier_rule`        | rank                                    | int               | auto-pick rules (#489)                                                                                                     |
|                       | conditions                              | json              | district, weight, COD amount                                                                                               |
|                       | courier                                 | text              | fallback = next rule                                                                                                       |
| `cod_settlement`      | courier, reference, amount, settled_at  |                   | COD reconciliation (#499)                                                                                                  |
| `cod_settlement_line` | settlement_id, shipment_id, amount, fee |                   |                                                                                                                            |

### 2.14 `identity`: phone-unique customers (#213, #217) · LAUNCH

| Model            | Field       | Type              | Notes                    |
| ---------------- | ----------- | ----------------- | ------------------------ |
| `customer_phone` | customer_id | text              | linked 1–1 to `customer` |
|                  | phone_e164  | text, **unique**  | `+8801XXXXXXXXX`         |
|                  | verified_at | timestamptz, null | set by OTP later (#536)  |

Medusa's `customer.phone` is kept in sync for display, but uniqueness is enforced here because we cannot add a unique index to a core table. The `phonepass` auth provider looks up the customer by this table.

## 3. Payload (CMS) collections

Payload stores its data in the same Postgres server, in its **own database** `payload` (ADR 0003). It is not part of the Medusa model and never joins with it; it refers to Medusa records by id or handle only.

| Collection / global                    | Purpose                                                                                                                                                                                                             | Issues               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `pages`                                | About, contact, policies, help, landing pages                                                                                                                                                                       | #245, #513           |
| `posts`, `authors`, `guide_categories` | Blog and guides                                                                                                                                                                                                     | #513                 |
| `faqs`                                 | FAQ entries                                                                                                                                                                                                         | #513                 |
| `hero_slides` + global `hero_settings` | Home hero A/B/C, schedule, audience, linked variant id                                                                                                                                                              | #328, #329           |
| global `menus`                         | Mega menu and footer menus                                                                                                                                                                                          | #533                 |
| `media`                                | CMS images on R2 under `cms/`                                                                                                                                                                                       | #583                 |
| `users`                                | **Launch:** Payload's own editor accounts (email + password) behind Cloudflare Access, with role keys `content.*` copied from the matrix. **Post-launch:** shadow records from Medusa single sign-on (no passwords) | #577, #292, ADR 0003 |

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
    USER ||--o{ BREAKGLASS_GRANT : ".."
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
