# Admin Panel: Spec and Recommendations

Figma page: **🛠 Admin Panel (CMS) — 2 versions** in https://www.figma.com/design/XlHxTqtXj2tf95Hhx6WPWV

| Version | Style | Screens | Use it for |
|---|---|---|---|
| **B · Modern workspace** (recommended) | Floating icon rail, ⌘K command bar, AI Copilot, soft cards | B01–B12 | The product we sell: fast, modern, automation-first |
| **A · Classic sidebar** | Dense, light, every module in a left menu | A01–A20 | Reference for the full module list; good for staff who want tables |

Both versions cover the same modules. Build B's shell and interaction model, and reuse A's screens for modules B doesn't redesign yet. Those are mostly settings tables: staff, legal, payments, delivery and reports.

---

## 1. Modules (every page, component and detail)

| Area | What it controls | Screens |
|---|---|---|
| Home / command center | Today's queue, KPIs, store health, Copilot | B01, A01 |
| Orders | Board and list, order detail, courier booking, invoices, notes, COD OTP | B05, A02, A03 |
| Returns & warranty (RMA) | Request → inspect → replace / repair / refund | A14 |
| Catalogue | Products, AI-assisted editor, specs, media, Bangla, related items | B06, A04, A05 |
| Categories & filters | Tree, filter attributes, **whitelist of indexable filter pages** | A06 |
| Inventory & showrooms | Stock per location, transfers, reorder points, serial / IMEI | A10, B10 |
| Purchasing & suppliers | Forecast reorders, purchase orders, landed cost, goods receiving | B10 |
| PC Builder rules | Socket, RAM, power, clearance checks; staff builds | A12 |
| **Promotions** | Rule builder, hub, stacking matrix, calendar, coupons | **B02, B08**, A13 |
| Automations | Trigger → condition → action builder, templates | B03, B09 |
| Site editor | Click-to-edit any page or component; layers; inspector; EN / বাংলা; desktop / mobile | **B04**, A07 |
| Theme & branding | Logos per slot, colours (contrast-checked), fonts, header style, layout preset | A08 |
| SEO & growth | Templates, issues, redirects, sitemaps, IndexNow, AI bot switches, Search Console / Merchant Center / Bing / Business Profile | A09 |
| Customers | 360 view, dynamic segments, points, B2B accounts | B11, A15 |
| Reviews & Q&A | Moderation, verified buyer, answers become the FAQ | A11 |
| Content | Pages, blog, guides, authors, menus | A20 |
| Apps & integrations | 20 connectors plus webhooks / API | **B07** |
| Settings | Payments, delivery zones, staff & roles (2FA, audit log), legal (Trade licence / TIN / BIN / DBID), SMS & email templates | A16–A18 |
| Insights | Revenue by channel, Search Console queries, funnel | A19 |
| Owner mobile app | Today, order actions, barcode / IMEI stock scan | B12 |

## 2. Dynamic promotions engine (B02 + B08)

Every discount is **one rule**: `IF conditions THEN actions` plus limits.

**Promotion types**, all built on that same engine:
- % or ৳ off
- coupon code
- auto-apply
- buy X get Y
- bundle price
- tiered ("spend more, save more")
- bank or wallet offer (bKash, Nagad, card BIN)
- flash sale (stock-capped)
- free gift
- free delivery
- segment price (B2B, students, VIP)
- points multiplier
- personal codes (abandoned cart, win-back, birthday)

**Conditions (40+):**
- cart: value, item count, category, brand, SKU, tags, price range
- product: stock level, margin
- customer: segment, first order, lifetime value, verified phone, district / city
- payment: method, bank BIN
- context: channel (web / app / POS / B2B), day, time window, device, UTM / campaign source

**Actions:**
- discount on items, cheapest item, specific items or order
- free item
- free shipping
- fixed bundle price
- extra points
- unlock a hidden price

**Controls:**
- **Limits:** schedule (start / end, recurring), total budget cap, stock cap, uses per customer, minimum margin guard (never sell below cost + X%).
- **Ordering:** priority, plus a **stacking matrix** saying which types may combine.
- **Testing:** a **simulator** with a test cart, conflict detection, and a **forecast** from the last 90 days (orders, revenue, discount cost, margin).
- **Storefront display:** product badge, product-page banner, cart nudge ("add ৳4,000 more to save ৳3,000"), and a countdown.
- **Lifecycle:** auto-start, auto-end, **auto-restore prices and banners** after a campaign, and a per-promotion ROI report.

Struck-through prices are allowed only if the product actually sold at that price for 30+ days, to protect trust and Google merchant listings.

## 3. Automations (B03 + B09)

Every automation is a trigger, then optional conditions, then actions, waits and branches. Each run is logged, with error retry and "pause all".

**Shipped as templates:**
1. High-value or first-time COD → OTP SMS, hold the order, call task if not confirmed.
2. Paid order → book the courier at the cut-off; send a tracking SMS.
3. Low-stock forecast → draft purchase order → owner approves in the app.
4. Price drop or back in stock → notify watchers (push / SMS / WhatsApp).
5. Abandoned cart → WhatsApp after 1 h, personal code after 24 h.
6. Review ≤ 2★ → support ticket; respond within 24 h.
7. Campaign ends → restore prices, remove banners, send the report.
8. New product imported → AI specs, unique copy and Bangla drafts → staff review → publish → sitemap + IndexNow.
9. Delivered → review request after 3 days; accessory suggestions after 7 days.
10. Warranty claim open > 48 h → escalate to the manager.

