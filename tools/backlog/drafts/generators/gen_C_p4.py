from gen_C_lib import sub, epic

P4 = "P4 · Admin growth"
AD, BE, SF, CMS = "area:admin", "area:backend", "area:storefront", "area:cms"
P1, P2 = "priority:p1", "priority:p2"
FEAT, CHORE, RES, DES = "type:feature", "type:chore", "type:research", "type:client-input"
PL = "phase:post-launch"
SPEC = "docs/admin-panel-spec.md"
WF = "docs/WORKFLOW.md §2 (apps/admin replaces Medusa admin screen by screen after launch)"


def S(title, labels, **kw):
    return sub(title, P4, labels + [PL], **kw)


def EP(id, title, labels, depends_on, subs, **kw):
    return epic(id, title, P4, ["type:epic"] + labels + [PL], depends_on, subs, **kw)


SCREEN_AC = ["Matches the Figma frame at 1440 px and works at 1280 px and tablet width",
             "Uses packages/ui and tokens only (no copied hex/px)",
             "Keyboard navigable; contrast AA",
             "Uses the same `/admin/*` APIs as the launch extension (no duplicate business logic)"]

E = []

# ---------------------------------------------------------------- C-20 shell
E.append(EP(
    "C-20", "B · Modern admin: app shell, navigation, command bar and cutover", [AD, P1], ["C-02"],
    summary="Create `apps/admin` (Next.js) with the B · Modern shell: floating icon rail, ⌘K command bar, Copilot panel slot, store pill, EN/বাংলা UI, "
            "and a plan to replace Medusa admin screens one by one.",
    figma=["SEC_B", "B01"],
    spec=[SPEC + " (B · Modern recommended; A screens are the module reference)", SPEC + " §6.1", WF],
    details="No store switcher (one installation per client). The pill shows the store and its live status only; a location filter is allowed. "
            "Payload admin is linked from the icon rail. Auth uses Medusa admin auth (same users, roles from C-02).\n\n"
            "Done = staff can log into apps/admin, navigate all rail sections (unbuilt ones link to the Medusa admin screen), and use ⌘K.",
    ac=["Login with existing Medusa staff accounts; roles respected", "Every rail item works (new screen or fallback link)", "⌘K finds orders, products, customers and actions"],
    deps=["C-02 RBAC/audit APIs", "Area A: packages/ui and tokens"],
    subs=[
        S("Admin shell: scaffold apps/admin with Medusa auth", [CHORE, AD, P1],
          summary="Next.js app in `apps/admin`, auth against Medusa (`/auth/user/emailpass` + session/JWT), API client with React Query.",
          spec=[WF],
          details="- Server-side session cookie; refresh handling; logout.\n- Permission bootstrap from `/admin/me/permissions`.\n- Deploy as `admin.<domain>` (Medusa admin moves to `/legacy` or a sub-path during cutover).\n- CI: typecheck, lint, unit, Playwright smoke.",
          ac=["Staff login/logout works", "Unauthorised routes redirect to login", "CI green"]),
        S("Admin shell: icon rail, top bar and layout", [FEAT, AD, P1],
          summary="Floating icon rail (Home, Orders, Catalogue, Promotions, Automations, Site editor, SEO & growth, Customers, Insights, Apps, Settings), top bar with search, store pill, Copilot button.",
          figma=["B01"], spec=[SPEC + " §1"],
          details="- Rail items hidden by permission.\n- Store pill 'tmebd.com · Live' links to the storefront; optional location filter for multi-location clients.\n- 'SEO & growth' and 'Apps' open area D screens; 'Site editor' links to Payload/editor until C-35.\n- Responsive down to tablet; mobile users use the owner app (C-34).",
          ac=SCREEN_AC),
        S("Admin shell: ⌘K command bar", [FEAT, AD, P1],
          summary="Command palette: jump to any screen, search orders/products/customers, run actions ('orders to pack', 'create 11.11 sale', 'products missing Bangla').",
          figma=["B01"], spec=[SPEC + " §1 Home / command center"],
          details="- Sources: navigation index, Meilisearch admin index (orders, products, customers), action registry with permission checks.\n- Natural-language queries handed to Copilot (C-29) when no direct match.\n- Recent items; keyboard only.",
          ac=["Search returns results in < 300 ms on staging", "Actions respect permissions", "Fully keyboard operable with screen-reader labels"]),
        S("Admin shell: staff UI language English / বাংলা", [FEAT, AD, P2],
          summary="All admin strings in i18n files with a staff language toggle.",
          spec=[SPEC + " §5.9"],
          details="- next-intl (or the storefront's i18n lib from area A).\n- Numbers in BD grouping; Bangla digits optional setting.",
          ac=["Toggle switches every built screen", "Missing-key check in CI"]),
        S("Admin shell: staff, roles, access and activity log screens", [FEAT, AD, P1],
          summary="B · Modern versions of the staff & roles, invites, break-glass and activity log screens, reusing the C-02 APIs (A17 primary reference; A16 and A18 for the settings layout and key fields).",
          figma=["A17", "A16", "A18"], spec=[SPEC + " §1 Settings, §5.2"],
          details="- Staff list (name, role, location, last active, 2FA), invite drawer with role pick and can/can't preview, disable/offboard.\n- Roles: default (locked, reset to default) and custom (duplicate), permission toggles grouped by module, last-Owner guard.\n- Security settings: password policy, session timeout, require 2FA.\n- Support access: grant/end break-glass, consent history.\n- Activity log with filters, diff view and CSV export.\n- Payment/courier key fields (A16) follow the `integrations.keys.*` permissions but the screens themselves are area D.",
          ac=SCREEN_AC),
        S("Admin shell: cutover plan and per-screen switch from Medusa admin", [CHORE, AD, P1],
          summary="Document and implement how each Medusa admin screen is replaced (feature flag per section, redirects, staff comms).",
          spec=[WF],
          details="- Order of replacement follows spec §6: Home, Orders, Catalogue, Inventory, Customers, Promotions, Automations.\n- Flag `admin.<section>.modern` per section; Medusa admin links redirect when on.\n- Keep Medusa admin reachable for Owner as fallback until all sections are replaced.",
          ac=["Plan in docs/ approved by owner", "Flag per section implemented and tested"]),
    ]))

