from gen_C_lib import sub, epic

S0, S1, S2, S3, S4, S5, S6, S7, S8 = (
    "S0 · Foundation", "S1 · Catalogue import & Home", "S2 · Category, filters & search",
    "S3 · Product page & stock states", "S4 · Cart, checkout & accounts",
    "S5 · Payments, couriers & orders", "S6 · Theme & Layout", "S7 · CMS, content & Bangla",
    "S8 · Hardening & launch")
ARVEX = "Arvex rollout"
AD, BE, SF, CMS = "area:admin", "area:backend", "area:storefront", "area:cms"
P0, P1, P2 = "priority:p0", "priority:p1", "priority:p2"
FEAT, CHORE, RES, CI = "type:feature", "type:chore", "type:research", "type:client-input"
SPEC = "docs/admin-panel-spec.md"
WF = "docs/WORKFLOW.md §2 (admin at launch = Medusa admin + extensions in apps/backend/src/admin)"
HO = "docs/HANDOFF.md §2"
EXT = ("Medusa admin extensions live in `apps/backend/src/admin` (UI routes via `defineRouteConfig`, widgets via "
       "`defineWidgetConfig` at injection zones), use `@medusajs/ui`, and call our own `/admin/*` API routes. "
       "Build every feature API-first so the P4 B · Modern screens reuse the same endpoints.")

E = []

# ---------------------------------------------------------------- C-01
E.append(epic(
    "C-01", "Admin: Medusa admin setup and store configuration", S0, ["type:epic", AD, P0], [],
    summary="Stand up Medusa v2's built-in admin as the launch back office for one client installation, "
            "configured for Bangladesh (BDT, one region, sales channels, stock locations) and lightly branded.",
    figma=["SEC_A", "SEC_B"],
    spec=[WF, HO + " items 1, 9", SPEC + " §1, §5.1 (superseded: no store switcher)"],
    details=EXT + "\n\nWhat Medusa v2 admin already does (configure and verify only): store details, currencies, "
            "regions, tax regions, sales channels, publishable API keys, stock locations, users/invites, product "
            "CSV import/export. What it lacks is handled by later C epics (roles, audit log, theme, demand, hero, "
            "installation bands, legal settings).\n\n"
            "Done = staff can log in to `admin.<client domain>` on staging, the store is configured for BDT and "
            "Bangladesh, and the extension folder builds with one placeholder widget.",
    ac=["Admin reachable on staging behind HTTPS with the client's admin domain",
        "Store, region, currency, tax, sales channels and locations configured by a repeatable seed script",
        "Extension build pipeline proven (one widget renders)",
        "Seed is idempotent and works for both `tmebd` and `arvex` client ids"],
    deps=["Area A: monorepo, `apps/backend` Medusa scaffold, Postgres/Redis services, staging VPS"],
    oos=["Custom B · Modern admin (P4, C-20 onwards)", "Multi-store switcher (superseded decision)"],
    subs=[
        sub("Admin setup: store, BDT region, tax and sales channels seed", S0, [CHORE, BE, P0],
            summary="Seed script that configures the Medusa store for one client from `clients/<id>/client.json`.",
            spec=[HO, WF],
            details="- Store name, default currency **BDT** (৳, 0 decimals display decision to confirm), default locale.\n"
                    "- One region `Bangladesh` (country BD), tax region BD; VAT handling 'as applicable' (prices are VAT-inclusive; confirm with client).\n"
                    "- Sales channels: `Web` (storefront). Leave room for `App`, `Showroom POS`, `B2B` (used later by promotions channel conditions).\n"
                    "- Publishable API key linked to `Web`, written to storefront env.\n"
                    "- Script: `apps/backend/src/scripts/seed-store.ts`, reads `clients/<id>/client.json`; idempotent (upsert by handle).\n"
                    "- Medusa built-ins used as is: Store, Region, Tax, Sales Channel, API Key modules.",
            ac=["`npx medusa exec ./src/scripts/seed-store.ts` sets up a blank DB for tmebd and for arvex",
                "Re-running changes nothing (idempotent)",
                "Storefront can list products using the seeded publishable key",
                "Integration test covers the seed on an empty DB"],
            deps=["C-01 epic", "Area A: Medusa scaffold and `clients/<id>/client.json` format"]),
        sub("Admin setup: stock locations for showroom and warehouse", S0, [CHORE, BE, P0],
            summary="Create the client's stock locations (Medusa Stock Location module) and link them to the Web sales channel.",
            figma=["A10"],
            spec=[SPEC + " §1 Inventory & showrooms", HO],
            details="- TMEBD: showroom at 583 Anamika Concorde (Shop 243–245) plus warehouse if they have one (client input). The Figma sample (14 showrooms) is demo data.\n"
                    "- Arvex: Shop 202 location.\n"
                    "- Each location: name, address, phone, opening hours (metadata), `is_pickup_point` flag (store pickup option for checkout, area B/D).\n"
                    "- Linked to the `Web` sales channel so storefront stock = sum of linked locations.\n"
                    "- Locations come from `clients/<id>/client.json` so Arvex is config only.",
            ac=["Locations exist after seed and appear in Medusa admin → Settings → Locations",
                "Inventory levels can be set per location in the built-in product variant inventory UI",
                "Location list for each client is driven by client.json, no client-specific code"],
            deps=["Previous sub", "Client input: real location list and hours (area A client inputs)"]),
        sub("Admin setup: admin domain, branding and staff invites", S0, [CHORE, AD, P0],
            summary="Serve the Medusa admin on its own subdomain with the client logo and invite the first staff accounts.",
            spec=[WF],
            details="- `admin.tmebd.com` (and later `admin.arvextech.com`) via Cloudflare; `ADMIN_CORS`, `AUTH_CORS`, cookie settings.\n"
                    "- Medusa admin branding is limited: set the store name; if logo replacement is not supported, add a small widget on the login/home zone showing the client logo (verify what Medusa v2 allows).\n"
                    "- Invite flow uses Medusa's built-in user invites; owner account created by seed with a one-time password.\n"
                    "- Document the admin URL and first-login steps in `docs/` runbook.",
            ac=["Admin loads on the admin subdomain over HTTPS on staging",
                "Owner can invite a staff member who accepts and logs in",
                "Runbook section lists admin URL, first login and password reset"],
            deps=["Area A: Cloudflare + staging VPS"]),
        sub("Admin setup: extension scaffold and shared admin UI kit", S0, [CHORE, AD, P0],
            summary="Set up `apps/backend/src/admin` with a shared helper layer every later extension uses.",
            spec=[WF],
            details="- Folder layout: `src/admin/routes/<feature>/page.tsx`, `src/admin/widgets/*.tsx`, `src/admin/lib/` (fetch client with auth, React Query, permission hook stub, form helpers, money in ৳ with BD digit grouping 1,18,500).\n"
                    "- Style close to our tokens where `@medusajs/ui` allows (no copied hex values; import from `packages/tokens` where possible).\n"
                    "- One example route `Settings → Store extras` and one widget, both with a Vitest/RTL test.\n"
                    "- Lint + typecheck run in CI for the admin folder.",
            ac=["Example UI route appears in the admin sidebar and loads data from a custom `/admin/*` route",
                "Money helper formats 118500 as ৳1,18,500 with a unit test",
                "CI runs typecheck, lint and tests for `src/admin`"],
            deps=["Area A: CI pipeline, packages/tokens"]),
        sub("Admin setup: staff language toggle (English / বাংলা) research", S0, [RES, AD, P2],
            summary="Check whether Medusa v2 admin supports a Bangla UI and what it costs to add.",
            spec=[SPEC + " §5.9 (Bangla everywhere, including the admin)"],
            details="- Medusa admin ships i18n with a list of languages; check if Bengali exists or can be contributed/added as a translation file.\n"
                    "- Our own extensions should use an i18n helper from day one so labels can be translated.\n"
                    "- Output: a short note in the issue with options and effort; decision for launch vs P4.",
            ac=["Findings posted with a recommendation and estimate",
                "Extension i18n helper decision recorded in docs/HANDOFF.md if adopted"]),
    ]))

# ---------------------------------------------------------------- C-02
from gen_C_access import ACCESS
E.append(ACCESS)

