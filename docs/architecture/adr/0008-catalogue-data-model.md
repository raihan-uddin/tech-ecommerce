# ADR 0008: Catalogue data model (categories, brands, attributes, variants, prices, locations)

- **Status:** Proposed (3 Dec 2026). Needs the owner's approval, and the filters (B) and builder (D) owners must confirm the attribute model (#58 acceptance).
- **Issue:** #58. The issue asks for `docs/adr/0001-catalogue-model.md`. All ADRs now live in `docs/architecture/adr/`, and 0001 is the monorepo ADR, so this is **0008**.
- **Related:** #57 import epic, #59 brand + attribute schema, #63 slugs/SKUs, #299–#302, #307–#311, #314, #319, #548 builder attributes, technical-seo-spec §2/§4/§5, `data-model.md`

## Context

The ERP export holds 1,232 TMEBD products. The ERP's `prod_brands` table actually holds **categories**, and the brand sits inside `model_name` (HANDOFF §3). Research gives 23 categories, model numbers, key specs and builder attributes (363 rows, 204 to check). The storefront needs:

- a category tree with clean URLs
- brand pages
- typed filters per category
- `Product`/`Offer` JSON-LD with GTIN/MPN
- two BD price types (cash and card)
- stock states

The Package Builder (P2) needs typed attributes such as channels, PoE budget and HDD bays.

## Decisions

### 1. Categories: Medusa `product_category` tree