# ---------------------------------------------------------------- C-21 command center
E.append(EP(
    "C-21", "B · Modern admin: Command Center home", [AD, BE, P1], ["C-20"],
    summary="Home screen with today's KPIs, a queue of things that need the owner, store health and a 30-day revenue chart (B01; A01 as reference).",
    figma=["B01", "A01"],
    spec=[SPEC + " §1 Home / command center"],
    details="Copilot insight cards ('Why are monitor sales down…') come from C-29; this epic shows them when available.",
    ac=["KPIs match order/analytics data for the same period", "Each queue item links to the screen that resolves it"],
    deps=["C-20", "C-22 orders", "Area D: analytics (live visitors, SEO score, LCP)"],
    subs=[
        S("Command Center: KPI API and tiles", [FEAT, BE, AD, P1],
          summary="Revenue today vs same weekday last week, orders today + to pack before cut-off, live visitors + in checkout, promotions running + budget left.",
          figma=["B01", "A01"], spec=[SPEC + " §1"],
          details="- `GET /admin/insights/today`; cached 60 s.\n- A01 period selector (Last 30 days ▾) and Export for the classic KPIs (revenue, orders, AOV, conversion, organic visitors) as a secondary view.\n- Live visitors from analytics (area D) or server sessions; hide tile if unavailable.",
          ac=SCREEN_AC + ["KPI numbers verified against SQL in tests"]),
        S("Command Center: today's queue", [FEAT, BE, AD, P1],
          summary="Actionable list: orders to pack (sorted by courier cut-off), flagged payments, sell-out forecasts → Create PO, ended campaigns → Restore prices, reviews/questions waiting.",
          figma=["B01", "A01"], spec=[SPEC + " §1", SPEC + " §3"],
          details="- Queue provider registry; each provider returns count, title, subtitle, primary action.\n- A01 equivalents: out-of-stock products with live ads, warranty claims > 48 h, bKash payments to verify.\n- 'Open all' opens a filtered view.",
          ac=SCREEN_AC + ["Each provider has a test with seeded data"]),
        S("Command Center: revenue chart, store health and customise", [FEAT, AD, P2],
          summary="Revenue 30 days chart (this vs last month), store health (SEO score, LCP, unique content coverage, courier SLA met), Customise tiles, Create ▾ menu.",
          figma=["B01", "A01"], spec=[SPEC + " §1"],
          details="- Store health values come from area D (SEO, CWV, courier SLA) and C-03 (unique content %).\n- Customise: show/hide and order tiles per user.\n- Create ▾: order, product, promotion, automation.",
          ac=SCREEN_AC),
    ]))

# ---------------------------------------------------------------- C-22 orders
E.append(EP(
    "C-22", "B · Modern admin: orders board, list and detail", [AD, BE, P1], ["C-20", "C-11"],
    summary="Order pipeline board with SLA timers (B05), list view with filters and bulk actions (A02), and order detail (A03), replacing Medusa's order screens.",
    figma=["B05", "A02", "A03"],
    spec=[SPEC + " §1 Orders", SPEC + " §7 Delivery"],
    details="Courier booking, labels, COD OTP and payment verification come from area D APIs; this epic is the UI and order-state transitions.",
    ac=["Staff process a full day of orders without the Medusa admin", "Stage moves enforce valid transitions"],
    deps=["C-11 status mapping, notes, invoices", "Area D: courier booking and payment verification"],
    subs=[
        S("Orders board: pipeline columns with drag and SLA timers", [FEAT, AD, BE, P1],
          summary="Columns New, Confirmed, Packing, With courier, Delivered with counts; drag cards between stages; SLA timer turns red before courier cut-off.",
          figma=["B05"], spec=[SPEC + " §1 Orders"],
          details="- Card: order no., age, customer · area, total, payment badge (COD ✓OTP, bKash, EMI, Bank, B2B), courier + ETA, 'Pack by 3 PM'.\n- Drag triggers the matching workflow (confirm, create fulfillment, book courier); invalid moves rejected with reason.\n- Cut-off per courier from area D settings.\n- Real-time updates (SSE or polling 15 s).",
          ac=SCREEN_AC + ["Invalid transition shows an error and card snaps back"]),
        S("Orders board: bulk actions and assignment", [FEAT, AD, P1],
          summary="Select cards → Book courier, Print labels, Send SMS, Assign to staff.",
          figma=["B05", "A02"], spec=[SPEC + " §1"],
          details="- Assign: order.assigned_to (staff); filter 'My orders'.\n- Send SMS uses template (C-15) when the gateway exists.",
          ac=SCREEN_AC),
        S("Orders list: filters, tabs and export", [FEAT, AD, P1],
          summary="List view toggle with A02 tabs, filters (date, payment, location, courier, channel) and CSV export.",
          figma=["A02"], spec=[SPEC + " §1"], details="Reuses the C-11 queue API.", ac=SCREEN_AC),
        S("Order detail: items, totals, timeline, notes, customer, delivery, payment", [FEAT, AD, P1],
          summary="Full A03 detail page: items with stock source, totals (coupon, gateway charge, delivery), timeline, internal notes, customer card, courier booking, payment card, actions (Print invoice, Refund, Mark as packed).",
          figma=["A03"], spec=[SPEC + " §1"],
          details="- Timeline merges payment events, fraud/OTP checks (area D), notifications sent, notes.\n- Refund opens the refund flow (permission `refunds.create`).",
          ac=SCREEN_AC),
        S("Orders: create order for phone, showroom and trade quotes", [FEAT, AD, P2],
          summary="Create-order drawer built on Medusa draft orders, with customer lookup by phone and channel choice.",
          figma=["B05", "A02"], spec=[SPEC + " §3 B09 order to cash (web / app / POS / B2B quote)"],
          details="- Channels: Web (phone order), Showroom, B2B quote (bank transfer, net terms when C-30 B2B exists).",
          ac=SCREEN_AC),
    ]))