# ---------------------------------------------------------------- C-03
E.append(epic(
    "C-03", "Admin Catalogue: products, brands, cost price and content fields", S1, ["type:epic", AD, BE, P0], ["C-01", "C-02"],
    summary="Staff manage the imported catalogue in Medusa admin, with our extra product data (brand, cost price and margin, "
            "cash vs card/EMI price, stock state overrides, unique content, Bangla fields, specs, related items) added as modules and widgets.",
    figma=["A04", "A05", "B06"],
    spec=[SPEC + " §1 Catalogue", SPEC + " §5.3, §5.4", HO + " item 6", "docs/package-builder-spec.md §3, §6"],
    details="Medusa v2 already does: products, variants, options, images, categories, collections, tags, types, sales channels, "
            "prices (price sets), product CSV import/export, publish/draft status. We **configure and verify** those.\n\n"
            "Medusa lacks (we add): Brand entity (the ERP keeps the brand inside `model_name`), cost price/margin (hidden by role), "
            "two price types (Cash/Online price vs Card/EMI 'Regular' price), unique-content fields (Our take, pros/cons, best for, in the box, warranty), "
            "Bangla product fields, product specifications (structured, used by filters), related/accessory links, discontinued + successor link, "
            "content status (Unique vs Distributor copy).\n\n"
            "Done = every field the storefront PDP/category needs is editable in admin, permissions hide cost, and changes are audited.",
    ac=["Staff can edit every product field used by the storefront PDP without database access",
        "Cost price and margin are visible only with `cost.view`",
        "All custom fields round-trip through the admin API with tests"],
    deps=["C-01", "C-02", "Area A: one-time ERP import (products, prices, cost)"],
    oos=["SEO center and redirects UI (area D)", "AI Copilot drafting (P4, C-29)", "B · Modern product editor (P4, C-23)"],
    subs=[
        sub("Catalogue: verify Medusa product admin for the imported catalogue", S1, [CHORE, AD, P0],
            summary="Walk through native product list, editor, variants, images, categories and CSV import with the imported TMEBD data and record gaps.",
            figma=["A04", "A05"], spec=[SPEC + " §1 Catalogue"],
            details="- Check: search by SKU/name, status Draft/Published, variant SKUs (e.g. `TN-LAP-10293` style ERP codes), image upload to R2 (file provider), image alt text support, sales channel assignment, product CSV export/import round trip.\n"
                    "- A04 list tabs (All, Active, Draft, Low stock, Out of stock, Missing SEO) are not native: note which can be native filters vs a custom list route (sub below).\n"
                    "- Output: checklist in the issue; follow-ups filed for real gaps.",
            ac=["Checklist completed with screenshots on staging data",
                "R2 file provider confirmed for product images",
                "Gaps filed as issues"],
            deps=["Area A: ERP import and R2 bucket"]),
        sub("Catalogue: brand module, product link and Brands admin page", S1, [FEAT, BE, AD, P0],
            summary="Custom `brand` module linked to products, with an admin UI route to manage brands (A01 sidebar 'Brands').",
            figma=["A04"], spec=[HO + " §3 Data (brand inside model_name)", "docs/technical-seo-spec.md (brand pages)"],
            details="- Model: name, handle (URL slug), logo (R2), description EN/BN, website, is_active, sort.\n"
                    "- Module link `product ↔ brand` (many products to one brand).\n"
                    "- Admin: `Catalogue → Brands` list + editor; widget on product details to pick the brand.\n"
                    "- Admin API: `GET/POST/DELETE /admin/brands`, store API `GET /store/brands`, `GET /store/brands/:handle`.\n"
                    "- Import (area A) fills brand from `model_name` parsing.",
            ac=["Brand CRUD works in admin with logo upload",
                "Product widget sets/changes brand; store API returns brand on product",
                "Handle uniqueness enforced; tests for routes"],
            deps=["Previous sub"],
            oos=["Brand landing pages on the storefront (area B)"]),
        sub("Catalogue: cost price and margin module (role-protected)", S1, [FEAT, BE, AD, P0],
            summary="Store cost/landed cost per variant in a custom module and show margin in a widget only to roles with `cost.view`.",
            figma=["B06", "A05"], spec=[SPEC + " §5.2, §5.4"],
            details="- Model `variant_cost`: variant_id (link), cost_amount (BDT), source (`erp_import`, `manual`, later `po_landed`), updated_by, updated_at.\n"
                    "- Widget on variant/product details: Cost ৳1,04,200 · margin 12.1% (margin = (cash price − cost) / cash price).\n"
                    "- Admin API `GET/POST /admin/variants/:id/cost` behind `cost.view` / `prices.edit`.\n"
                    "- Never exposed via store API; never in CSV export for roles without `cost.view`.\n"
                    "- Margin guard setting `min_margin_pct` (store setting) shown as warning when a price edit goes below cost + X% (rec §5.4).",
            ac=["Owner sees cost and margin; Sales / Showroom gets 403 and no widget",
                "Price edit below cost + min margin shows a warning before save",
                "Store API responses never include cost (test)",
                "Cost changes are audited"],
            deps=["C-02 RBAC and audit"]),
        sub("Catalogue: cash price and card/EMI price per variant", S1, [FEAT, BE, AD, P0],
            summary="Support the two BD price types (Cash/Online price and Regular card/EMI price) and a 'Call for price' state.",
            figma=["A04", "A05", "B06", "B04"], spec=[SPEC + " §1 Catalogue", HO + " item 6 (EMI is an optional add-on)"],
            details="- Use Medusa price sets: default price = cash price; second price via a price list or price rule named `card_emi` (decide in implementation; document).\n"
                    "- 'Call for price' flag (A04 shows it for a product) hides the price and Add to cart on the storefront.\n"
                    "- 'Price updated' timestamp stored when cash price changes (PDP stamp in B04 inspector).\n"
                    "- Price history entries for the 30-day strike-through rule (§2) recorded on every price change (feeds storefront price history; area B renders).\n"
                    "- Widget on product page to edit both prices side by side.",
            ac=["Both prices editable and returned by the store API",
                "Card/EMI price hidden on storefront when the EMI add-on is off (contract documented for area B/D)",
                "Price change writes a history row and an audit entry"],
            deps=["Cost price sub"]),
        sub("Catalogue: specifications editor and attribute values", S2, [FEAT, AD, P0],
            summary="Widget to edit structured specs (grouped key/value) per product, using the attribute definitions from the filters epic.",
            figma=["A05", "B04"], spec=[SPEC + " §1 Catalogue", "docs/package-builder-spec.md §6"],
            details="- Spec groups as on the PDP: Processor, Display, Memory & Storage, Graphics, Ports, Physical (laptops); CCTV: resolution, lens, IR, IP rating, PoE, channels, HDD bays, etc.\n"
                    "- Values of filterable attributes are typed (enum, number + unit, boolean) and validated against C-04 attribute definitions; free-form specs allowed for display only.\n"
                    "- Bulk edit via CSV (export/import specs) for the 363-row builder attribute sheet.\n"
                    "- Changes trigger Meilisearch reindex (area B owns the index; emit event).",
            ac=["Staff edit specs in grouped form with validation for typed attributes",
                "Spec CSV import updates values and reports row errors",
                "Product update event fires reindex"],
            deps=["C-04 filter attribute definitions"]),
        sub("Catalogue: unique content and Bangla fields widget", S1, [FEAT, AD, BE, P0],
            summary="Fields for store-written content: Our take (author, tested date), pros, cons, best for, what's in the box, warranty, Bangla summary, content status.",
            figma=["A05", "B06", "B04"], spec=[SPEC + " §1 Catalogue (Bangla)", SPEC + " §5.3", "docs/technical-seo-spec.md (duplicate-content rule)"],
            details="- Stored in a `product_content` module linked to product: our_take (rich text), reviewer (staff), tested_at, pros[], cons[], best_for[], in_the_box[], warranty_text, bn_title, bn_summary, bn_description, content_status (`unique` | `distributor_copy` | `missing`).\n"
                    "- Content status shown as a column/filter in the product list (A04: '✓ Unique' vs '⚠ Distributor copy').\n"
                    "- Bangla fields use Hind Siliguri in the editor preview.\n"
                    "- Decision point: Medusa translation module vs our own BN fields (record in issue).",
            ac=["All fields editable and returned by store API (EN and BN)",
                "Product list can filter to 'Distributor copy'",
                "Content editor role can edit these fields but not prices"],
            deps=["C-02"]),
        sub("Catalogue: product SEO fields widget", S2, [FEAT, AD, P0],
            summary="Per-product SEO tab fields from A05: slug, title tag, meta description, index toggle, canonical, Merchant Center toggle, GTIN/MPN.",
            figma=["A05"], spec=["docs/technical-seo-spec.md", SPEC + " §1 SEO & growth"],
            details="- Counters: title 60 chars, meta 155 chars; SERP preview.\n"
                    "- Slug change → automatic 301 redirect via the redirects store owned by area D (call its API).\n"
                    "- Defaults come from title templates (area D SEO center); this widget stores overrides only.\n"
                    "- GTIN/MPN feed fields for Merchant Center (area D feed).",
            ac=["Overrides saved and used by storefront metadata (contract with area B)",
                "Changing the slug creates a 301 redirect entry",
                "Character counters and SERP preview match A05"],
            deps=["Area D: SEO center / redirects API", "Area B: technical SEO per page type"]),
        sub("Catalogue: related products and accessories links", S3, [FEAT, AD, BE, P1],
            summary="Pick related products, 'compare with' and frequently-bought-together accessories per product (A05 Related tab).",
            figma=["A05", "B04"], spec=[SPEC + " §1 Catalogue (related items)"],
            details="- Link table `product_relation` (product_id, related_product_id, type: `related` | `accessory` | `compare` | `successor`, rank).\n"
                    "- Successor link used for Discontinued products (page stays live and links to the newer model).\n"
                    "- Widget with product search picker and drag order.\n"
                    "- Store API on product: `relations` grouped by type.",
            ac=["Staff add/reorder related and accessory products",
                "Discontinued product shows successor link in store API",
                "Tests for relation CRUD"],
            deps=["C-03 verify sub"]),
        sub("Catalogue: product list extras (content, SEO and stock filters)", S2, [FEAT, AD, P1],
            summary="Custom 'Products overview' UI route reproducing A04 tabs and columns that Medusa's list lacks.",
            figma=["A04"], spec=[SPEC + " §1 Catalogue"],
            details="- Tabs: All, Active, Draft, Low stock, Out of stock, Missing SEO (with counts).\n"
                    "- Columns: Product, SKU, Cash price, Stock (all locations, with per-location breakdown), Content status, SEO score (from area D if available), Status.\n"
                    "- Banner tip: distributor copy needs unique content (A04 text).\n"
                    "- Row click opens the native product page.",
            ac=["Counts per tab match DB queries (test)",
                "Filters work together with search",
                "Loads 1,200+ products with pagination under 1 s on staging"],
            deps=["Unique content sub", "C-05 inventory"]),
    ]))