**End-to-end workflow map (B09):**
- order to cash
- procure to stock
- product to Google
- promotion lifecycle
- return & warranty
- customer after sale

## 4. Software and integrations (B07)

| Category | Connectors |
|---|---|
| Payments | bKash, Nagad, SSLCOMMERZ (cards / EMI), bank transfer (B2B) |
| Couriers | Pathao, Steadfast, RedX, Paperfly: book, track, COD reconciliation |
| Accounting / ERP | Tally Prime (VAT Mushak 6.3), QuickBooks, Xero, Zoho Books |
| POS & hardware | Showroom POS (same stock and prices), barcode / label printers, serial / IMEI capture |
| Messaging | BD SMS gateway (masking), WhatsApp Business API, email (Mailchimp / Brevo) |
| Marketing | Meta catalogue + Pixel + Conversions API, Google Merchant Center |
| SEO / analytics | GA4, Search Console, Bing Webmaster + IndexNow |
| Marketplaces | Daraz seller sync (stock, prices, orders) |
| Support | Live chat (Tawk / Intercom) |
| Anything else | Webhooks, REST API, Zapier / Make |

## 5. My recommendations as a specialist

1. *(Superseded 3 Dec 2026: one installation per client, no store switcher; see HANDOFF §2.)* **Multi-store from day one.** We sell to many clients, so build one admin with a store switcher (B shell) and per-store data, themes and domains. A super-admin view lets *us* push template updates to every client.
2. **Roles and audit log are mandatory.** Showroom staff should never see cost prices or export customers. Log every price change, refund and stock edit.
3. **AI that drafts, humans who approve.** Copilot writes unique descriptions, Bangla text, SEO meta and Q&A answers. Nothing publishes without approval. This is also our main fix for the duplicate-content risk.
4. **A margin guard on every price and promotion.** A rule can never push a price below landed cost + X%. The rule builder warns before saving.
5. **Inventory accuracy beats features.** Serial / IMEI scanning on receive and sale, and showroom POS on the same stock. Overselling kills trust faster than anything else.
6. **COD risk controls.** OTP above a threshold, blocklist, courier return-rate per customer, partial advance for high-value COD.
7. **Draft → preview → schedule → publish** for every content change, with version history and one-click rollback (B04 "Versions").
8. **Performance budgets in the editor.** Warn when a banner image is too heavy or a section would hurt LCP, since Core Web Vitals affect rankings.
9. **Bangla everywhere,** including the admin: staff UI language toggle, Bangla SMS templates, Bangla invoices.
10. **Mobile owner app first, desktop second** for approvals: refunds, purchase orders, flagged payments, price changes.
11. **Data you own.** Daily export / backup, GDPR-style customer export and delete, and keep the API open so clients aren't locked in (a selling point).
12. **Billing for us (super-admin, later):** plans per client (Starter / Growth / Pro), feature flags per plan, usage (orders, SMS), and the client's subscription status.

## 6. Build order (suggested)

1. Shell (B), auth, roles, store switcher, audit log
2. Catalogue + inventory + orders + couriers + payments (to go live)
3. Theme & branding + site editor (to sell white-label)
4. Promotions engine + coupons
5. SEO center + integrations (Search Console, Merchant Center, IndexNow, Meta)
6. Automations + Copilot
7. Purchasing, POS, accounting sync, mobile owner app

## 7. Business decisions (Dec 2026)

| Topic | Decision | Where in Figma |
|---|---|---|
| Delivery | **No own delivery.** Every parcel is booked, tracked and settled through courier APIs (Pathao, Steadfast, RedX, Paperfly, eCourier; Sundarban by manual entry). Statuses arrive by webhook (polling as fallback), with courier statuses mapped to store statuses. | Admin B14 Shipments & courier APIs |
| Parcel tracking | Public tracking page from the SMS link (`/track/{order}`): live map from courier rider GPS, ETA, courier event log, rider call/chat, delivery code, change slot/address, split parcels, proof of delivery, failed attempt, return. | Desktop 28b / 28c (template + both clients), mobile M41–M43 |
| Payments | Every gateway is configurable in the admin (sandbox/live, keys, callback, fees, min/max, display rules, order). Checkout shows only enabled methods, grouped. | Admin B13, checkout 18 · Payment Method, mobile M40 |
| Accounts | **Mobile number is required** at sign-up, including social sign-up, and **unique: one account per number**. | Register 22 / 22c, M15 |
| Phone verification | **Optional, off at launch.** OTP sign-in, OTP verification and SMS password reset turn on later, once an SMS gateway is connected. Until then: phone or email + password, and reset by email link. | Login 21 / 21c / M13, OTP 23 / M14 marked “LATER”, Forgot 24 by email, Admin A18 “Customer accounts” |
| Social login | Google, Facebook and Apple (Microsoft and X optional), each configured with its own keys. After social sign-in the customer adds a mobile number. If the number already has an account, the social login is linked to it, so no duplicate is created. | 22d (template + clients), M44, Admin A18 “Social login” |
| EMI | **Optional add-on**, not a core feature. EMI text (product page, builder, cart, checkout) shows only when the store turns the EMI add-on on in Admin → Payments. | B13 Payments, all EMI text layers are named "(EMI add-on)" |
| Stock | TMEBD sells **only what is in stock** (no selling on order). States: in stock, low stock, expected (only when a purchase order exists), out of stock (Notify me + Request this product + similar products in stock), discontinued. | Section "04 · Stock states", Admin B16 Demand |
| Package Builder | CCTV, Security, Network and PC builders on one rules engine; an optional module per client. See docs/package-builder-spec.md. | Section "03 · Package Builder", Admin B15 |