# ---------------------------------------------------------------- C-23 catalogue
E.append(EP(
    "C-23", "B · Modern admin: catalogue (products, editor, categories, brands)", [AD, P1], ["C-20", "C-03", "C-04"],
    summary="Product list (A04), product editor with Copilot side panel (B06; A05 tabs as reference), categories & filters (A06) and brands in the B style.",
    figma=["B06", "A04", "A05", "A06"],
    spec=[SPEC + " §1 Catalogue, Categories & filters", SPEC + " §5.3"],
    details="All data comes from launch modules (C-03, C-04). Copilot actions are C-29; this epic renders the panel and approval states.",
    ac=["Every product field editable in apps/admin", "Category, attribute and filter-page management available"],
    deps=["C-03", "C-04", "C-29 for Copilot actions"],
    subs=[
        S("Catalogue: product list with content, SEO and stock tabs", [FEAT, AD, P1],
          summary="A04 list in B style: tabs (All, Active, Draft, Low stock, Out of stock, Missing SEO), columns, Import CSV / distributor feed, Add product.",
          figma=["A04"], spec=[SPEC + " §1"], details="Reuses C-03 list API. Distributor-feed import uses the import pipeline from area A (one-time) or a future feed connector (area D).", ac=SCREEN_AC),
        S("Catalogue: product editor basics, prices, cost and stock", [FEAT, AD, P1],
          summary="B06 Basics: media drop, cash price, card/EMI price, cost + margin (role-gated), stock across locations; autosave with status line (SEO score, unique %, Bangla ✓).",
          figma=["B06", "A05"], spec=[SPEC + " §1", SPEC + " §5.4"],
          details="- Autosave drafts; publish explicit.\n- Margin guard warning inline.\n- A05 tabs mapped to sections: General, Price & EMI, Inventory, Specifications, Media, Unique content, SEO, Bangla, Related.",
          ac=SCREEN_AC + ["Cost never rendered for roles without cost.view"]),
        S("Catalogue: product editor content, Bangla, specs, SEO and related sections", [FEAT, AD, P1],
          summary="Our take, pros/cons, Bangla version, specifications, SEO tab (A05: slug, title, meta, index, canonical, Merchant feed, GTIN/MPN, structured data status, indexing info), related items.",
          figma=["B06", "A05"], spec=[SPEC + " §1", "docs/technical-seo-spec.md"],
          details="SEO score checklist and indexing info (last crawled, IndexNow ping) come from area D APIs.", ac=SCREEN_AC),
        S("Catalogue: categories, attributes and filter pages screen", [FEAT, AD, P1],
          summary="A06 in B style: category tree with counts and reorder, category content, filter pages table, filter attributes drag list.",
          figma=["A06"], spec=[SPEC + " §1 Categories & filters"], details="Reuses C-04 APIs.", ac=SCREEN_AC),
        S("Catalogue: brands screen", [FEAT, AD, P2],
          summary="Brand list and editor in B style.", figma=["A04"], spec=[SPEC + " §1"], details="Reuses C-03 brand API.", ac=SCREEN_AC),
    ]))

# ---------------------------------------------------------------- C-24 inventory
E.append(EP(
    "C-24", "B · Modern admin: inventory, demand and serial/IMEI tracking", [AD, BE, P1], ["C-20", "C-05", "C-06"],
    summary="Inventory & showrooms (A10) and Demand (B16) in the B style, plus serial/IMEI capture on receive and sale.",
    figma=["A10", "B16", "B12"],
    spec=[SPEC + " §1 Inventory & showrooms", SPEC + " §5.5 (serial/IMEI scanning)", SPEC + " §7 Stock"],
    details="Serial/IMEI tracking is new backend work; the rest reuses launch APIs.",
    ac=["Stock, transfers, reorder points and demand managed in apps/admin", "Every serialised unit traceable from receipt to sale"],
    deps=["C-05", "C-06"],
    subs=[
        S("Inventory: locations and stock matrix screen", [FEAT, AD, P1],
          summary="A10 in B style: location cards, stock-by-location matrix, low-stock filter, stock transfer and add location.",
          figma=["A10"], spec=[SPEC + " §1"], details="Reuses C-05 APIs.", ac=SCREEN_AC),
        S("Inventory: demand screen", [FEAT, AD, P1],
          summary="B16 in B style (KPIs, table, settings, when-stock-arrives steps), with 'Create purchase order' creating real POs once C-25 exists.",
          figma=["B16"], spec=[SPEC + " §7"], details="Reuses C-06 APIs.", ac=SCREEN_AC),
        S("Inventory: serial and IMEI tracking module", [FEAT, BE, P1],
          summary="Track serialised units: capture serials on goods receipt, assign on sale/packing, show on invoice and warranty claims.",
          figma=["B10", "B12"], spec=[SPEC + " §5.5", SPEC + " §3 B09 (pick, pack, serial-number scan)"],
          details="- Model `serial_unit`: variant_id, serial/IMEI, location_id, status (`in_stock` | `reserved` | `sold` | `returned` | `rma`), po_id, order_line_id, timestamps.\n- Per-variant flag `requires_serial`.\n- Packing requires scanning serials for serialised items; invoice lists them; warranty lookup by serial.\n- Barcode scanner input (keyboard wedge) and camera scan (owner app).",
          ac=["Cannot pack a serialised item without a serial", "Serial lookup returns full history", "Duplicate serial rejected"]),
        S("Inventory: barcode and label printing", [FEAT, AD, P2],
          summary="Print product barcode labels and shelf labels (Zebra/Xprinter) from inventory and receiving screens.",
          figma=["B07"], spec=[SPEC + " §4 POS & hardware"],
          details="- Label templates (SKU barcode, name, price); browser print or ZPL.\n- Printer connector configuration lives in Apps (area D).",
          ac=["Label prints at the right size on a test printer"]),
    ]))