# ---------------------------------------------------------------- C-04
E.append(epic(
    "C-04", "Admin Categories: tree, filter attributes and indexable filter pages", S2, ["type:epic", AD, BE, "area:seo", P0], ["C-03"],
    summary="Staff manage the category tree, category page content, the filter attributes per category, and the whitelist of filter "
            "combinations Google may index.",
    figma=["A06"],
    spec=[SPEC + " §1 Categories & filters", "docs/technical-seo-spec.md (filter indexing, URLs, sitemaps)"],
    details="Medusa v2 already does: nested product categories (parent, rank, handle, active/internal flags) with a tree editor. We verify it.\n\n"
            "We add: category content (H1, title tag, intro text, bottom SEO text + FAQ), filter attribute definitions per category, and the "
            "indexable filter page whitelist (only listed combinations get clean URLs and sitemap entries; everything else is noindex and blocked in robots.txt).\n\n"
            "Done = the storefront category/filter pages (area B) read all of this from APIs, and the sitemap includes exactly the whitelisted filter pages.",
    ac=["Category tree, content, attributes and filter pages are editable in admin",
        "Store APIs expose them with tests",
        "Non-whitelisted filter combinations are flagged noindex in the API contract"],
    deps=["C-03", "Area B: category/filter pages and Meilisearch facets", "Area D: sitemap and SEO center"],
    subs=[
        sub("Categories: verify Medusa category tree with the imported categories", S2, [CHORE, AD, P0],
            summary="Check the native category tree (reorder, nest, handles) with TMEBD's imported categories and record gaps.",
            figma=["A06"], spec=["docs/technical-seo-spec.md (URLs)"],
            details="- Handles match the URL scheme in technical-seo-spec (e.g. `/laptop`, `/cctv/dual-light`).\n- Product counts per category (A06 shows counts) – native or widget.\n- Reorder via drag is native in v2 (verify).",
            ac=["Tree matches the agreed category map", "Gaps filed"],
            deps=["Area A: ERP import (categories come from `prod_brands`)"]),
        sub("Categories: category page content widget (heading, title, intro, bottom text, FAQ)", S2, [FEAT, AD, BE, P0],
            summary="Store and edit the SEO content of each category page.",
            figma=["A06"], spec=["docs/technical-seo-spec.md", SPEC + " §1"],
            details="- Module `category_content` linked to product_category: h1, title_tag (60-char counter), intro_text (2 lines visible), bottom_text (rich), faqs[] (q/a), EN + BN versions, last_edited_by/at.\n"
                    "- Widget on `product_category.details.after`.\n- Store API on category.\n- '✨ AI' button placeholder hidden until Copilot (P4).",
            ac=["Content saved and returned EN/BN", "FAQ items render in storefront FAQ schema (contract with B)", "Audit entries written"],
            deps=["Previous sub"]),
        sub("Categories: filter attribute definitions per category", S2, [FEAT, BE, AD, P0],
            summary="Define which attributes are filters for each category, their type, unit, order and display.",
            figma=["A06"], spec=["docs/technical-seo-spec.md (filters)", "docs/package-builder-spec.md §6 (builder attributes)"],
            details="- Module `attribute`: key, label EN/BN, type (enum | number | range | boolean), unit, allowed values (for enum), is_filter, is_builder_attr.\n"
                    "- `category_attribute`: category_id, attribute_id, rank (drag ⋮⋮ order in A06), is_facet, display (checkbox list | range slider).\n"
                    "- Built-in facets: Brand, Price, Availability, Rating are virtual attributes.\n"
                    "- Admin UI: category widget listing attributes with drag-reorder + add/remove; a `Catalogue → Attributes` route for the global list.\n"
                    "- Emits event so Meilisearch facet config is updated (area B).",
            ac=["Staff reorder and toggle filters for Laptop and CCTV categories",
                "Store API returns ordered facets per category",
                "Builder attributes from builder_attributes.csv map to attribute keys"],
            deps=["Previous subs"]),
        sub("Categories: indexable filter pages whitelist", S2, [FEAT, BE, AD, "area:seo", P0],
            summary="Admin list of filter combinations that get a clean URL, sitemap entry and index status.",
            figma=["A06"], spec=["docs/technical-seo-spec.md (filter indexing)"],
            details="- Model `filter_page`: category_id, filters (json of attribute→value(s), or price band), path (e.g. `/laptop/asus`, `/laptop/gaming/under-100000`), title, h1, intro, search_demand (High/Medium/Low + number), status (`indexed` | `noindex`).\n"
                    "- Validation: path unique; filters must reference category facets; max 2 filters per page (confirm rule in spec).\n"
                    "- Store API: `GET /store/filter-pages?category=` and resolve-by-path for the storefront router.\n"
                    "- Sitemap (area D) includes only `indexed` rows; robots.txt blocks other filter params (area B/D).\n"
                    "- Admin: section in category widget '+ Add filter page' and table (Filter page, URL, Search demand, Status).",
            ac=["Adding '/laptop/asus' makes the API resolve it and the sitemap feed include it",
                "Non-whitelisted combos come back with `noindex: true` in the API contract",
                "Tests for validation and resolve-by-path"],
            deps=["Previous sub", "Area D: sitemap generation"]),
    ]))

# ---------------------------------------------------------------- C-05
E.append(epic(
    "C-05", "Admin Inventory: stock per location, thresholds, transfers and expected restock", S3, ["type:epic", AD, BE, P0], ["C-01", "C-03"],
    summary="Staff keep stock accurate per location in the admin (there is no ERP stock sync), and the stock state rules "
            "(in stock, low, expected, out of stock, discontinued) are driven by admin data.",
    figma=["A10", "S01", "S02"],
    spec=[SPEC + " §1 Inventory & showrooms", SPEC + " §7 Stock", "docs/package-builder-spec.md §3, §6", HO + " item 1, item 6"],
    details="Medusa v2 already does: inventory items per variant, inventory levels per stock location, reservations on order, manual level edits. We verify.\n\n"
            "We add: stock thresholds setting, a stock-by-location overview with low-stock filter (A10), reorder points, stock transfers between locations, "
            "a bulk stock count entry (the ERP opening stock is unreliable: 849/1,232 show zero or negative), discontinued state, and a light "
            "'expected restock' record so the storefront can show 'Expected ~date' only when a purchase exists.\n\n"
            "Done = stock states on the storefront match admin data in real time, and stock edits are role-scoped and audited.",
    ac=["Storefront stock state for any product matches the admin rules",
        "A stock count can be entered for all products in one CSV upload",
        "Transfers move stock between locations atomically and are audited"],
    deps=["C-01", "C-03", "C-02", "Area B: stock state UI"],
    oos=["Serial/IMEI tracking and barcode scanning (P4, C-24)", "Full purchasing with suppliers and landed cost (P4, C-25)"],
    subs=[
        sub("Inventory: verify Medusa inventory and reservations", S3, [CHORE, BE, P0],
            summary="Confirm native inventory levels, reservations and 'manage inventory' behaviour fit 'sell only what is in stock'.",
            spec=[SPEC + " §7 Stock"],
            details="- `manage_inventory = true`, `allow_backorder = false` for all variants (TMEBD does not sell on order).\n- Reservation created at order placement; released on cancel.\n- Stock re-checked when the cart opens and at checkout (package-builder-spec §2.8) – coordinate with area B.",
            ac=["Ordering more than available stock fails with a clear error (test)", "Cancel releases the reservation (test)"]),
        sub("Inventory: stock state thresholds and discontinued flag", S3, [FEAT, BE, AD, P0],
            summary="Store settings for stock states and a computed `stock_state` on the store API.",
            figma=["S01", "S02"], spec=["docs/package-builder-spec.md §3", SPEC + " §7 Stock"],
            details="- Settings: `in_stock_min` (default 4), low stock = 1..3; listing behaviour toggles live in the Demand settings (C-06).\n"
                    "- Product flag `discontinued` + successor (from C-03 relations).\n"
                    "- Computed: `in_stock` | `low_stock` (with N) | `expected` (0 + open expected restock, with date) | `out_of_stock` | `discontinued`.\n"
                    "- Store API adds `stock_state` and `available_qty` (sum over locations linked to the Web channel).",
            ac=["Unit tests for each state boundary (0, 1, 3, 4) and expected/discontinued",
                "Thresholds editable in admin settings and audited"],
            deps=["Previous sub"]),
        sub("Inventory: stock by location overview with low-stock filter", S3, [FEAT, AD, P0],
            summary="Admin UI route `Inventory → Stock by location` like A10: location cards and a product × location matrix.",
            figma=["A10"], spec=[SPEC + " §1 Inventory & showrooms"],
            details="- Location cards: name, SKU count with stock, open/closed.\n- Matrix: Product, one column per location, Reorder at, status (OK / Reorder / Out).\n- Filter 'Low stock only', search, pagination.\n- Inline edit of a level (respects `stock.edit_own_location`).",
            ac=["Matrix matches inventory levels", "Low stock filter uses reorder points", "Inline edit audited and role-scoped"],
            deps=["Next sub (reorder points)", "C-02"]),
        sub("Inventory: reorder points per variant", S3, [FEAT, BE, AD, P1],
            summary="Reorder-at quantity per variant (optionally per location), used by low-stock views and later forecasts.",
            figma=["A10"], spec=[SPEC + " §1 Inventory"],
            details="- Model `reorder_point`: variant_id, location_id (nullable = all), quantity.\n- Edited in matrix and product widget.\n- Daily job lists variants under reorder point (admin notification badge).",
            ac=["Reorder points saved and shown", "Daily job output covered by a test"]),
        sub("Inventory: stock transfer between locations", S3, [FEAT, BE, AD, P1],
            summary="Workflow that moves N units from one location to another in one step.",
            figma=["A10"], spec=[SPEC + " §1 Inventory (transfers)"],
            details="- Medusa workflow `transfer-stock`: validate available qty at source, decrement source, increment destination, compensation on failure.\n- Admin dialog 'Stock transfer' (A10 button): product, from, to, qty, note.\n- Audit entry with both levels.",
            ac=["Transfer is atomic (failure rolls back, test)", "Cannot transfer more than available", "Audited"]),
        sub("Inventory: bulk stock count entry (CSV)", S3, [FEAT, AD, BE, P0],
            summary="Upload a stock count CSV (SKU, location, quantity) to set levels for many products before go-live and after audits.",
            spec=["docs/package-builder-spec.md §6 (opening stock unreliable)", HO + " §5"],
            details="- Admin route `Inventory → Stock count`: download template, upload, preview diff (current → new), confirm.\n- Row errors (unknown SKU, negative qty) reported, valid rows applied.\n- One audit entry per changed level, tagged with the count batch id.",
            ac=["Preview shows the diff before applying", "Invalid rows rejected with reasons", "Applying 1,200 rows completes under 30 s on staging"],
            deps=["Area A: stock count by client staff (client input)"]),
        sub("Inventory: expected restock records for the Expected state", S3, [FEAT, BE, AD, P0],
            summary="Lightweight record (product, qty, expected date, supplier text) so 'Expected ~date' shows only when a purchase exists.",
            figma=["S01", "B16"], spec=[SPEC + " §7 Stock ('expected' only when a purchase order exists)", "docs/package-builder-spec.md §3"],
            details="- Model `expected_restock`: variant_id, quantity, expected_date, supplier_name, reference, status (`open` | `received` | `cancelled`).\n"
                    "- Created from admin (product widget) and from Demand 'Add to PO' (C-06).\n- Closing as received prompts for the stock increment.\n"
                    "- Replaced by real purchase orders in P4 (C-25) with a migration.",
            ac=["Product with 0 stock and an open record shows `expected` with the date in the store API",
                "Receiving updates stock and closes the record"],
            deps=["Stock state sub"]),
    ]))