- Top level: navigable groups (e.g. **CCTV Camera**, **Recorder (NVR/DVR)**, **Network**, **Storage**, **Power**, **Access & Intercom**, **Display & Media**, **Office**, **Accessories**). The 23 research categories sit underneath as children (e.g. CCTV Camera › IP Camera). The exact grouping is a data task in #61, and the owner signs it off there.
- `handle` = URL segment; the URL is `/{parent}/{child}` (technical-seo-spec §2).
- A product belongs to one **primary** category (used for breadcrumbs and the canonical breadcrumb trail; stored as `metadata.primary_category_id`) and may appear in more.
- ERP category → store category mapping is a file in `data/tmebd/` (#61), not a table.

### 2. Brand: custom `brand` module, linked to product

- Fields: name, handle, logo, description `{en,bn}`, website, active, rank (`data-model.md` §2.1).
- Many products → one brand, through a module link. `/brand/{handle}` pages and `Product.brand` JSON-LD read it.
- The import parses the brand from `model_name` with a curated alias list (`UNV` → Uniview, `HIK` → Hikvision). Unknown brands go to a report, never to a guessed brand.

### 3. Products and variants

- **One product = one variant** by default (#58). Options such as length or colour are added only when a product really has them.
- `product.handle` = slug with the model number (`uniview-ipc3612lb-af28k-dl`), no category in the URL. The importer fixes the slug once; later slug changes create a 301 in `seo.redirect` (#304).
- Identifiers:

| Data              | Where                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| ERP id            | `product.external_id` (used only by the pre-launch refresh, #67)                                                    |
| ERP code          | `variant.sku`                                                                                                       |
| Model number, MPN | `product.metadata.model_number`, `metadata.mpn` (MPN usually = model number)                                        |
| GTIN              | `variant.ean` or `variant.upc` when known                                                                           |
| Warranty          | `metadata.warranty`                                                                                                 |
| Research flags    | `metadata.research_confidence`, `metadata.needs_check` (`needs_check` products stay unpublished until checked, #66) |

- Display-only specs (`key_specs`, grouped spec tables) live in `product.metadata` (`data-model.md` §1). They are never filtered.

### 4. Prices: cash price in Medusa, card price as a display field

- **Cash/online price = the Medusa variant price** in BDT. This is what the cart and checkout charge, what JSON-LD `Offer.price` and the Merchant feed show, and what promotions apply to.
- **Card/EMI ("regular") price = `pricing_extras.variant_price_info.card_amount`**, shown next to the cash price. Medusa's pricing returns one calculated price per context. A second price list chosen by a custom rule would make the storefront price every product twice, and that rule attribute is unverified in the store context (ADR 0002). A plain field is the smallest design that shows both prices.
- **What a card payment costs at checkout:** by default the cart total stays the cash price, and the payment gateway's fee (if the store passes it on) is a **separate fee line** (#494). Whether a card payment must be charged the full card price instead is an owner question. If yes, the payment step adds an adjustment line equal to the difference.
- `call_for_price` hides the price and Add to cart. `price_updated_at` and `price_history` (one row per change of either price) support the 30-day strike-through rule and the PDP price history.
- **Cost price** = `pricing_extras.variant_cost`, readable only with the cost permission (ADR 0002 §4, #285). Whether it is imported at all is an owner question already in #1.
- Arvex dealer prices (later) = Medusa price lists on a `dealer` customer group. No schema change is needed.

### 5. Attributes: one typed store for filters and the builder

- `attribute` module: `attribute` (key, label `{en,bn}`, type enum/number/boolean/text, unit, options, `is_filter`, `is_builder_attr`), `category_attribute` (which attributes are facets for a category, with order and display), and `product_attribute_value` (typed value per product) (`data-model.md` §2.3).
- **The builder reads the same values.** #548 suggests builder attributes "stored as product metadata with a validation schema". We recommend one store instead: metadata cannot be filtered in Medusa or validated by the database, and two stores for `channels` or `poe_budget_w` would drift. #548 then becomes "add builder attributes to the attribute module and import the CSV". That is a change to #548's details, for the lead and owner, not made here.
- Starting attribute set (from `builder_attributes.csv` and #58):

| Key                | Type                             | Unit |
| ------------------ | -------------------------------- | ---- |
| `signal`           | enum `hd_analog`, `ip`, `hybrid` | —    |
| `resolution_mp`    | number                           | MP   |
| `channels`         | number                           | —    |
| `poe_ports`        | number                           | —    |
| `poe_budget_w`     | number                           | W    |
| `hdd_bays`         | number                           | —    |
| `max_hdd_tb`       | number                           | TB   |
| `bitrate_mbps_est` | number                           | Mbps |
| `ip_rating`        | enum                             | —    |
| `audio`            | boolean                          | —    |
| `lens`             | text                             | —    |
| `power`            | enum `12v`, `poe`, `ac`          | —    |
| `indoor_outdoor`   | enum                             | —    |
| `night_colour`     | boolean                          | —    |
| `storage_tb`       | number                           | TB   |

Further keys are added per category by the data engineer in #310 / #59.

- Virtual facets (Brand, Price, Availability, Rating) are not rows; they come from the search document (ADR 0007).
- Indexable filter landing pages are `attribute.filter_page` rows (#311). Only `indexed` rows reach the sitemap.

### 6. Bangla content

- Product and category **titles, descriptions and names** in Bangla use Medusa's **Translation module** (GA in 2.22.7, installed by default, ADR 0002), so the Store API returns the right locale.
- Our own modules keep `{en, bn}` JSON fields. This is simpler than registering every custom model with the Translation module, and the values are short labels.
- An empty Bangla value means "not translated". Product pages on `/bn` then show the English description with a notice and are `noindex` until translated. This applies the duplicate-content rule (technical-seo-spec §7). The localization-specialist confirms the rule.

**Amendment, 24 Dec 2026 (issue 303).** The first bullet is not what was built. Bangla category names have been the category metadata key `name_bn` since the category pages were built, and Bangla product titles and descriptions are the product metadata keys `title_bn` and `description_bn`; the Translation module holds none of them. Reasons: staff text is saved through our own audited, permission-checked content routes with one shared validator (limits, plain text, composed Unicode), which the Translation module's own admin routes would bypass; the Store API already returns `metadata` to the storefront, which picks the language itself, so the cached page stays the same for every visitor (ADR 0006); and one pattern for categories and products is simpler than two. Cost: the Bangla title is not in the search index yet and listing cards, search and the cart keep the English name (follow-ups). The keys, limits, writers and readers are in `data-model.md` §1 ("Product text keys"). The other two bullets stand.

### 7. Stock and locations

- Stock locations: **Showroom** (sellable online) and **Warehouse** (sellable online). Both are linked to the `web` sales channel (#276). Stock for the web = sum over the channel's locations.
- `stock_state` is computed, never stored (`data-model.md` §2.5). The thresholds are settings. "Expected" needs an open `expected_restock` until P4 purchasing (#319), which the owner question in #1 covers.
- Opening stock comes from the go-live count (#78), **not** the ERP (849 of 1,232 show zero or negative).

## Options considered

| Point      | Alternative                                   | Why not                                                                                  |
| ---------- | --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Brand      | Medusa `product_collection` or a tag as brand | No logo, description or handle-based page; collections are meant for merchandising sets. |
| Attributes | Product `metadata` JSON                       | Not filterable or validated; drifts between filters and builder.                         |
| Attributes | Medusa product options                        | Options define variants (purchasable combinations), not specs.                           |
| Card price | Price list with a custom rule                 | Unverified context support; doubles pricing calls; one calculated price per request.     |
| Card price | Formula (cash × %)                            | Card prices in BD shops differ per product; the ERP/admin sets them.                     |
| Variants   | Group similar models as variants              | SEO needs one URL per model (technical-seo-spec §2).                                     |

## Consequences

- Filters, search facets and builder rules all read one typed attribute table.
- The import (#64) writes products, variants, prices and inventory through Medusa workflows, then brand links, attribute values and `pricing_extras` through our modules, all in one idempotent workflow per product.
- Card price is display-only unless the owner says card payments pay the card price.
- Adding a category-specific attribute needs no migration (it is a row).

## Left out on purpose

- Product bundles as Medusa entities: packages are a cart group (P2).
- Multi-variant products until needed.
- Serial/IMEI, suppliers and purchase orders (P4).
- Per-location public stock display (Arvex dealer mode, later).

## Sources

- Medusa product, pricing, inventory, Translation module and module links: see the ADR 0002 sources table (docs for v2.23.1, checked 3 Dec 2026).
- Data: `data/tmebd/builder_attributes.csv` header (3 Dec 2026); HANDOFF §3 Data; `docs/arvex-analysis.md` §4.