# ---------------------------------------------------------------- C-25 purchasing
E.append(EP(
    "C-25", "Purchasing and suppliers: forecasts, purchase orders, landed cost and receiving", [AD, BE, P1], ["C-24"],
    summary="Forecast-driven reordering, purchase orders to suppliers, landed cost feeding margin, and goods receiving with serial scan (B10).",
    figma=["B10"],
    spec=[SPEC + " §1 Purchasing & suppliers", SPEC + " §3 B09 procure to stock", SPEC + " §6.7"],
    details="Replaces the launch 'expected restock' record (C-05) with real purchase orders (migration). 'Expected' stock state then reads open POs.",
    ac=["A PO can be drafted from a forecast, sent, received with serials, and updates stock and landed cost", "Expected dates on the storefront come from open POs"],
    deps=["C-24 serials", "C-05 expected restock (to migrate)"],
    subs=[
        S("Purchasing: suppliers module and screen", [FEAT, BE, AD, P1],
          summary="Supplier records: name, contact, phone, terms, currency, lead time, products supplied.",
          figma=["B10"], spec=[SPEC + " §1"], details="Arvex imports via SHA Global (foreign currency, freight): support currency and FX rate per PO.", ac=["CRUD with tests"] + SCREEN_AC[:2]),
        S("Purchasing: purchase orders and statuses", [FEAT, BE, AD, P1],
          summary="PO lifecycle: draft → sent → confirmed → partially received → received/closed; items, unit cost, freight, expected date and location.",
          figma=["B10"], spec=[SPEC + " §1"],
          details="- PO number `PO-2026-0412`.\n- Owner approval step for POs above a threshold (owner app C-34).\n- Migration from C-05 expected restock records.\n- 'Expected' storefront state reads open POs.",
          ac=["Status transitions tested", "Migration keeps open expected dates"]),
        S("Purchasing: landed cost and margin update", [FEAT, BE, P1],
          summary="Compute landed cost per unit (unit cost + allocated freight/duty) on receipt and update variant cost (C-03) and margin.",
          figma=["B10"], spec=[SPEC + " §5.4", SPEC + " §3 B09 (landed cost → margin updated)"],
          details="- Allocation by value or quantity (setting).\n- Cost source `po_landed`; weighted average vs latest (decision; open question).",
          ac=["Landed cost example from B10 reproduces ৳39,920 and 10.3% margin (test)"]),
        S("Purchasing: receive goods with serial scan", [FEAT, AD, P1],
          summary="Receiving screen: scan or enter quantities and serials per line, choose location, partial receipts.",
          figma=["B10"], spec=[SPEC + " §5.5"], details="Creates serial units (C-24), increments stock, triggers when-stock-arrives (C-06).", ac=SCREEN_AC),
        S("Purchasing: reorder forecast", [FEAT, BE, P2],
          summary="Suggested reorders: sells per week, stock, runs out in N days, suggested qty, supplier (B10 table).",
          figma=["B10"], spec=[SPEC + " §3 template 3"],
          details="- Simple moving average over 8–12 weeks with lead time and safety stock; Demand requests added.\n- 'Create PO' groups suggestions by supplier.",
          ac=["Forecast unit-tested on fixture sales", "Suggestions screen matches B10"]),
    ]))

# ---------------------------------------------------------------- C-26 POS
E.append(EP(
    "C-26", "Showroom POS on the same stock and prices", [AD, BE, P2], ["C-24"],
    summary="Showroom staff sell over the counter using the same catalogue, stock and prices as the website.",
    figma=["B07"],
    spec=[SPEC + " §4 POS & hardware", SPEC + " §5.5", SPEC + " §6.7"],
    details="Only a connector card exists in Figma (B07 'Showroom POS'); there is no POS screen design yet. Start with research and design.",
    ac=["A walk-in sale reduces stock at the showroom location and appears in orders under channel POS"],
    deps=["C-24 serials", "Area D: payments for card/bKash at counter"],
    subs=[
        S("POS: research build vs adopt and design the screens", [RES, AD, P2],
          summary="Compare a POS on Medusa (sales channel `Showroom POS`, Medusa POS starter) vs a third-party POS; design the sale, payment and receipt screens in Figma.",
          figma=["B07"], spec=[SPEC + " §4"],
          details="Questions: offline mode, receipt printer, cash drawer, multiple showrooms, staff login per counter.", ac=["Recommendation and Figma frames approved by owner"]),
        S("POS: sale, payment and receipt flow", [FEAT, AD, BE, P2],
          summary="Search or scan product, cart, customer by phone (optional), pay (cash, bKash, card), print receipt, serial capture.",
          spec=[SPEC + " §4"], details="Creates an order in sales channel `Showroom POS` with location = the counter's showroom.", ac=["Sale completes and stock updates at the right location", "Receipt prints"]),
        S("POS: returns and end-of-day cash report", [FEAT, AD, P2],
          summary="Counter returns/exchanges and a daily cash/bKash/card summary per showroom.", spec=[SPEC + " §4"], details="Reuses Medusa returns.", ac=["Daily report totals match POS orders"]),
    ]))