# ---------------------------------------------------------------- C-06
E.append(epic(
    "C-06", "Admin Demand: notify-me list, product requests and out-of-stock settings", S3, ["type:epic", AD, BE, P0], ["C-05"],
    summary="Admin screen B16 lists out-of-stock products people asked for (Notify me + Request this product), with the out-of-stock "
            "settings the storefront obeys and the 'when stock arrives' workflow.",
    figma=["B16", "S02", "S03"],
    spec=[SPEC + " §7 Stock (Admin B16 Demand)", "docs/package-builder-spec.md §3 (alerts, when stock arrives), §5 (Request form + Demand board phase)"],
    details="Medusa has nothing for this; it is a custom module + admin UI route + subscriber.\n\n"
            "Storefront capture (Notify me button, Request this product modal S-03) is area B; this epic owns the data model if B has not created it "
            "(coordinate: one `demand` module only), the admin board, the settings and the restock workflow.\n\n"
            "Note: docs/package-builder-spec.md §5 puts 'Request form + Demand board' in a later phase while the backlog brief puts Demand at launch; see open questions.",
    ac=["Demand board lists waiting people and requested quantities per product",
        "Storefront reads all out-of-stock settings from the API",
        "When stock arrives, waiting customers are notified in request order"],
    deps=["C-05", "Area B: notify me + request modal", "Area D: email and WhatsApp sending"],
    subs=[
        sub("Demand: module for stock alerts and product requests", S3, [FEAT, BE, P0],
            summary="Single `demand` module storing notify-me subscriptions and quantity requests (shared with area B's storefront forms).",
            figma=["S02", "S03", "F31"], spec=["docs/package-builder-spec.md §3"],
            details="- `stock_alert`: variant_id, customer_id (nullable), email, phone, channel prefs (email, WhatsApp, SMS later), created_at, notified_at, status.\n"
                    "- `product_request`: variant_id or free-text product, quantity, name, phone, email, note, created_at, status (`open` | `called` | `fulfilled` | `closed`).\n"
                    "- Store API: `POST /store/stock-alerts`, `POST /store/product-requests` (rate-limited, captcha per area B), customer's alerts list for F-31.\n"
                    "- Dedupe: one active alert per contact per variant.",
            ac=["Store routes create alerts/requests with validation and rate limit", "Dedupe test", "Customer can list and cancel own alerts"],
            deps=["Area B: confirm they consume this module instead of building another"]),
        sub("Demand: admin board with KPIs and table", S3, [FEAT, AD, P0],
            summary="Admin UI route `Catalogue → Demand` like B16.",
            figma=["B16"], spec=[SPEC + " §7"],
            details="- KPIs: People waiting, Open requests (quantity), Products out of stock, Notified after restock (30 days).\n"
                    "- Table: Product, Waiting, Requested qty (with request count), Last price, Sold (12 m) (store orders + one-time ERP import history), Action (Add to PO → creates expected restock record C-05).\n"
                    "- Sort by waiting desc by default; select rows → 'Create purchase order (n)'.\n- Export CSV.\n- Request detail drawer with contact info (permission `customers.view`).",
            ac=["KPIs and table match DB", "Add to PO creates an expected restock record", "Contact details hidden without `customers.view`"],
            deps=["Previous sub", "C-05 expected restock", "Area A: 12-month sales history from ERP import"]),
        sub("Demand: out-of-stock settings", S3, [FEAT, AD, BE, P0],
            summary="Settings panel from B16 that the storefront reads.",
            figma=["B16"], spec=["docs/package-builder-spec.md §3", SPEC + " §7"],
            details="Toggles (defaults per spec):\n- Show 'Notify me' on out-of-stock products (on)\n- Show 'Request this product' form (on)\n- Show 'Expected around [date]' when a purchase order exists (on)\n- Allow pre-order with advance when a purchase order exists (**off** by default)\n- Show how many people are waiting (public) (off)\n- Move out-of-stock items to the end of listings (on)\n- Hide out-of-stock items from listings (off; spec says never hidden by default)\n\nStore API `GET /store/settings/stock`; cached and revalidated on change.",
            ac=["Each toggle changes the store API output (tests)", "Changes audited"]),
        sub("Demand: when-stock-arrives workflow", S3, [FEAT, BE, P0],
            summary="Subscriber on inventory level increase that runs the B16 restock steps.",
            figma=["B16"], spec=["docs/package-builder-spec.md §3 (when stock arrives)"],
            details="Steps:\n1. Notify waiting customers in the order they asked (email + WhatsApp at launch; SMS when the gateway is on) via the notification module (area D providers).\n2. Optional: hold 1 unit for 24 h for each of the first requesters (setting; creates a reservation that expires).\n3. Create a call-back task for every quantity request (admin task list or notification to Order manager).\n4. Remove the 'Out of stock' label and trigger listing re-sort (reindex event).\n\nIdempotent per restock event; notified_at stamped.",
            ac=["Restock from 0→5 notifies alerts oldest first (test)", "Hold option reserves and auto-releases after 24 h (test)", "No duplicate notifications on repeated events"],
            deps=["Area D: email/WhatsApp notification providers"]),
    ]))

# ---------------------------------------------------------------- C-07
E.append(epic(
    "C-07", "Admin Reviews and Q&A: moderation", S3, ["type:epic", AD, P1], ["C-02"],
    summary="Staff moderate reviews and answer questions; answered questions become the product FAQ.",
    figma=["A11"],
    spec=[SPEC + " §1 Reviews & Q&A"],
    details="Medusa has no reviews. The reviews/Q&A module and storefront are area B; this epic adds the admin moderation route on top of B's admin API.",
    ac=["Pending reviews and unanswered questions can be handled end to end in admin",
        "Approved answers appear as product FAQ on the storefront"],
    deps=["Area B: reviews & Q&A module and storefront"],
    oos=["AI-drafted answers (P4, C-29)"],
    subs=[
        sub("Reviews: moderation queue in Medusa admin", S3, [FEAT, AD, P1],
            summary="Admin UI route `Reviews & Q&A` with tabs Pending reviews, Unanswered questions, Published, Reported.",
            figma=["A11"], spec=[SPEC + " §1"],
            details="- Review card: author, stars, product, Verified buyer badge, text, photos; actions Approve, Reply publicly, Hide, Delete, Block user; spam-suspected flag.\n- Bulk approve.\n- Settings: auto-publish verified-buyer 4–5★ (off by default; confirm), notify staff on ≤2★.\n- Requires `reviews.moderate`; actions audited.",
            ac=["All actions work and update the store API", "Bulk approve of 10 items works", "Blocked user cannot post again (test with B's API)"],
            deps=["Area B reviews module admin API"]),
        sub("Q&A: answer questions and publish as product FAQ", S3, [FEAT, AD, P1],
            summary="Answer box with 'Answer as' staff name; published answers feed the product FAQ block and FAQ schema.",
            figma=["A11"], spec=[SPEC + " §1 (answers become the FAQ)"],
            details="- Question card shows product, question, asker, time.\n- Answer as: staff display name + title (e.g. 'Reviewer').\n- Toggle 'Show in product FAQ'.\n- '✨ Draft with AI' hidden until P4.",
            ac=["Published answer appears on the PDP Q&A and FAQ (with area B)", "Unanswered count badge updates"]),
    ]))

# ---------------------------------------------------------------- C-08
E.append(epic(
    "C-08", "Admin Home hero: layouts, slides and rotation rules", S1, ["type:epic", AD, CMS, P0], [],
    summary="Staff choose the hero version (A, B, C or Auto A/B test) and manage slides with audience, schedule and stock rules, as in B17.",
    figma=["B17", "HEROSEC", "HA", "HB", "HC", "HD"],
    spec=[SPEC + " §1 Site editor", HO + " item 3 (hero A/B/C is an admin switch)", WF + " (home hero listed as a launch extension; content is edited in Payload)"],
    details="Hero slides are content, so they live in **Payload** (runs in the storefront app) as a `hero-slides` collection plus a `home-hero` global; "
            "the hero *layout* choice is part of Theme & Layout (C-14) but is also editable here. Stock checks call Medusa.\n\n"
            "Done = the storefront hero (area B builds the A/B/C components) renders from this data, only matching slides show, and staff can schedule slides.",
    ac=["Staff publish a slide with schedule and it shows only inside the window",
        "Slide linked to an out-of-stock product hides automatically",
        "Layout A/B/C switch changes the storefront hero"],
    deps=["Area D: Payload CMS setup", "Area B: hero A/B/C storefront components", "C-14 theme config (layout key)"],
    subs=[
        sub("Home hero: Payload collection and global for slides and rules", S1, [FEAT, CMS, P0],
            summary="Payload `hero-slides` collection and `home-hero` global matching B17 fields.",
            figma=["B17"], spec=[WF],
            details="Slide fields: badge, headline, sub-text, button label + link, linked product (Medusa variant id, for stock check), desktop image, mobile image (WebP, max 200 KB warning), EN + বাংলা versions, audience (`everyone` | `new_visitors` | `returning` | `viewed_category:<id>`), schedule (start/end or always), area restriction (e.g. Dhaka), status (draft/scheduled/live), rank.\n"
                    "Global: layout (`A` | `B` | `C` | `auto`), auto-rotate seconds (6), pause on hover/swipe on mobile, hide slide when linked product out of stock, personalise by last browsed category, A/B test first slide for 14 days, show Bangla version on /bn, warn if image > 200 KB.",
            ac=["Collection and global exist with validation", "Image > 200 KB shows a warning on save", "Bangla fields required when Bangla site is on (warning)"],
            deps=["Area D: Payload in apps/storefront"]),
        sub("Home hero: slide selection API with schedule and stock rules", S1, [FEAT, BE, P0],
            summary="Server function the storefront calls to get the slides to show for a request.",
            figma=["HD"], spec=[SPEC + " §1"],
            details="- Filters: status live, inside schedule, audience match (cookie/session signals), linked product in stock (Medusa store API), locale.\n- Cached per audience bucket; revalidated on publish and on stock change of linked products.\n- Returns layout key from the global (or Theme config when not overridden).",
            ac=["Unit tests for schedule, audience and stock filters", "Publish revalidates the home page within 60 s"]),
        sub("Home hero: A/B test of the first slide and click tracking", S7, [FEAT, BE, P2],
            summary="Show two variants, count clicks, keep the winner after 14 days (B17 'Auto (A/B test)').",
            figma=["B17", "HD"], spec=[SPEC + " §1"],
            details="- Assignment by cookie, 50/50.\n- Click events counted server-side (no third-party dependency); 'Clicks' column in the slide list.\n- After 14 days the higher-CTR slide becomes first; record decision.",
            ac=["Assignment stable per visitor", "Winner applied automatically after the window (test with fake clock)"],
            deps=["Previous subs"]),
    ]))

# ---------------------------------------------------------------- C-09
E.append(epic(
    "C-09", "Admin Customers: customer list, detail and phone rules", S4, ["type:epic", AD, P0], ["C-02"],
    summary="Staff find customers by phone, see their orders and lifetime value, and customer export is permission-gated.",
    figma=["A15", "B11"],
    spec=[SPEC + " §1 Customers", SPEC + " §7 Accounts", SPEC + " §5.11 (data you own)"],
    details="Medusa v2 already does: customer list, detail (addresses, orders), customer groups. We verify and add: phone as a first-class "
            "searchable field (unique, required; enforced by area B's account backend), lifetime value and order count widget, B2B flag placeholder, "
            "and permission-gated export.",
    ac=["Search by 01XXXXXXXXX finds the customer", "Detail shows lifetime value and order count", "Export requires `customers.export`"],
    deps=["C-02", "Area B: account backend with phone-unique rule"],
    oos=["Segments, points and B2B accounts (P4, C-30)"],
    subs=[
        sub("Customers: verify Medusa customer admin and phone search", S4, [CHORE, AD, P0],
            summary="Check native list/detail with phone numbers in BD format and add a phone search if missing.",
            figma=["A15"], spec=[SPEC + " §7 Accounts"],
            details="- Phone normalised to E.164 (+8801…) in storage, displayed as 01712-345678.\n- If native search misses phone, add a custom list route with phone search.",
            ac=["Search by local or +880 format finds the customer (test)"]),
        sub("Customers: lifetime value and order summary widget", S4, [FEAT, AD, BE, P1],
            summary="Widget on customer details: orders count, lifetime value, last order, segment tags (from groups).",
            figma=["A15", "A03"], spec=[SPEC + " §1 Customers"],
            details="- Admin route `GET /admin/customers/:id/summary` (orders count, sum of paid totals, last order date, return count for COD risk).\n- Same summary used in the order detail customer card (C-11).",
            ac=["Numbers match orders (test)", "Widget renders on customer page"]),
        sub("Customers: permission-gated export and data deletion request", S4, [FEAT, BE, AD, P1],
            summary="CSV export only for `customers.export`; owner can export or delete one customer's data on request.",
            spec=[SPEC + " §5.2, §5.11"],
            details="- Export: name, phone, email, orders count, LTV, created_at; audited.\n- Per-customer export (JSON) and anonymise action for data requests (keeps orders, removes PII).",
            ac=["Sales / Showroom and Support get 403", "Anonymise removes PII but keeps order totals (test)", "Both actions audited"]),
    ]))

# ---------------------------------------------------------------- C-10
E.append(epic(
    "C-10", "Admin Installation pricing: package-value bands and extra charges", S4, ["type:epic", AD, BE, P1, "client:tmebd"], ["C-01"],
    summary="TMEBD installs CCTV: installation is priced by package-value bands set in admin, plus extra charges. Arvex does not install (flag off).",
    figma=["B15"],
    spec=[HO + " item 6 (installation pricing)", "docs/package-builder-spec.md §7.1", SPEC + " §7 Package Builder"],
    details="Custom module + admin settings route + store API. The full B15 builder-rules screen is area D; this epic owns only the "
            "'Installation prices' tab data and the calculation API, which the cart/checkout (and later the builders) use.\n\n"
            "Band values in Figma are examples; TMEBD must supply real values before launch.",
    ac=["Installation price for a given parts value and applies-to type is returned by the API",
        "Bands and extras editable in admin with a live preview",
        "Arvex build shows no installation anywhere (feature flag off)"],
    deps=["C-01", "C-14 feature flags", "Client input: TMEBD band values"],
    oos=["Builder rules (storage, recorder matching, cable estimate): area D"],
    subs=[
        sub("Installation: bands module and calculation API", S4, [FEAT, BE, P1],
            summary="Store bands and extras; compute installation price for a parts value.",
            figma=["B15"], spec=["docs/package-builder-spec.md §7.1"],
            details="- Settings: pricing method (`bands` | `per_device` | `survey_only`).\n- `installation_band`: min, max (nullable = above), price (nullable = site survey quote), applies_to (CCTV, Security, Network).\n"
                    "- Extras: outside Dhaka travel (quote), camera mounted above 15 ft (৳ per camera), PVC conduit per metre (from stock price), extra cable beyond package.\n"
                    "- Store API `POST /store/installation/quote {parts_value, type, extras}` → price or `survey_required`.\n- Validation: bands must not overlap or leave gaps.",
            ac=["Example values from B15 reproduce the preview: ৳20,260 → ৳2,000; ৳43,360 → ৳3,500; ৳1,04,820 → ৳6,000 (tests)", "Overlapping bands rejected"]),
        sub("Installation: admin settings screen with preview", S4, [FEAT, AD, P1],
            summary="Admin UI route `Settings → Installation prices` mirroring the B15 tab.",
            figma=["B15"], spec=["docs/package-builder-spec.md §7.1"],
            details="- Pricing method radio, bands table (+ Add band), extras table, preview lines for sample packages, 'Example values — set your real bands before launch' banner until edited.\n- Requires `settings.edit`; audited.",
            ac=["Editing a band updates the preview instantly", "Hidden when installation flag is off"]),
        sub("Installation: TMEBD band values and site-survey owner", S4, [CI, P0, "client:tmebd"],
            summary="Collect TMEBD's real installation band values, extra charges and who does site surveys.",
            spec=[HO + " §5 (values to confirm)", "docs/package-builder-spec.md §7.1–7.2"],
            details="Inputs needed: band limits and prices per type, outside-Dhaka travel rule, height charge, conduit pricing, who performs site surveys and response time.",
            ac=["Values entered in staging admin and confirmed by the client in writing"]),
    ]))