# ---------------------------------------------------------------- C-27 promotions
E.append(EP(
    "C-27", "Promotions engine: rule builder, hub, stacking, simulator and lifecycle", [AD, BE, SF, P1], ["C-20", "C-13"],
    summary="Every discount is one rule (IF conditions THEN actions plus limits) with types, 40+ conditions, stacking matrix, simulator, forecast, "
            "storefront display and auto-restore (B02, B08; A13 calendar and coupons).",
    figma=["B02", "B08", "A13"],
    spec=[SPEC + " §2", SPEC + " §5.4", SPEC + " §6.4"],
    details="Decide first whether to extend Medusa's promotion module (rules + custom conditions) or run our own rule engine that writes Medusa "
            "adjustments. Types: % or ৳ off, coupon code, auto-apply, buy X get Y, bundle price, tiered, bank/wallet offer (bKash, Nagad, card BIN), "
            "flash sale (stock-capped), free gift, free delivery, segment price, points multiplier, personal codes.\n\n"
            "Struck-through prices only if the product actually sold at that price for 30+ days.",
    ac=["The B02 sample (laptop bundle) can be built, simulated, scheduled, run and auto-ended with prices restored",
        "Stacking matrix decides combinations deterministically", "ROI per promotion reported"],
    deps=["C-13", "C-03 cost (margin guard)", "C-30 segments", "Area D: payment method/BIN data at checkout"],
    subs=[
        S("Promotions: engine architecture decision", [RES, BE, P1],
          summary="Extend Medusa promotions vs own engine; data model for rules, conditions, actions, limits; performance budget at cart time.",
          spec=[SPEC + " §2"], details="Output: ADR in docs/ with the chosen design and migration of launch coupons (C-13).", ac=["ADR approved by owner"]),
        S("Promotions: rule model, conditions and actions", [FEAT, BE, P1],
          summary="Implement conditions (cart, product, customer, payment, context) and actions (discount on items/cheapest/specific/order, free item, free shipping, bundle price, extra points, unlock hidden price).",
          figma=["B02"], spec=[SPEC + " §2 Conditions, Actions"],
          details="Conditions: cart value, item count, category, brand, SKU, tags, price range; stock level, margin; segment, first order, lifetime value, verified phone, district/city; payment method, bank BIN; channel (web/app/POS/B2B), day, time window, device, UTM/campaign source.\nEach condition is a typed evaluator with unit tests.",
          ac=["Every listed condition and action has an evaluator with tests", "Cart evaluation p95 < 50 ms with 20 active rules"]),
        S("Promotions: limits, schedule, budget and stock caps, margin guard", [FEAT, BE, P1],
          summary="Start/end and recurring schedules, total budget cap, stock cap, uses per customer (verified phone), minimum margin guard.",
          figma=["B02"], spec=[SPEC + " §2 Controls"], details="Budget/stock caps enforced atomically at order placement (no overspend under concurrency).",
          ac=["Concurrency test: budget never exceeded", "Recurring schedule tested with fake clock"]),
        S("Promotions: priority and stacking matrix", [FEAT, BE, AD, P1],
          summary="Priority per promotion and a type × type matrix (Bundle, Wallet, Coupon, Segment, Flash) deciding which combine.",
          figma=["B08", "B02"], spec=[SPEC + " §2 Ordering"], details="Matrix editor on the hub; conflict explanations ('blocks WINTER500 (priority 4)').", ac=["Deterministic resolution tests"]),
        S("Promotions: rule builder screen", [FEAT, AD, P1],
          summary="B02: type chips, IF block with conditions, THEN block with actions, limits/stacking/schedule panel, Save draft / Schedule.",
          figma=["B02"], spec=[SPEC + " §2"], details="'+ Add condition' picker grouped by category with search.", ac=SCREEN_AC),
        S("Promotions: simulator, conflict detection and sales forecast", [FEAT, BE, AD, P1],
          summary="Test cart showing savings and stacking results; forecast of bundles, revenue, discount cost (capped) and margin from the last 90 days.",
          figma=["B02"], spec=[SPEC + " §2 Testing"], details="Forecast replays last-90-day orders against the rule.", ac=["Simulator uses the real engine (no duplicate logic)", "Forecast unit-tested on fixtures"]),
        S("Promotions: hub, calendar and coupons screens", [FEAT, AD, P1],
          summary="B08 hub (KPIs, all promotions table with budget used, ROI, status, live countdown; templates) + A13 campaign calendar and coupons table.",
          figma=["B08", "A13"], spec=[SPEC + " §2"], details="Filters: running, scheduled, ended, draft.", ac=SCREEN_AC),
        S("Promotions: storefront display (badge, PDP banner, cart nudge, countdown)", [FEAT, SF, P1],
          summary="Show active promotions on cards and PDP, a cart nudge ('add ৳4,000 more to save ৳3,000') and countdowns.",
          figma=["B02"], spec=[SPEC + " §2 Storefront display"], details="Uses packages/ui; no badge on out-of-stock items (package-builder-spec §3); strike-through only with 30-day price history.",
          ac=["Badges and nudge appear only for eligible carts", "Strike-through hidden when price history < 30 days (test)"]),
        S("Promotions: lifecycle automation and ROI report", [FEAT, BE, P1],
          summary="Auto-start, auto-end, auto-restore prices and banners, and a per-promotion ROI report.",
          figma=["B08"], spec=[SPEC + " §2 Lifecycle", SPEC + " §3 template 7"], details="ROI = attributed revenue / discount cost; report sent to owner at end.", ac=["Restore leaves no stale prices/banners (test)"]),
        S("Promotions: personal codes, bank/wallet offers and segment prices", [FEAT, BE, P2],
          summary="Personal one-use codes (abandoned cart, win-back, birthday), bKash/Nagad/card-BIN offers, and B2B/student/VIP segment prices.",
          figma=["B08", "B02"], spec=[SPEC + " §2 types"], details="BIN detection needs card BIN from SSLCOMMERZ (area D). Segment prices use C-30 segments.", ac=["Each type has an e2e test"]),
    ]))

# ---------------------------------------------------------------- C-28 automations
E.append(EP(
    "C-28", "Automations: workflow builder, templates and workflow map", [AD, BE, P1], ["C-20"],
    summary="Trigger → conditions → actions, waits and branches, with run logs, retries and 'pause all' (B03), ten shipped templates, and the end-to-end workflow map (B09).",
    figma=["B03", "B09"],
    spec=[SPEC + " §3", SPEC + " §6.6"],
    details="Built on Medusa workflows + scheduled jobs + event bus (Redis). Messaging actions call area D providers (SMS, WhatsApp, email).",
    ac=["All ten templates can be enabled and run", "Each run is logged with steps and errors; failed steps retry", "'Pause all' stops new runs immediately"],
    deps=["Area D: SMS, WhatsApp, email, courier booking APIs", "C-27 (campaign lifecycle)", "C-25 (draft PO)"],
    subs=[
        S("Automations: engine (triggers, conditions, actions, waits, branches)", [FEAT, BE, P1],
          summary="Automation definitions stored as JSON graphs, executed by a durable runner with waits and branches.",
          figma=["B03"], spec=[SPEC + " §3"],
          details="- Triggers: Medusa events (order placed, payment captured, fulfillment delivered, inventory changed, review created, return requested) + schedules.\n- Actions registry with typed inputs; waits (duration or until event, with timeout); yes/no branches.\n- Run log: per step status, input/output, error, retries with backoff; 'Pause all' kill switch.",
          ac=["Engine tests for wait-until with timeout and branching", "Run log visible per run"]),
        S("Automations: builder screen and templates gallery", [FEAT, AD, P1],
          summary="B03 builder (WHEN / IF / DO / WAIT blocks, yes/no branches), templates list, '18 active · runs this month · errors' header.",
          figma=["B03"], spec=[SPEC + " §3"], details="Templates are pre-filled graphs users can edit.", ac=SCREEN_AC),
        S("Automations: order templates (COD OTP hold, book courier at cut-off)", [FEAT, BE, P1],
          summary="Templates 1 and 2: high-value or first-time COD → OTP SMS + hold + call task; paid order → book courier at cut-off + tracking SMS.",
          figma=["B03"], spec=[SPEC + " §3 templates 1–2", SPEC + " §5.6"], details="OTP needs the SMS gateway (area D); until then, call task only.", ac=["Template runs end to end on staging with sandbox providers"]),
        S("Automations: stock and price templates (draft PO, notify watchers)", [FEAT, BE, P1],
          summary="Templates 3 and 4: low-stock forecast → draft PO → owner approves in app; price drop or back in stock → notify watchers.",
          figma=["B03"], spec=[SPEC + " §3 templates 3–4"], details="Uses C-25 forecast and C-06 alerts.", ac=["Each template has an integration test"]),
        S("Automations: marketing templates (abandoned cart, review request, accessories)", [FEAT, BE, P1],
          summary="Templates 5 and 9: abandoned cart → WhatsApp after 1 h, personal code after 24 h; delivered → review request after 3 days, accessory suggestions after 7 days.",
          figma=["B03"], spec=[SPEC + " §3 templates 5, 9"], details="Respects channel consent (C-30).", ac=["Each template has an integration test"]),
        S("Automations: service templates (low review ticket, campaign end, new product, warranty escalation)", [FEAT, BE, P1],
          summary="Templates 6, 7, 8, 10: review ≤ 2★ → support ticket; campaign ends → restore + report; new product → AI content + Bangla drafts → review → publish → sitemap + IndexNow; warranty claim > 48 h → escalate.",
          figma=["B03"], spec=[SPEC + " §3 templates 6–8, 10"], details="Template 8 uses C-29 drafts and area D IndexNow.", ac=["Each template has an integration test"]),
        S("Automations: end-to-end workflow map screen", [FEAT, AD, P2],
          summary="B09 map of six flows (order to cash, procure to stock, product to Google, promotion lifecycle, return & warranty, customer after sale), automated steps marked ⚡, each step linking to its screen; Export as PDF.",
          figma=["B09"], spec=[SPEC + " §3 workflow map"], details="⚡ marks reflect which automations are actually enabled.", ac=SCREEN_AC),
    ]))

# ---------------------------------------------------------------- C-29 copilot
E.append(EP(
    "C-29", "Copilot: AI drafts with human approval", [AD, BE, P1], ["C-20"],
    summary="Copilot drafts unique product copy, Bangla text, SEO meta, FAQ and Q&A answers, and answers questions about the store. Nothing publishes without staff approval.",
    figma=["B06", "B01", "A11"],
    spec=[SPEC + " §5.3", SPEC + " §1 Catalogue (AI-assisted editor)", SPEC + " §6.6"],
    details="Use the Claude API (current models, e.g. `claude-sonnet-5-5` for drafting, `claude-opus-5-5` for analysis) behind a server-side service with per-store budget limits. "
            "Customer PII is not sent to the model. Every draft is stored with status `draft → approved/rejected`, author and model.",
    ac=["No AI output reaches the storefront without an approval record", "Monthly AI spend cap enforced", "Drafts show source inputs"],
    deps=["C-03 content fields", "C-07 Q&A"],
    oos=["Competitor price lookup by scraping (needs owner decision; never bypass bot protection)"],
    subs=[
        S("Copilot: AI service, approval queue and spend limits", [FEAT, BE, P1],
          summary="Server module wrapping the Claude API with prompt templates, logging, a draft/approval store and budget caps.",
          spec=[SPEC + " §5.3"],
          details="- `ai_draft`: entity, field, locale, input refs, output, model, tokens, cost, status, reviewer.\n- Approval queue screen; bulk approve; diff vs current.\n- Rate and spend caps per day/month (settings).",
          ac=["Drafts cannot be written to live fields without approval (test)", "Spend cap stops calls with a clear message"]),
        S("Copilot: product content actions", [FEAT, BE, AD, P1],
          summary="B06 actions: import specs from distributor PDF, write unique 'Our take' from lab notes + reviews (not distributor text), SEO title & meta, translate to Bangla (keep model names English), suggest FAQ from Q&A.",
          figma=["B06"], spec=[SPEC + " §5.3"], details="Bulk mode for 'Write Bangla descriptions for 40 new phones' (B01).", ac=["Each action produces a draft with inputs shown", "Bangla output keeps model names in English (eval set)"]),
        S("Copilot: Q&A answer drafts", [FEAT, BE, P2],
          summary="Draft answers for unanswered questions using specs and past answers ('✨ Draft with AI' in A11).",
          figma=["A11", "B01"], spec=[SPEC + " §5.3"], details="Answer as staff after approval.", ac=["Drafts appear in the moderation queue"]),
        S("Copilot: ask-anything panel and insight cards", [FEAT, BE, AD, P2],
          summary="Copilot panel answering store questions with tool calls over orders, stock, promotions and analytics; proactive insight cards on B01 with suggested actions ('Apply both').",
          figma=["B01"], spec=[SPEC + " §1 Home"],
          details="- Read-only tools by default; suggested actions require a click and permission.\n- Answers cite the data used.",
          ac=["Answers include data citations", "Suggested actions go through normal permission checks"]),
    ]))

# ---------------------------------------------------------------- C-30 customers
E.append(EP(
    "C-30", "B · Modern admin: customers, segments, points and trade accounts", [AD, BE, P1], ["C-20", "C-09"],
    summary="Customer list (A15) and 360 view, dynamic segments usable in promotions, prices and messages (B11), loyalty points, B2B accounts and COD risk controls.",
    figma=["B11", "A15"],
    spec=[SPEC + " §1 Customers", SPEC + " §5.6 (COD risk)", SPEC + " §5.11"],
    details="Segments: rules over orders, views, verification and value, recomputed automatically. B2B accounts are also the base for Arvex dealer mode (later).",
    ac=["Segments update automatically and can be used in a promotion", "Customer 360 shows value, points, alerts, warranty and channel consents"],
    deps=["C-09", "C-27 (segment use)"],
    subs=[
        S("Customers: list and full customer view", [FEAT, AD, P1],
          summary="A15 list (customer, phone, orders, LTV, points, segment, last order; Export, Add) and B11 customer 360 (segments, LTV, points value, watching alerts, warranty, channels).",
          figma=["A15", "B11"], spec=[SPEC + " §1"], details="Reuses C-09 summary API.", ac=SCREEN_AC),
        S("Customers: dynamic segments engine and screen", [FEAT, BE, AD, P1],
          summary="Rule-based segments (e.g. Gamers, Students, B2B, VIP ≥ ৳3 L, At risk 120 days, Watching price) with live counts and 'Use in promo'.",
          figma=["B11"], spec=[SPEC + " §1 Customers (dynamic segments)"],
          details="- Rules over orders, categories bought, page views (needs event data), verification, LTV, last order.\n- Nightly + on-event recompute; membership synced to Medusa customer groups for pricing.",
          ac=["Segment counts match fixtures", "Membership changes reflected in customer groups"]),
        S("Customers: loyalty points ledger", [FEAT, BE, P2],
          summary="Points earned per order, redeemed at checkout, value in ৳ (B11: 2,450 points = ৳245), multipliers from promotions.",
          figma=["B11", "A15"], spec=[SPEC + " §2 (points multiplier)", SPEC + " §3 B09 (points credited)"],
          details="Earning/redemption rules need owner decision (open question).", ac=["Ledger is append-only and balances reconcile (test)"]),
        S("Customers: trade accounts with licence approval and net terms", [FEAT, BE, AD, P2],
          summary="B2B account application (trade licence), approval, net-30 terms, contract prices, bank transfer payment.",
          figma=["B11", "A15"], spec=[SPEC + " §1 Customers (B2B accounts)"], details="Arvex dealer mode builds on this later.", ac=["Approved B2B customer sees contract prices and bank transfer option"]),
        S("Customers: COD risk controls (blocklist, courier return rate)", [FEAT, BE, P2],
          summary="Blocklist phones/addresses and show each customer's courier return rate; feed COD rules (area D) and automations.",
          spec=[SPEC + " §5.6"], details="Return rate from courier statuses (area D).", ac=["Blocked customer cannot choose COD (with area D)"]),
    ]))