# ---------------------------------------------------------------- C-11
E.append(epic(
    "C-11", "Admin Orders: processing, notes and invoices", S5, ["type:epic", AD, BE, P0], ["C-02", "C-05"],
    summary="Order staff process orders in Medusa admin from new to delivered, with internal notes, printable invoices (BD legal details, Bangla), "
            "and the filters and bulk actions they need.",
    figma=["A02", "A03", "B05"],
    spec=[SPEC + " §1 Orders", SPEC + " §7 Delivery, Payments", SPEC + " §5.6 (COD risk)"],
    details="Medusa v2 already does: order list and detail, payment capture/refund, fulfillments (create, mark shipped/delivered), cancel, "
            "order edits, draft orders (create order), returns/exchanges/claims, activity timeline. We configure and verify.\n\n"
            "We add: internal notes widget (if not native), invoice PDF, an order queue route with BD filters and bulk actions (A02), "
            "and the 'stock source' per line. Courier booking, labels, payment verification and COD OTP are **area D**; this epic exposes the hooks/buttons they plug into.",
    ac=["An order can go New → Paid → Packed → With courier → Delivered using admin only",
        "Invoice PDF prints with legal ids, VAT text and Bangla option",
        "Order queue filters by payment method, courier, status and date"],
    deps=["C-02", "C-05", "C-15 legal settings", "Area D: payments and couriers"],
    oos=["Order board / pipeline (P4, C-22)", "COD OTP and fraud checks (area D / P4 automations)"],
    subs=[
        sub("Orders: verify Medusa order flow and map store statuses", S5, [CHORE, BE, AD, P0],
            summary="Map A02 statuses (New, Paid, Packed, Shipped, Delivered, Cancelled, Returns) to Medusa order/payment/fulfillment statuses and document it.",
            figma=["A02", "B05"], spec=[SPEC + " §1 Orders", SPEC + " §7 Delivery"],
            details="- New = placed, payment not captured (COD or pending); Paid = payment captured; Packed = fulfillment created (not shipped); Shipped/With courier = shipment created (courier booking, area D); Delivered = fulfillment delivered (from courier webhook, area D); Cancelled; Returns = open return.\n- Helper `getStoreStatus(order)` shared by admin, storefront account pages and emails.",
            ac=["Status mapping documented in docs/ and unit-tested", "End-to-end test drives an order through all statuses"]),
        sub("Orders: order queue route with BD filters and bulk actions", S5, [FEAT, AD, BE, P0],
            summary="Admin UI route `Orders → Queue` reproducing A02 tabs, filters and bulk actions.",
            figma=["A02"], spec=[SPEC + " §1 Orders"],
            details="- Tabs with counts: All, New, Paid, Packed, Shipped, Delivered, Cancelled, Returns.\n- Filters: date range, payment method (bKash, Nagad, COD, card, bank, EMI), location, courier, sales channel.\n- Columns: Order, Date, Customer · area, Items, Total, Payment (✓ when verified), Courier, Status.\n- Bulk: Mark packed (creates fulfillments), Print invoices, Print labels and Book courier (buttons call area D endpoints; hidden until available), Export CSV.\n- Row opens native order page.",
            ac=["Counts and filters match queries (tests)", "Bulk mark packed creates fulfillments for selected orders", "Export respects permissions"]),
        sub("Orders: internal notes widget", S5, [FEAT, AD, BE, P0],
            summary="Staff notes on an order (A03 'Add internal note'), shown in the timeline; never visible to the customer.",
            figma=["A03"], spec=[SPEC + " §1 Orders (notes)"],
            details="- Check whether Medusa v2 has native order notes/comments; if not, `order_note` module (order_id, author, text, created_at).\n- Widget at `order.details.after` with note list + add box.\n- Requested delivery date field (A03 'Requested: Thu, 4 Dec') stored with the order metadata.",
            ac=["Notes saved with author/time and listed", "Store API never returns notes (test)"]),
        sub("Orders: stock source and customer card widgets", S5, [FEAT, AD, P1],
            summary="Show which location each line reserves stock from, and a customer card with history (A03).",
            figma=["A03"], spec=[SPEC + " §1 Orders"],
            details="- Line widget: location name + available qty at that location; allow changing the source location before packing (moves reservation).\n- Customer card: name, phone, email, orders count, lifetime value (C-09 summary), address, past returns count (COD risk).",
            ac=["Changing source location moves the reservation (test)", "Customer card numbers match C-09 summary"]),
        sub("Orders: invoice PDF with legal details and Bangla", S5, [FEAT, BE, AD, P0],
            summary="Generate a printable invoice per order (single and bulk) using store legal settings.",
            figma=["A03"], spec=[SPEC + " §1 Orders (invoices)", SPEC + " §1 Settings (legal ids)", SPEC + " §5.9 (Bangla invoices)"],
            details="- Content: store legal name, address, Trade licence, TIN, BIN, DBID, support phone; invoice no., order no., date, customer, items (SKU, qty, price), coupon, gateway charge, delivery, total; payment method + TrxID; VAT 'as applicable'; warranty note; serial numbers (later).\n"
                    "- EN and বাংলা templates (Hind Siliguri font embedded, ৳ glyph).\n- Route `GET /admin/orders/:id/invoice.pdf`, bulk `POST /admin/orders/invoices` (zip or merged PDF).\n- Same template used for the customer's downloadable invoice (area B account page).",
            ac=["PDF renders Bangla text correctly (visual test)", "Legal ids come from settings (no hard-coding)", "Bulk print of 20 orders works"],
            deps=["C-15 legal settings"]),
        sub("Orders: verify manual order creation (draft orders) for phone/showroom sales", S5, [CHORE, AD, P1],
            summary="Check Medusa draft orders cover A02 'Create order' for phone orders and showroom walk-ins.",
            figma=["A02", "B05"], spec=[SPEC + " §1 Orders"],
            details="- Create for existing or new customer (phone required), pick location, mark paid (cash/bKash manual) or COD.\n- Sales channel `Showroom POS` if it exists, else `Web` with metadata.",
            ac=["Staff create and complete a phone order without the storefront"]),
    ]))

# ---------------------------------------------------------------- C-12
E.append(epic(
    "C-12", "Admin Returns and warranty claims", S5, ["type:epic", AD, BE, P1], ["C-11"],
    summary="Handle 7-day replacement returns with Medusa's native returns/exchanges, and track warranty claims through service-centre stages.",
    figma=["A14"],
    spec=[SPEC + " §1 Returns & warranty (RMA)", SPEC + " §3 template 10 (warranty claim > 48 h)"],
    details="Medusa v2 already does: returns (request, receive, refund), exchanges, claims, return reasons. We configure return reasons and verify refunds through our payment providers (area D).\n\n"
            "We add a warranty claim tracker (Requested → Received → At service centre → Ready for pickup → Closed) because brand-warranty repairs are not a Medusa return.\n\n"
            "Scope at launch to confirm with the owner (open question).",
    ac=["A replacement return can be processed end to end", "Warranty claims move through all stages with timestamps"],
    deps=["C-11", "Area D: refunds via bKash/SSLCOMMERZ providers"],
    subs=[
        sub("Returns: configure return reasons and verify return/exchange flow", S5, [CHORE, AD, P1],
            summary="Set BD return reasons and test native return, exchange and refund flows.",
            figma=["A14"], spec=[SPEC + " §1"],
            details="- Reasons: dead on arrival, wrong item, damaged in delivery, not as described, changed mind (if policy allows).\n- 7-day window check (policy from settings C-15).\n- Restock to chosen location on receive.",
            ac=["Return with refund and exchange both complete on staging", "Stock returns to the chosen location"]),
        sub("Warranty: claim tracker module and board", S5, [FEAT, BE, AD, P1],
            summary="Custom `warranty_claim` module and an admin board with A14 columns.",
            figma=["A14"], spec=[SPEC + " §1 Returns & warranty"],
            details="- Model: claim no. (#RMA-0412), order_id/line, product, serial (optional), customer, type (`replacement` | `warranty` | `repair`), stage, notes, photos, stage timestamps.\n- Board columns: Requested, Received, At service centre, Ready for pickup, Closed; header '5 open · average resolution 2.4 days'.\n- Actions: New claim, move stage, Export.\n- Daily job flags claims open > 48 h (badge; escalation automation is P4).",
            ac=["Claims move across stages and record times", "Average resolution computed (test)", "> 48 h claims flagged"]),
    ]))

# ---------------------------------------------------------------- C-13
E.append(epic(
    "C-13", "Admin Promotions at launch: coupons and campaigns on Medusa promotions", S5, ["type:epic", AD, P1], ["C-11"],
    summary="Use Medusa v2's built-in promotions and campaigns for launch coupons (e.g. ৳500 off above ৳20,000, max 1 per user), with our margin guard.",
    figma=["A13"],
    spec=[SPEC + " §1 Promotions", SPEC + " §2 (full engine is P4)", SPEC + " §5.4 (margin guard)"],
    details="Medusa v2 already does: promotion codes, automatic promotions, percentage/fixed off on order or items, buy-X-get-Y, rules on cart/customer group/product, "
            "campaigns with start/end and budget (spend or usage). We configure and verify, and add a margin-guard check.\n\n"
            "The rule builder, stacking matrix, simulator and hub are P4 (C-27).",
    ac=["A coupon with min cart value, end date and 1 use per customer works at checkout",
        "Promotion that would push an item below cost + min margin is blocked or warned"],
    deps=["C-03 cost module", "Area B: coupon field in cart/checkout"],
    subs=[
        sub("Promotions: verify Medusa coupons, automatic offers and campaigns", S5, [CHORE, AD, P1],
            summary="Recreate the A13 sample coupons in Medusa and test them at checkout.",
            figma=["A13"], spec=[SPEC + " §2"],
            details="- WINTER500: ৳500 off above ৳20,000; LAPTOP2K: ৳2,000 off any laptop, max 1 per user; campaign with start/end and budget.\n- Per-customer limit: check native support; if missing, note for P4.\n- Wallet offers like BKASH10 need payment-method conditions: not native → P4 / area D.",
            ac=["Checklist of what works natively posted", "Two sample coupons pass checkout e2e"]),
        sub("Promotions: margin guard on promotions and price edits", S5, [FEAT, BE, P1],
            summary="Workflow hook that rejects or warns when a promotion or price makes an item sell below cost + X%.",
            spec=[SPEC + " §5.4", SPEC + " §2 Controls (minimum margin guard)"],
            details="- Setting `min_margin_pct` (C-03).\n- On promotion create/update: evaluate max discount on target items vs cost; return warning in admin response; Owner can override with a reason (audited).\n- At cart time: cap the discount so the line never goes below cost + X% (configurable: cap vs warn only).",
            ac=["Tests for warn, block and override paths", "Override recorded in audit log"]),
    ]))