# ---------------------------------------------------------------- C-31 returns
E.append(EP(
    "C-31", "B · Modern admin: returns and warranty board", [AD, BE, P2], ["C-20", "C-12"],
    summary="A14 RMA board in the B style with request → inspect → replace / repair / refund, eligibility checks and stock/accounting updates.",
    figma=["A14", "B09"],
    spec=[SPEC + " §1 Returns & warranty", SPEC + " §3 B09 return & warranty"],
    details="Reuses C-12. Adds customer-initiated requests with photos and automatic eligibility (7-day / warranty period).",
    ac=["Claim resolved end to end in apps/admin", "Eligibility checked automatically"],
    deps=["C-12", "C-24 serials"],
    subs=[
        S("RMA: board and claim detail screen", [FEAT, AD, P2],
          summary="Board columns Requested, Received, At service centre, Ready for pickup, Closed; claim detail with photos, serial, timeline, actions.",
          figma=["A14"], spec=[SPEC + " §1"], details="Reuses C-12 APIs.", ac=SCREEN_AC),
        S("RMA: eligibility check and resolution actions", [FEAT, BE, P2],
          summary="Automatic eligibility (7-day replacement window, warranty until date by serial), resolution replace / repair / refund with refund to bKash/card and stock update.",
          figma=["B09"], spec=[SPEC + " §3 B09"], details="Refund through area D providers.", ac=["Eligibility rules unit-tested"]),
    ]))

# ---------------------------------------------------------------- C-32 reviews
E.append(EP(
    "C-32", "B · Modern admin: reviews and Q&A", [AD, P2], ["C-20", "C-07"],
    summary="A11 moderation in the B style with Copilot-drafted answers.",
    figma=["A11"], spec=[SPEC + " §1 Reviews & Q&A"],
    details="Reuses C-07 APIs and C-29 drafts.",
    ac=["Moderation and answering done in apps/admin"],
    deps=["C-07", "C-29"],
    subs=[
        S("Reviews: moderation and Q&A screen", [FEAT, AD, P2],
          summary="Tabs (Pending, Unanswered, Published, Reported), review cards with actions, question answer box with 'Draft with AI', Settings, Bulk approve.",
          figma=["A11"], spec=[SPEC + " §1"], details="Same actions as C-07.", ac=SCREEN_AC),
    ]))

# ---------------------------------------------------------------- C-33 insights
E.append(EP(
    "C-33", "Insights: reports and analytics", [AD, BE, P1], ["C-20"],
    summary="Reports screen (A19): revenue by channel, top Search Console queries, conversion funnel, period compare and PDF download; plus promotion ROI.",
    figma=["A19"],
    spec=[SPEC + " §1 Insights"],
    details="Order data from Medusa; traffic and queries from area D connectors (GA4, Search Console). Channels: organic search, direct, Facebook ads, showroom POS, Bing/AI answers.",
    ac=["Revenue by channel reconciles with orders for the period", "Report exports to PDF"],
    deps=["Area D: GA4 and Search Console connectors", "C-26 POS (channel)"],
    subs=[
        S("Insights: reporting API (sales, channels, funnel)", [FEAT, BE, P1],
          summary="Aggregations for revenue by channel (UTM/referrer attribution stored on orders), funnel (sessions → product views → add to cart → checkout → orders), period compare.",
          figma=["A19"], spec=[SPEC + " §1"], details="Order attribution fields captured at checkout (coordinate with area B/D).", ac=["Aggregations tested against fixtures"]),
        S("Insights: reports screen with compare and PDF", [FEAT, AD, P1],
          summary="A19 screen: period selector + Compare ▾, revenue by channel, top search queries table (query, clicks, position), funnel, Download PDF.",
          figma=["A19"], spec=[SPEC + " §1"], details="Queries table hidden if Search Console is not connected.", ac=SCREEN_AC),
    ]))

# ---------------------------------------------------------------- C-34 owner app
E.append(EP(
    "C-34", "Owner mobile app (iOS and Android)", [AD, BE, "platform:mobile", P2], ["C-20"],
    summary="Mobile app for the owner: today's numbers, approvals (refunds, purchase orders, flagged payments, price changes), order actions and barcode/IMEI stock scan (B12).",
    figma=["B12"],
    spec=[SPEC + " §1 Owner mobile app", SPEC + " §5.10 (mobile owner app first for approvals)", SPEC + " §6.7"],
    details="Same APIs and permissions as apps/admin. Store accounts (Apple/Google developer) are client inputs.",
    ac=["Owner can approve a refund and a PO from the phone", "Scanning a barcode/IMEI shows the item and logs a stock movement"],
    deps=["C-20 auth", "C-24 serials", "C-25 POs"],
    subs=[
        S("Owner app: technology decision and setup", [RES, AD, "platform:mobile", P2],
          summary="Choose React Native (Expo) vs PWA; set up project, auth with Medusa, push notifications, CI builds.",
          figma=["B12"], spec=[SPEC + " §1"], details="Camera barcode scanning and push notifications are the main native needs.", ac=["Decision recorded; hello-world build on both stores' test tracks"]),
        S("Owner app: Today screen and flagged payments", [FEAT, AD, "platform:mobile", P2],
          summary="Revenue, orders (to pack), live visitors; '5 bKash payments flagged · Tap to review'.",
          figma=["B12"], spec=[SPEC + " §1"], details="Reuses C-21 KPI API.", ac=["Matches B12 on iOS and Android"]),
        S("Owner app: order actions and approvals", [FEAT, AD, BE, "platform:mobile", P2],
          summary="Order card actions (Book courier, Call customer, Approve refund) and an approvals inbox (refunds, POs, flagged payments, price changes) with push notifications.",
          figma=["B12"], spec=[SPEC + " §5.10"], details="Approval objects with requester, amount, reason; decisions audited.", ac=["Push arrives for a new approval; decision recorded in audit log"]),
        S("Owner app: barcode and IMEI stock scan", [FEAT, AD, "platform:mobile", P2],
          summary="Scan barcode/IMEI → item, location stock (e.g. Agargaon 8 → 7 · serial logged), Transfer to another location.",
          figma=["B12"], spec=[SPEC + " §5.5"], details="Uses C-24 serial module and C-05 transfer workflow.", ac=["Scan works offline-tolerant (queue and retry)", "Serial movement logged"]),
    ]))

# ---------------------------------------------------------------- C-35 site editor
E.append(EP(
    "C-35", "Visual site editor and home page builder", [AD, CMS, SF, P2], ["C-20", "C-14"],
    summary="Click-to-edit any page or component on the live storefront (B04) with layers, an inspector, EN/বাংলা and desktop/mobile, versions and "
            "draft → preview → schedule → publish; plus the home page section builder (A07) and the B-style hero screen (B17).",
    figma=["B04", "A07", "B17"],
    spec=[SPEC + " §1 Site editor", SPEC + " §5.7 (draft, preview, schedule, publish, versions, rollback)", SPEC + " §5.8 (performance budgets)"],
    details="Content lives in Payload (area D owns its setup); component settings (inspector) are template-level with per-product overrides. "
            "Decide whether to build on Payload Live Preview or a custom overlay.",
    ac=["Staff change a template setting (e.g. price block) and publish it to all laptop pages", "Every change is versioned and can be rolled back", "Editor warns when an image or section would hurt LCP"],
    deps=["Area D: Payload CMS", "C-14 theme", "C-08 hero"],
    subs=[
        S("Site editor: architecture decision (Payload live preview vs custom overlay)", [RES, CMS, P2],
          summary="Pick the approach for click-to-edit, layers and inspector, and how template settings and per-entity overrides are stored.",
          figma=["B04"], spec=[SPEC + " §1"], details="Output: ADR.", ac=["ADR approved"]),
        S("Site editor: canvas, layers and inspector", [FEAT, AD, SF, P2],
          summary="B04: page/template picker, desktop/mobile, EN/বাংলা, layers tree, + Add block (block library), inspector per component (e.g. Price block: show regular price, EMI from, price-updated stamp, strike-through rule, colour, layout, visibility incl. B2B contract price).",
          figma=["B04"], spec=[SPEC + " §1"], details="Inspector scope: template ('Applies to all 1,240 laptop pages') with override from product editor.", ac=SCREEN_AC),
        S("Site editor: versions, scheduling and rollback", [FEAT, BE, P2],
          summary="Draft → preview → schedule → publish with version history and one-click rollback.",
          figma=["B04", "A07"], spec=[SPEC + " §5.7"], details="Scheduled publish via jobs; audit entries.", ac=["Rollback restores previous version exactly (test)"]),
        S("Site editor: performance budget warnings", [FEAT, AD, P2],
          summary="Warn when a banner image is too heavy or a section would hurt LCP.",
          figma=["B17"], spec=[SPEC + " §5.8"], details="Image weight limits (e.g. 200 KB hero), above-the-fold section count.", ac=["Warnings shown before publish"]),
        S("Home page builder: sections, order and schedule", [FEAT, AD, CMS, P2],
          summary="A07: drag sections (hero, quick categories, trust strip, continue where you left off, flash deals, shop by budget & need, featured, promo banners, PC builds, brands, showrooms, guides, about & FAQ, newsletter), show/hide, schedule, live preview desktop/tablet/mobile.",
          figma=["A07"], spec=[SPEC + " §1 Site editor"], details="Layout preset choice stays in Theme (C-14).", ac=SCREEN_AC),
        S("Home hero screen in B style", [FEAT, AD, P2],
          summary="B17 screen in apps/admin reusing C-08 data: layout choice, slides table with audience/schedule/status/clicks, slide editor, rotation rules.",
          figma=["B17"], spec=[SPEC + " §1"], details="Reuses C-08.", ac=SCREEN_AC),
    ]))

# ---------------------------------------------------------------- C-36 settings
E.append(EP(
    "C-36", "B · Modern admin: settings (store, legal, notifications, theme, installation)", [AD, P2], ["C-20", "C-14", "C-15", "C-10"],
    summary="Settings screens rebuilt in the B style: store, legal & notifications (A18), theme & branding (A08), installation prices, and data export.",
    figma=["A18", "A08", "B15"],
    spec=[SPEC + " §1 Settings, Theme & branding", SPEC + " §5.11"],
    details="Reuses launch APIs (C-10, C-14, C-15). Payments (B13/A16) and delivery (B14) settings are area D.",
    ac=["All launch settings editable in apps/admin"],
    deps=["C-10", "C-14", "C-15"],
    subs=[
        S("Settings: store, legal, notifications and customer accounts screen", [FEAT, AD, P2],
          summary="A18 in B style.", figma=["A18"], spec=[SPEC + " §1"], details="Reuses C-15.", ac=SCREEN_AC),
        S("Settings: theme and branding screen", [FEAT, AD, P2],
          summary="A08 in B style with full-page live preview.", figma=["A08"], spec=[SPEC + " §1"], details="Reuses C-14.", ac=SCREEN_AC),
        S("Settings: installation prices screen", [FEAT, AD, P2, "client:tmebd"],
          summary="B15 'Installation prices' tab in B style.", figma=["B15"], spec=["docs/package-builder-spec.md §7.1"], details="Reuses C-10.", ac=SCREEN_AC),
        S("Settings: data export for the client", [FEAT, BE, AD, P2],
          summary="Owner-triggered full export (products, customers, orders) as CSV/JSON so clients are not locked in.",
          spec=[SPEC + " §5.11"], details="Large exports run as a job and email a signed link (R2, 24 h).", ac=["Export completes for 10k orders", "Link expires after 24 h"]),
    ]))

P4E = E