# ---------------------------------------------------------------- C-14  Theme & Layout
TF = ["A08", "DS", "VAR", "PRESETS", "PA", "PB", "PC", "SHOW", "DARK"]
E.append(epic(
    "C-14", "Theme & Layout: admin switch and storefront presets", S6, ["type:epic", AD, BE, SF, P0], ["C-01"],
    summary="Every designed variant becomes an admin switch: palette, dark mode, fonts, home layout, hero A/B/C, header/logo, login style, "
            "card style and feature flags. Curated presets only; the storefront loads only the selected variant. Arvex becomes configuration only.",
    figma=TF + ["T2", "T3", "T4", "T5", "D1", "D5", "D6", "V1", "HEROSEC", "F21C"],
    spec=[HO + " item 2–3 (one template; every designed variant is an admin switch)", SPEC + " §1 Theme & branding", WF + " (clients/<id>/)", "docs/design-review.md (G6 display fonts, G7 dark mode, layout presets)"],
    details="End to end: a `theme` module in Medusa (draft + published config, versioned), an admin UI route `Storefront → Theme & Layout` with preview and publish, "
            "and the storefront applying tokens (from `packages/tokens`, generated from the Figma 'Theme Colors' (10 modes) and 'Appearance' (Light/Dark) collections) and presets.\n\n"
            "Switches:\n- **Palette**: one of the Theme Colors modes (A08 shows Blue + Orange, Emerald + Amber, Crimson + Sky, Violet + Pink, Mihan, Arvex; showcase adds Yellow + Black).\n"
            "- **Appearance**: light only, or allow shoppers dark mode (Appearance = Dark works with every theme).\n- **Fonts**: heading (Inter / Poppins / Montserrat), body Inter, Bangla Hind Siliguri.\n"
            "- **Home layout**: A Classic grid / B Editorial / C Deals-first.\n- **Hero**: A / B / C / Auto.\n- **Header**: v2 mega menu + search (default) / V1 alternative header + vertical mega menu.\n"
            "- **Login style**: A Classic / B Modern split / C In-site.\n- **Card style** and **corner radius** (Rounded 12px…).\n- **Logos** per slot.\n- **Feature flags** (installation, package builder, EMI display is area D's payments setting, Bangla /bn, dark mode toggle, 'Powered by' credit, compare, wishlist, reviews, Q&A, notify me, request product).\n\n"
            "Done = switching any option in admin and publishing changes staging within a minute, for both clients, with no client-specific code.",
    ac=["Every switch listed above changes the storefront after Publish",
        "Only the selected layout/hero/header/login variant's JS is loaded (bundle check)",
        "All palettes pass WCAG AA in light and dark (automated contrast test)",
        "tmebd and arvex builds differ only by `clients/<id>/` config and published theme"],
    deps=["C-01", "Area A: packages/tokens from Figma variables, packages/ui", "Area B: storefront pages and the variant components (hero A/B/C, login A/B/C, header styles)"],
    oos=["Free hex colour picking (curated presets only; see open questions)", "Visual site editor (P4, C-35)"],
    subs=[
        sub("Theme: config schema, module and API (draft, publish, versions)", S6, [FEAT, BE, P0],
            summary="Medusa `theme` module holding the theme config with draft/published versions and validation against curated options.",
            figma=["A08"], spec=[HO + " item 3"],
            details="- Schema (zod, shared in `packages/tokens` or `packages/config`): palette (enum of Theme Colors mode ids), appearance (`light` | `light_dark_toggle`), fonts {heading, body, bangla}, home_layout (`A`|`B`|`C`), hero (`A`|`B`|`C`|`auto`), header (`v2_mega`|`v1_vertical`), login (`A`|`B`|`C`), card_style, radius, logos {header_light, header_dark, square, footer, og}, logo_shape (`wide`|`compact_mobile`), flags {…}.\n"
                    "- `theme_version`: config json, status (draft/published), created_by, created_at, note. Publish = new published version; Reset = discard draft; rollback to any version.\n"
                    "- Admin API: `GET/PUT /admin/theme/draft`, `POST /admin/theme/publish`, `GET /admin/theme/versions`, `POST /admin/theme/rollback/:id`.\n- Store API: `GET /store/theme` (published only, cache headers) + preview token to read the draft.\n- On publish: emit event → storefront on-demand revalidation (tag `theme`).",
            ac=["Invalid values rejected (only curated options)", "Publish/rollback tested", "Audit entries for publish"]),
        sub("Theme: feature flag registry", S6, [FEAT, BE, P0],
            summary="Typed registry of store feature flags read by storefront and admin, part of the theme config.",
            spec=[HO + " item 3, item 6", WF],
            details="Flags (default for TMEBD / Arvex): installation (on/off), package_builder (off until P2), bangla_site (on), shopper_dark_mode (off at launch?), powered_by_credit, compare, wishlist, reviews, qna, notify_me, request_product, price_alerts, pc_builder (off), store_pickup.\n- Each flag: key, description, default, which areas read it.\n- Helper `isEnabled(flag)` in storefront (server) and admin.\n- Flags change only via theme publish (audited).",
            ac=["Turning `installation` off removes all installation UI on storefront (e2e with arvex config)", "Unknown flag keys rejected"]),
        sub("Theme: client presets in clients/<id>/ and seed", S6, [CHORE, BE, P0],
            summary="Default theme config per client in `clients/<id>/theme.json`, seeded into the theme module.",
            figma=["D5", "D6", "SHOW"], spec=[WF + " (clients/<id>/)", HO + " §1"],
            details="- tmebd: Mihan palette, Poppins headings, layout and hero per owner choice (A Classic default), installation on.\n- arvex: Arvex palette, Montserrat headings, C Deals-first, installation off, supply/delivery wording.\n- Logos from each client's logo kit (Figma 58:2 / 58:43372, exported to `clients/<id>/logos`).\n- Seed creates the first published version if none exists.",
            ac=["Fresh DB + seed gives each client its own look", "No client name appears in app code (lint/grep check)"]),
        sub("Theme: logo slots upload and OG image composition", S6, [FEAT, BE, AD, P0],
            summary="Upload logos per slot (A08) to R2 and auto-compose the 1200×630 social share image.",
            figma=["A08"], spec=[SPEC + " §1 Theme & branding (logos per slot)"],
            details="- Slots: Header (light) wide SVG/PNG ≤ 200×48; Header (dark) on dark bar; Square mark → favicon + app icon 512×512 (generate 16/32/180/192/512 + manifest); Footer any shape; Social share OG 1200×630 auto-composed (logo on palette background).\n- Validation: type, size, dimensions; SVG sanitised.\n- Logo shape: Wide wordmark auto-fits 200×48; 'Compact' on mobile.",
            ac=["Uploading a square mark regenerates favicon set and manifest icons", "Malicious SVG is sanitised (test)", "OG image regenerates on palette change"]),
        sub("Theme: Theme & Layout admin screen in Medusa admin", S6, [FEAT, AD, P0],
            summary="Admin UI route `Storefront → Theme & Layout` built from A08 with Reset, Preview and Publish.",
            figma=["A08", "PRESETS", "SHOW"], spec=[SPEC + " §1 Theme & branding"],
            details="Sections:\n- Logos (slots above).\n- Colours: palette cards (curated list from the Theme Colors modes) showing Primary, Primary dark (header), Accent (buy buttons), Highlight; read-only hex; WCAG AA badge ('All text passes'), note that button text on accent auto-switches to dark when accent is light.\n"
                    "- Typography & layout: heading font, body font, Bangla font (locked to Hind Siliguri), header style, home layout (thumbnails of presets A/B/C), hero version, login style, card style, corner radius.\n- Modes: dark mode for shoppers, Bangla version (/bn; hreflang added automatically), 'Powered by' credit (no link).\n- Feature flags panel.\n- Right side: mini preview (product card with Add to Cart / Buy Now) + 'Preview' opens the storefront with the draft (preview token).\n- Requires `theme.edit`.",
            ac=["Every control writes to the draft and the mini preview updates", "Preview shows the draft only to the admin user", "Publish requires confirmation and shows the version note"]),
        sub("Storefront: token pipeline and palette/appearance at runtime", S6, [FEAT, SF, P0],
            summary="Storefront applies the published palette and appearance via CSS variables generated from packages/tokens.",
            figma=["DS", "D1", "D2", "D3", "D4", "D7", "D8"], spec=[HO + " item 3", "docs/design-review.md G7"],
            details="- `packages/tokens` exports one CSS file per palette mode (`[data-palette=mihan]{--brand-primary:…}`) plus `[data-appearance=dark]` overrides (Appearance collection aliases `_light/*` / `_dark/*`).\n- Root layout sets `data-palette` and `data-appearance` server-side from `/store/theme` → no flash.\n- Only the selected palette CSS is inlined (others not shipped).\n- Token names follow Figma (`brand/primary`, `brand/on-accent`, `surface/page`, `text/primary`…).",
            ac=["Switching palette changes colours with no hard-coded hex in components (lint rule)", "No flash of wrong theme on first paint (Playwright)", "Only one palette's CSS shipped (bundle check)"],
            deps=["Area A: packages/tokens"]),
        sub("Storefront: shopper dark mode toggle", S6, [FEAT, SF, P1],
            summary="When enabled, shoppers can switch Light/Dark (respecting prefers-color-scheme), using the Appearance tokens.",
            figma=["DARK", "D1", "D2", "D3", "D4", "D7", "D8"], spec=["docs/design-review.md G7"],
            details="- Toggle in header/footer (position per design), persisted in a cookie for SSR.\n- Brand text tokens auto-lightened per Appearance (already in Figma).\n- Images/logos: use dark logo slot on dark.",
            ac=["Toggle works on desktop and mobile without flash", "Contrast test passes for all palettes in dark"]),
        sub("Storefront: heading font and radius/card style presets", S6, [FEAT, SF, P0],
            summary="Load only the selected heading font (next/font) and apply radius and card style variables.",
            figma=["A08", "D5", "D6"], spec=["docs/design-review.md G6"],
            details="- Fonts: Inter (body), Hind Siliguri (Bangla and ৳ glyph), heading from {Inter, Poppins, Montserrat}; only selected one is loaded.\n- Card style variants map to `packages/ui` ProductCard props.\n- Radius token `--radius-card`.",
            ac=["Only the chosen heading font is requested (network check)", "৳ renders in Hind Siliguri everywhere"]),
        sub("Storefront: home layout presets A/B/C with code splitting", S6, [FEAT, SF, P0],
            summary="Home page renders preset A Classic grid, B Editorial or C Deals-first; only the selected preset's bundle loads.",
            figma=["PRESETS", "PA", "PB", "PC"], spec=[HO + " item 3", "docs/design-review.md (layout presets)"],
            details="- Registry `homeLayouts = {A: dynamic(() => import(...)), …}`; server picks by theme config.\n- Sections reused from area B's home components; presets only change order, density and emphasis per Figma.\n- C Deals-first: countdown on top, deals before hero.",
            ac=["Each preset matches its Figma frame (screenshot compare)", "Unselected presets are absent from the page's JS chunks", "Lighthouse mobile ≥ 90 for each preset"],
            deps=["Area B: home sections"]),
        sub("Storefront: header, hero and login style switches", S6, [FEAT, SF, P0],
            summary="Wire header style (v2 mega menu / V1 vertical mega menu), hero (A/B/C/Auto) and login style (A/B/C) to the theme config.",
            figma=["V1", "HEROSEC", "HA", "HB", "HC", "F21C", "F22C"], spec=[HO + " item 3"],
            details="- Same registry pattern; components themselves are built by area B (header, hero A/B/C, login/register A/B/C).\n- Hero `auto` defers to the C-08 A/B test.\n- Login A/B/C frames: C in 283:1159 (F-21c/F-22c); A and B in the generic Desktop page 47:19610 (21a–24a, 21–24).",
            ac=["Each switch changes the storefront after publish", "Only the chosen variant's JS loads"],
            deps=["Area B: variant components", "C-08"]),
        sub("Theme: automated visual and contrast tests across presets", S6, [CHORE, SF, P1],
            summary="CI matrix that screenshots key pages per client × palette × appearance × layout and checks contrast.",
            spec=[WF + " §7 Definition of done"],
            details="- Playwright: home, category, PDP, checkout for tmebd and arvex, light + dark, layouts A/B/C.\n- axe-core contrast checks; fail on AA violations.\n- Baselines stored per preset.",
            ac=["CI job runs on PRs touching tokens/theme and fails on contrast regressions"]),
        sub("Theme: Arvex preset and supply-only wording", ARVEX, [CHORE, SF, P0, "client:arvex"],
            summary="Publish Arvex's theme (palette, Montserrat, Deals-first) and verify installation is off and wording says supply and delivery.",
            figma=["D6", "PC"], spec=[HO + " §1, item 6 (Arvex does not install)"],
            details="- Uses `clients/arvex/theme.json`.\n- Check all installation copy is behind the `installation` flag; replacement copy keys for supply/delivery wording.",
            ac=["Arvex staging shows no installation text anywhere (e2e grep)", "Arvex visual baselines approved by owner"],
            deps=["Area A: Arvex installation and data"]),
    ]))

# ---------------------------------------------------------------- C-15
E.append(epic(
    "C-15", "Admin Settings: business and legal details, notification templates and customer accounts", S7, ["type:epic", AD, BE, P0], ["C-01"],
    summary="One settings area (A18) for legal ids shown in footer, invoices and structured data; SMS/email template toggles with Bangla text; "
            "and customer account rules.",
    figma=["A18"],
    spec=[SPEC + " §1 Settings (legal, templates)", SPEC + " §7 Accounts, Phone verification, Social login", SPEC + " §5.9"],
    details="Medusa store settings hold only name/currencies. We add a `store_settings` module (key/value with typed schema) + admin UI routes.\n\n"
            "Sending SMS/email and social-login flows are areas D and B; this epic stores the settings they read.",
    ac=["Footer, invoice and Organization/LocalBusiness schema read legal ids from settings",
        "Templates editable in EN and বাংলা with per-channel on/off",
        "Account rules read by area B's auth backend"],
    deps=["C-01", "Area D: notification providers", "Area B: account/auth backend"],
    subs=[
        sub("Settings: business and legal details", S7, [FEAT, BE, AD, P0],
            summary="Legal name, Trade licence, TIN, BIN (VAT), DBID, support phone and hours, return policy summary.",
            figma=["A18"], spec=[SPEC + " §1 Settings"],
            details="- Fields with format validation where known; EN/BN for policy text.\n- Store API `GET /store/settings/business` (public subset) for footer and schema (area B).\n- 'Preview footer' button opens storefront footer preview.\n- Return policy summary also feeds Merchant Center return policy (area D).",
            ac=["Fields saved, validated and audited", "Storefront footer shows the values (with area B)"]),
        sub("Settings: notification template editor (SMS, email, push)", S7, [FEAT, AD, BE, P1],
            summary="Table of events × channels with on/off and editable EN/বাংলা templates with variables.",
            figma=["A18"], spec=[SPEC + " §1 Settings (SMS & email templates)", SPEC + " §5.9 (Bangla SMS)"],
            details="- Events: Order placed, Payment received, Out for delivery, Price drop alert, Back in stock, Abandoned cart (1 h), Return/warranty updates.\n- Channels: SMS (off until gateway), Email, Push (later), WhatsApp.\n- Variables: {order_no}, {name}, {rider_name}, {rider_phone}, {tracking_url}…; preview with sample data; SMS character/segment counter for Bangla (UCS-2, 70 chars/segment).\n- Notification sending reads templates by event+channel+locale.",
            ac=["Template preview renders Bangla correctly", "Disabled channel sends nothing (test)", "SMS segment counter correct for Bangla and English"],
            deps=["Area D: notification providers"]),
        sub("Settings: customer account rules and social login keys", S4, [FEAT, AD, BE, P0],
            summary="A18 'Customer accounts' and 'Social login' panels stored as settings read by area B's auth.",
            figma=["A18", "F22D"], spec=[SPEC + " §7 Accounts, Phone verification, Social login"],
            details="- Mobile number required at sign-up (locked on), required for social sign-up (locked on), one account per number (locked on).\n- Phone verification by OTP: disabled with 'Needs an SMS gateway — connect one in Apps' until a gateway exists; Sign in with OTP depends on it.\n- Email verification link (recommended at launch), Password reset by email (default).\n- Social providers Google, Facebook, Apple (Microsoft, X optional): client id/secret/keys stored encrypted; callback URL shown `https://<domain>/auth/{provider}/callback` with copy button.\n- Secrets never returned in full by API.",
            ac=["Secrets encrypted at rest and masked in API (test)", "OTP toggles disabled until SMS gateway flag is on", "Area B's auth reads these settings"],
            deps=["Area B: auth flows"]),
    ]))

# ---------------------------------------------------------------- C-16
E.append(epic(
    "C-16", "Admin hardening and staff handover", S8, ["type:epic", AD, P0], ["C-02", "C-11", "C-14"],
    summary="Before launch: security review of the admin and its extensions, end-to-end admin tests, permission audit, and staff training material in English and Bangla.",
    spec=[WF + " §3 (security reviewer for auth), §7", SPEC + " §5.2"],
    details="Done = no high findings open, admin e2e suite green, every role checked against the permission matrix, and TMEBD staff trained.",
    ac=["Security review findings fixed", "Admin e2e suite green in CI", "Training guide delivered and a session held"],
    deps=["All launch C epics"],
    subs=[
        sub("Admin hardening: security review of admin APIs and extensions", S8, [CHORE, BE, P0],
            summary="Run `ecc:security-reviewer` on RBAC, audit, settings secrets, uploads and custom routes; fix findings.",
            spec=[WF + " §3"],
            details="- Check: deny-by-default, IDOR on custom routes, secret masking, upload validation, rate limits on admin login, session lifetime, CORS.\n- Admin domain behind Cloudflare WAF rules; consider IP allowlist for staff (owner decision).",
            ac=["No high/critical findings open", "Report linked in the issue"]),
        sub("Admin hardening: end-to-end tests of staff workflows", S8, [CHORE, AD, P0],
            summary="Playwright suite for the main admin jobs per role.",
            spec=[WF + " §4"],
            details="Flows: owner publishes theme; order manager processes an order to delivered and prints invoice; showroom staff adjusts own-location stock and is blocked elsewhere; content role edits product content; demand board add-to-PO; stock count upload.",
            ac=["Suite runs in CI against a seeded DB and passes"]),
        sub("Admin handover: staff guide in English and Bangla", S8, [CHORE, AD, P1, "client:tmebd"],
            summary="Short task-based guide (screenshots) for TMEBD staff, in English and Bangla, plus a live training session.",
            spec=[SPEC + " §5.9"],
            details="Topics: login and roles, products and content, stock and stock count, demand board, orders and invoices, returns and warranty, coupons, theme (owner only).",
            ac=["Guide delivered (Claude Doc or PDF)", "Training session held and questions logged"]),
    ]))

LAUNCH = E
