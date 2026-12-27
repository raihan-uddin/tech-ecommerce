# Showroom POS: build or adopt, and the screens

**Issue:** #400 (research and design). **Build issues, after launch:** #397 (epic), #403 (sale, payment, receipt), #406 (returns, end of day), #608 (connector), with #380 / #430 for serial numbers.
**Status:** proposal by the solution architect, 27 Dec 2026. Nothing here is decided until the owner approves the recommendation in §1.6 and answers §5. No code, no migration and no Figma frame belongs to this document.
**Why now:** owner decision of 27 Dec 2026 in issue #1: "design the POS screens now". The build stays after launch.

| Part | Where |
|---|---|
| 1. Build or adopt, with the recommendation | this file |
| 2. What the codebase already has | this file |
| 3. The screens, one spec each | [`screens.md`](./screens.md) |
| 4. Rules the design must respect | this file |
| 5. Questions for the owner | this file |
| 6. What could not be verified | this file |

No session had Figma access (#1609), so the frames are not drawn. `screens.md` is written so that a designer, or a later session with Figma access, can draw them without asking again.

---

## 1. Build or adopt

### 1.1 The three options

| | Option | What it is |
|---|---|---|
| **A** | **Our own POS on Medusa** (recommended) | Screens in our admin that call new `/admin/pos/*` routes on the shop's own backend. A sale is an order in a sales channel "Showroom POS", taken from the counter's stock location. |
| **B** | Adopt the open-source Medusa POS starter | A phone and tablet app (React Native, Expo) by the Medusa partner Agilo. It talks to Medusa's Admin API and creates draft orders. |
| **C** | A third-party POS, connected through #608 | A separate POS product with its own catalogue, stock and sales. A connector copies products, prices and stock one way and sales the other way. |

### 1.2 What Medusa offers for a POS today (checked 27 Dec 2026)

Installed here: Medusa **2.25.5** (`apps/backend/package.json`).

- **Medusa has no POS product.** Its documentation has a *recipe*: a page of advice on how to build one. It says: use any frontend over the Admin REST API; find a product by the variant's `barcode` (also `ean`, `upc`) through **a custom API route you write**; keep stock per location and per sales channel with the Inventory, Stock Location and Sales Channel modules; put the sale under the customer's account; and "place an order in the POS system using the Draft Order APIs". For payment it names a third-party terminal as an example. Source: [Point-of-Sale (POS) Recipe](https://docs.medusajs.com/resources/recipes/pos), read 27 Dec 2026.
- **The "Medusa POS starter"** is not made by Medusa. It is Agilo's open-source app ([announcement](https://medusajs.com/blog/agilo-starter-pos/), [repository](https://github.com/Agilo/medusa-pos-starter), MIT licence). Its README, read 27 Dec 2026, says:
  - phone or tablet app for iOS 15+ and Android 11+, built with Expo SDK 54; barcode scanning with the device's camera;
  - sign-in with a Medusa admin account; a set-up wizard for region, sales channel and stock location; product search, cart as a draft order, discounts, customer, order history;
  - **payment:** "currently focuses on order management without integrated payment processing in the MVP"; a cash payment screen is described as being developed;
  - **offline:** "Full offline mode is not supported in the current version"; it only shows cached data;
  - **printers and hardware scanners** are offered as paid customisation, not as part of the starter;
  - the last push to the repository was on 28 Jan 2026 (GitHub API, 27 Dec 2026), so it has had no change for 11 months.
- **So Medusa gives the engine, not the counter.** What a POS needs from Medusa we already use: draft orders (#1934), stock locations, sales channels, a manual payment provider, returns and exchanges.

### 1.3 Comparison

| Question | A · Own POS on Medusa | B · Agilo starter | C · Third-party POS + #608 |
|---|---|---|---|
| **One stock and one price source** | Yes. The same tables as the shop; a sale changes the stock the website reads. | Yes (same backend). | **No.** Two systems, joined by a sync. Between two syncs both can sell the last piece. The shop sells only what is in stock (HANDOFF §2), so this is the main risk. |
| **Offline mode** | Not in the first version (see 1.4). The cart survives a lost connection; a sale completes only online. | No. | Often yes in the POS itself; the stock in our shop is then wrong until it syncs. |
| **Receipt printer** | The browser prints an 80 mm page through the printer's normal driver, so Bangla is printed as drawn text (to be tested, §6). No printer code of our own in the first version. | Not included. | Usually built in. Bangla on the receipt depends on the product. |
| **Cash drawer** | Opened by the printer when a receipt prints (a driver setting; to be tested, §6), or by hand with its key. No drawer code of our own. | Not included. | Usually built in. |
| **Barcode scanner** | A USB or Bluetooth scanner that types like a keyboard works with no driver. A new lookup route finds the variant by barcode, EAN / UPC or SKU. | Camera of the phone only. | Built in, but on its own product list. |
| **Several showrooms** | Yes: one stock location per showroom, one or more counters per location. Staff limited to a location already exist (`user_role.location_id`). | One location chosen in the app's settings. | Depends on the product and its price plan. |
| **Staff login per counter, rights** | The staff accounts, roles, two-factor sign-in and sign-in log we have; rights checked on the server; new keys for the counter (§2.4). | Any admin account; the app does not know our roles, but our server still refuses what a role may not do. | A second set of accounts and roles to keep, outside our activity log. |
| **Serial numbers and warranty (#380)** | The serial is saved with the order line when #380 exists, so a warranty claim finds the sale. Before that: a free-text serial on the line and on the receipt. | No. | Its own serial list; not joined to the web orders or to warranty claims. |
| **VAT invoice** | The existing invoice (EN and বাংলা, legal ids from Business settings, VAT line only when a rate is set). No rate is set today; one rule for web and counter. | No. | Its own invoice and its own VAT settings: a second place to set the rate. |
| **Refunds (never automatic)** | Our refund rules apply unchanged: one list in `api/middlewares.ts`, the right `refunds.create`, approval last. | Not covered. | The POS refunds by its own rules. We could not enforce the owner's rule there. |
| **Both clients, one codebase** | Yes: nothing client-specific; a feature flag switches it on per installation. | Yes, but a second app to build, sign and distribute per client. | One contract and one connector set-up per client. |
| **Money** | Our own work only. No licence. | Free licence; the missing parts (payment, receipt, shift, returns, our rules) are the larger part of the work, in a second technology. | A subscription per client, usually per counter or per location, plus the connector. Prices not researched (§6). |
| **Effort** (rough, not a promise) | Largest of our own work: about 3 slices (sale and payment; receipt, held sales and shift; returns and report). Reuses most of §2. | Looks small, is not: the same backend work as A, plus learning and shipping a mobile app. | Smallest screen work, but the connector (#608 on #429) is two-way and has to settle conflicts; the work never ends, because the other product changes. |

### 1.4 Offline: recommended answer is "no offline sales"

A sale that is taken without the server cannot keep four of our rules:

1. **Stock, record and activity entry are one database transaction** (HANDOFF §0-dec27). An offline sale would change stock later, in a second step.
2. **The shop sells only what is in stock.** Offline, the counter cannot know that the website sold the last piece a minute ago.
3. **Rights are checked on the server.** Offline, the device would have to decide what a discount may be.
4. **A serial number can be sold once.** Only the server can say so.

What the design does instead: when the connection is lost, the screen says so, keeps the cart on the device, and switches the Pay button off until the connection is back (`screens.md`, "No connection"). For a long outage the showroom writes a paper cash memo and enters the sale afterwards as a normal sale. If the owner says that outages are frequent (§5, question 2), offline sales are a separate, later design with its own risks; it is not in these screens.

### 1.5 Where the screens live

- **API first** (ADR 0005): the counter is a set of `/admin/pos/*` routes in `apps/backend`, so any screen can use them.
- **Screens:** in the new admin `apps/admin` (B · Modern), as a workspace of its own. The POS needs the whole screen and its own keyboard handling, which Medusa's admin, with its fixed side menu, does not give to an extension page (not tested; §6).
- **Consequence:** `apps/admin` is not deployed and its hosting is not designed (HANDOFF §0-dec27, #375, #376). The POS build depends on that, in addition to #380 for serial numbers.

### 1.6 Recommendation

**Build the POS ourselves on Medusa (option A): screens in our own admin, sales as orders in a "Showroom POS" sales channel taken from the counter's stock location, online only, printing through the browser, scanner as a keyboard.** It is the only option that keeps one stock, one price, one set of staff rights, one activity log and the owner's refund rule.

**What this rules out**

- The Agilo starter as our product. It stays a useful reference for the flow.
- A third-party POS and a stock sync. #608 then has nothing to connect: the proposal is to close it, or to rename it to the settings card that switches our own POS on. That is the owner's and the lead's decision.
- Offline sales in the first version.
- A card machine or a bKash device that is driven by our software. Card and bKash payments at the counter are recorded by hand (amount and reference).
- Printing through our own printer code (raw printer commands over USB or serial). It would be needed only for silent printing or for a drawer that the driver cannot open.
- A tax authority's fiscal device and the formal VAT forms. Not researched; they wait for the accountant's answer about VAT (§6).

If the owner approves, this section becomes ADR 0009 in `docs/architecture/adr/`.

---

## 2. What the codebase already has

Every path below was opened for this document (branch from `main` at `745a84ce0`).

### 2.1 Staff orders (phone and showroom)

| Piece | Path | What the POS reuses |
|---|---|---|
| How a staff order is paid (#1934) | `apps/backend/src/lib/draft-payment.ts` | The draft's `metadata.payment_method` (`cod` or `showroom`); converting the draft opens that one payment. `showroom` ("Pay at showroom") is refused unless the draft's shipping option is store pickup (a draft of services only needs none), so a counter sale has to carry that option. Refusals carry EN and বাংলা. |
| Routes | `apps/backend/src/api/admin/draft-orders/[id]/payment-method/`, `…/convert-to-order/` | The same path a held sale takes: a held sale is a draft order. |
| Staff-typed prices include VAT (#2122) | `apps/backend/src/lib/staff-prices.ts` | A line typed by staff costs what was typed. |
| Guest shown in lists (#801) | `apps/backend/src/lib/guest-customer.ts` | A sale without a customer account still shows a name and phone. |
| Phone search and storage (#333) | `apps/backend/src/lib/customer-phone.ts`, `apps/backend/src/lib/bd-mobile.ts` | Customer lookup by mobile number in any written form. |
| Staff guide | `docs/staff-guide/01-orders.md` ("Phone and showroom orders you make yourself", "Showroom pickup orders") | Today's counter routine, and its weak point: Sales / Showroom cannot record the money and must call a colleague. |
| The shop's sales channel (#1775) | `apps/backend/src/lib/shop-channel.ts` | The web channel is found from the storefront's key. The POS channel needs the same care: its own channel, linked to the showroom's location. `docs/architecture/data-model.md` already names `pos` as a later sales channel. |

### 2.2 Cash and payments

| Piece | Path | What the POS reuses |
|---|---|---|
| "Pay at showroom" provider (#625) | `apps/backend/src/modules/payment-showroom/service.ts` | A manual payment provider with its own id: the money is taken at the counter and recorded by staff. The POS payment is this provider. |
| Recording money by hand | `apps/backend/src/lib/capture-cash.ts`, `apps/backend/src/lib/cash-payment.ts` | Capture plus the order's own balance entry, repaired when only half was saved; written to the activity log. |
| Advance on a cash order (#1921) | `apps/backend/src/lib/cash-advance.ts` | The pattern "only what staff record on purpose counts as paid". |
| Cash on delivery money (#499) | `apps/backend/src/api/admin/cod-cash/route.ts`, `apps/backend/src/lib/cod-cash.ts` | Staff say what they counted (`cash: {in_hand, reason}`) and it goes into the activity log: the same idea as counting the drawer at the end of a shift. |
| Refund rules | `apps/backend/src/api/middlewares.ts` (entry `/admin/payments/:id/refund`), `apps/backend/src/api/admin/orders/[id]/refunds-by-hand/` | The one list of refund rules; a counter refund goes through it. |
| Gateways (off) | `apps/backend/src/modules/payment-bkash`, `payment-nagad`, `payment-sslcommerz` | Not used by the POS. At the counter these are names of a way to pay, recorded by hand. |

### 2.3 Stock by location

| Piece | Path | What the POS reuses |
|---|---|---|
| One transaction for stock, record and activity entry (#2018, #2019) | `apps/backend/src/lib/stock-transaction.ts` | `inStockTransaction`, `lockLevels`; the activity entry last. A POS sale is written this way. |
| One lock for every stock write (#1622) | `apps/backend/src/lib/stock-lock.ts` | `withStockLock`, keyed by the inventory item id; a taken lock answers 409 "try again". |
| Stock per location (#315) | `apps/backend/src/lib/stock-by-location.ts`, `apps/backend/src/api/admin/stock-by-location/` | "Here" and "other locations" on the sale screen. |
| Transfer with a caller's id | `apps/backend/src/api/admin/stock-transfers/route.ts` | `transfer_id`: the same request twice moves nothing. A sale needs the same (`sale_id`), so a double press or a retry never sells twice. |
| Barcode and SKU in data | `apps/backend/src/lib/product-import-check.ts`, `docs/architecture/data-model.md` §1 | Variants have `sku` (always), `barcode`, `ean` / `upc` (when known); the import refuses a duplicate SKU or barcode, but does not check EAN / UPC. Search already finds a SKU (#2131). |

### 2.4 Roles and rights

| Piece | Path | What the POS reuses |
|---|---|---|
| Keys and default roles | `packages/permissions/default-matrix.json`, `packages/permissions/src/index.ts` | 37 keys, 10 roles, EN and বাংলা labels. **No key for the counter exists yet** and none for a discount. |
| Server check per route | `apps/backend/src/lib/rbac/route-table.ts`, `apps/backend/src/lib/rbac/guard.ts` | Every `/admin/pos/*` route gets a line here; a route without one is Owner only. |
| Staff limited to a location (#752, #1590) | `apps/backend/src/lib/rbac/location-scope.ts`, `apps/backend/src/lib/rbac/matrix.ts` (`isLocationScoped`) | Sales / Showroom is tied to one stock location; a counter belongs to a location, so such staff can open only their own showroom's counters. |
| Menu follows the rights | `apps/backend/src/lib/rbac/menu.ts`, `apps/admin/src/lib/nav.ts` | The POS entry in the rail is hidden without the right; hiding is not the check. |
| Sign-in, two-factor, sign-in log | `apps/backend/src/lib/staff/` (`two-factor.ts`, `sessions.ts`, `sign-in-log.ts`, `login-lockout.ts`) | The counter uses the staff sign-in as it is. |

**Proposed new keys** (a proposal for the build; a default role changes only through a step file, HANDOFF §0-dec27 "Default rights (#2032)"):

| Key | Allows | Proposed default roles |
|---|---|---|
| `pos.sell` | Open an own shift, sell, record the payment of a counter sale inside that shift, hand the goods over, hold a sale, ask for a return (POS-09) | Owner, Manager, Sales / Showroom |
| `pos.discount` | Give a discount by hand up to the shop's limit (`pos.max_discount_pct`, a setting) | Owner, Manager (question 4 in §5) |
| `pos.manage` | Approve a discount above the limit, cancel a line after payment started, cash in and out of the drawer, close another person's shift | Owner, Manager |

Today only Owner, Manager and Accounts hold `payments.mark_paid`, so a salesperson cannot record counter money. Sales / Showroom also lacks `orders.fulfil`, so it cannot record that goods were handed over. `pos.sell` would give both for counter sales only, inside an open shift that is counted at the end. This is an owner decision (§5, question 5). The day report and other people's shifts are read with `payments.mark_paid`.

**Returns and exchanges, today's rule:** creating or receiving a return and every write on an exchange need `refunds.create`, as a refund does (`route-table.ts`, "Returns, claims and exchanges move money back"). By default only the Owner has it. The screens keep this: `pos.sell` only asks, and nothing is received or paid before a person with `refunds.create` approves. Whether a Manager may take goods back is question 12 in §5.

### 2.5 Invoice, activity log, settings, design

| Piece | Path | What the POS reuses |
|---|---|---|
| Invoice data (#345) | `apps/backend/src/lib/invoice/data.ts` | Seller details and legal ids from Business settings, never typed into a template; amounts with VAT in them; payment `cod`, `showroom` or `other`. |
| Invoice PDF, EN and বাংলা | `apps/backend/src/lib/invoice/pdf.ts`, `apps/backend/src/api/admin/invoices/route.ts`, `apps/backend/src/api/admin/orders/[id]/invoice.pdf/` | The A4 invoice of a counter sale is this document. Hind Siliguri for Bangla and ৳, Latin digits. The 80 mm receipt is new. |
| Activity log | `apps/backend/src/lib/audit/record.ts`, `apps/backend/src/lib/audit/actor.ts`, `apps/backend/src/modules/audit-log/`, `apps/backend/src/api/admin/audit/` | `AuditInput` (actor, action, entity, before, after); `auditActor(req)`. Proposed action names are in `screens.md`. |
| Lowest price a product may have (#753, #2167) | `apps/backend/src/lib/pricing-guard.ts`, `apps/backend/src/lib/margin-check.ts` | A counter discount is checked against cost plus the shop's minimum margin on the server. Staff without `cost.view` are told only that the price is too low. |
| Returns and exchanges | `apps/backend/src/lib/order-return.ts`, `apps/backend/src/lib/order-exchange.ts`, `apps/backend/src/api/admin/returns/[id]/` | Medusa's own return and exchange, with our states and the return reasons that are seeded. |
| New admin shell (B · Modern) | `apps/admin/src/components/shell.tsx`, `rail.tsx`, `top-bar.tsx`, `apps/admin/src/lib/nav.ts` | Page background, floating rail, top bar; the POS adds one rail entry. |
| Tokens and components | `packages/tokens`, `docs/design/design-system.md` §3–§5, `packages/ui/src` (`Button`, `Badge`, `Price`, `QuantityStepper`, `StockBadge`, `PhoneInput`, `Tabs`, `Toast`, `Tooltip`, overlays) | All colour, type, space and radius. `formatPrice` from `@technova/ui` for every amount. |
| Bangla words | `docs/l10n/glossary.md` | Terms and rules; new counter words are proposed in `screens.md` §0.6. |

### 2.6 What does not exist yet (new work for #403 and #406)

Named so that nobody assumes it: counters and shifts (who opened, with how much cash, what was counted and what was left in the drawer at the end); the ways a sale was paid when it is split (a line per way to pay, written with the sale); the barcode lookup route; one route that completes a sale in one transaction with a `sale_id`; the 80 mm receipt; cash in and out of the drawer; the three keys of §2.4; the "Showroom POS" sales channel and its link to the location; serial numbers (#380, #430). Every table among these needs a database design review before merge.

---

## 3. The screens

See [`screens.md`](./screens.md). List:

| Id | Screen | Build issue |
|---|---|---|
| POS-01 | Counter sign-in and open shift | #403 |
| POS-02 | Sale: search or scan, cart, customer, discount | #403 |
| POS-03 | Customer: find by phone or add (panel of POS-02) | #403 |
| POS-04 | Discount and approval (dialog of POS-02) | #403 |
| POS-05 | Payment: cash with change, bKash, Nagad or card by hand, split | #403 |
| POS-06 | Sale completed, with the receipt | #403 |
| POS-R1 | Paper: receipt on an 80 mm roll | #403 |
| POS-R2 | Paper: A4 invoice (the existing document) | #403 |
| POS-07 | Held sales | #403 |
| POS-08 | Sales of this counter: find, reprint, start a return | #406 |
| POS-09 | Return and exchange at the counter | #406 |
| POS-10 | Cash in and cash out of the drawer (dialog) | #406 |
| POS-11 | Close shift and the end-of-day cash report | #406 |
| POS-12 | POS settings: counters, ways to pay, receipt text, discount limit | #403 |

Plus four states that every screen shares: empty, loading, error, no connection.

---

## 4. Rules the design must respect

| Rule | Source | What it means at the counter |
|---|---|---|
| **Nothing is refunded automatically.** Staff check and approve every refund. | HANDOFF §0-dec24 "Refunds (owner)"; §0-dec24 "Refund rules for staff"; §0-dec24-merged "Returns" | A return at the counter ends in "Waiting for approval" unless the person signed in holds `refunds.create`. No screen pays money back by itself, and no exchange turns a difference into a refund without that approval. |
| **Cash is "ক্যাশ", never "নগদ".** The wallet is written "Nagad". | HANDOFF §0-dec24 "Bangla"; `docs/l10n/glossary.md` | The cash tile reads "Cash" in English and "ক্যাশ" in বাংলা; the others read bKash, Nagad and Card / কার্ড. |
| **Latin digits in Bangla.** `৳` directly before the number, lakh grouping, no decimals. | `docs/l10n/glossary.md` §1 rules 3–5 (owner decision) | `৳12,500`, `৳1,25,000`, dates as `27 ডিসেম্বর 2026`, on screen and on paper. The number pad on the payment screen shows Latin digits in both languages. |
| **Stock, record and activity entry are one transaction.** | HANDOFF §0-dec27 "Stock transfer and delivery received (#2018, #2019)" | "Complete sale" is one request. The screen shows either a completed sale or an unchanged cart, never half. A second press sends the same `sale_id`. |
| **Every stock write takes the stock lock.** | HANDOFF §0-night "Stock lock (issue 1622)" | A taken lock is the "try again in a moment" state, not an error page. |
| **Rights are checked on the server.** A hidden button is not a check. | HANDOFF §0b "Admin menu"; `apps/admin/src/lib/nav.ts`; issue #1 (answer of 3 Dec on restricted pages) | Every refusal has a designed state: who can do it, and how to ask them. |
| **Every staff action is in the activity log.** | `docs/admin-panel-spec.md` §5 item 2; HANDOFF §0-dec27 "Staff, rights and accounts" | Each screen spec lists what is written. The activity entry is written last (`lib/stock-transaction.ts`). |
| **Staff limited to a location work at that location only.** | HANDOFF §0-dec24-1590 | A counter belongs to one stock location. POS-01 lists only the counters of the person's own location. |
| **Only what is in stock is sold.** | HANDOFF §2; `docs/admin-panel-spec.md` §7 "Stock" | The cart cannot hold more pieces than the counter's location has. Stock elsewhere is shown, not sold from here. |
| **No VAT rate until the lead confirms one. All prices have their VAT in them.** | HANDOFF §0-dec27 "A VAT rate"; §0b "VAT line" | The receipt and the invoice show a VAT line only when a rate above 0 is set. The design has both versions. No screen has a field for a VAT rate. |
| **Business details come from settings.** No name, address, phone or legal id in a design or a template. | Agent rule 5; `lib/invoice/data.ts` | Receipt header and footer are placeholders filled from Business settings and POS settings. |
| **No client-specific code. Styles from tokens only.** | `docs/WORKFLOW.md` §2, §4 step 4, §7 | One design for both clients; it is drawn once with each client's palette. No hex or px value is given in this document. |
| **One installation per client.** No shop switcher. | ADR 0004; `docs/WORKFLOW.md` §2 | The only switch is the counter (and through it the showroom) inside one shop. |
| **Dropped by the owner on 27 Dec: reward points, gift vouchers, referral, newsletter sign-up, live chat, and dealer or wholesale mode.** | Issue #1, owner answers of 27 Dec 2026 | None of these appears: no points line on the cart or the receipt, no voucher as a way to pay, no "refer a friend" on the receipt, no newsletter tick box at the customer panel, no chat bubble, no dealer price or price level. |
| **Features that come after launch show no trace until they exist.** | Issue #1, owner answer of 27 Dec 2026 | The serial number field of #380 is drawn as a variant that is switched off until #380 exists. |
| **The repo is public.** | `docs/WORKFLOW.md` §5 | Sample data in the frames is invented: no real customer, staff name, phone, price or supplier. |
| **Never press Medusa's "Capture payment" for money nobody brought.** | `docs/staff-guide/01-orders.md` | The POS has one button that records money, and it asks for the amount received first. |

---

## 5. Questions for the owner

One answer each. The first option is the recommended one.

1. **Which hardware does the showroom have, or will it buy?**
   a. A computer or laptop with a normal browser, an 80 mm receipt printer with a driver, a cash drawer plugged into the printer, and a USB scanner that types like a keyboard (recommended; all the screens assume it).
   b. A tablet only, with a Bluetooth printer. The screens work at tablet width, but printing and the drawer must be tested with that exact printer.
   c. No receipt printer: A4 invoices on the office printer only.

2. **How often is the showroom without internet?**
   a. Rarely, for minutes. No offline sales; paper cash memo in an outage, entered afterwards (recommended).
   b. Often, or for hours. Then offline sales are designed as a separate, later piece of work, and the stock on the website can be wrong during an outage.

3. **How many counters?**
   a. One counter in one showroom now; the design allows more counters and more showrooms later with no change (recommended).
   b. Several counters from the first day.

4. **Who may give a discount at the counter?**
   a. Owner and Manager up to a limit set in settings; nobody below the shop's minimum margin; Sales / Showroom asks a Manager, who approves on the same screen with their own sign-in (recommended).
   b. Sales / Showroom too, up to a smaller limit.
   c. Nobody: the counter sells at the shop's price only, and offers are made as promotions.

5. **Who may take the money at the counter?**
   a. Every salesperson with the new right "Sell at the counter", inside a shift that is counted at the end (recommended). The right also lets them record that the goods were handed over. Today Sales / Showroom can do neither: only Owner, Manager and Accounts record money, and handing over needs `orders.fulfil` (Owner, Manager, Order manager, Warehouse).
   b. As today: the salesperson makes the sale, a Manager or Accounts records the money, and someone who may do so today records the handover.

6. **Do the website's offers count at the counter?**
   a. The same price as the website on that day, including flash deals and price lists; coupon codes can be typed at the counter (recommended: one price for a customer who looks at the phone in the showroom).
   b. Shop price only; web offers are for web orders.

7. **Which ways to pay does the counter take?**
   a. Cash, bKash, Nagad and card, the last three recorded by hand with the amount and a reference (recommended; each can be switched off in settings).
   b. Cash only.

8. **Is the customer's phone number needed?**
   a. Optional for every sale, asked for (not forced) when a product has a warranty (recommended).
   b. Required for every sale.

9. **Which paper does the customer get?**
   a. The 80 mm receipt for every sale; the A4 invoice when the customer asks (recommended).
   b. The A4 invoice for every sale.

10. **Do products carry a barcode that the scanner can read?**
    a. Use the manufacturer's barcode on the box where there is one, and search by name or SKU otherwise (recommended; no label printing in this work).
    b. The shop prints its own labels for every product. That is separate work ("barcode / label printers" in `docs/admin-panel-spec.md` §4).

11. **Connector #608 after this decision?**
    a. Close it: with our own POS there is nothing to connect (recommended).
    b. Keep it open for a client that already has a POS product.

12. **Who may take goods back or make an exchange at the counter?**
    a. As today: the Owner approves every counter return and exchange, on the same screen with their own sign-in or later from their own admin; other staff only prepare the request (recommended).
    b. A new right for Manager too: a Manager receives the goods and completes an exchange where no money goes back. Money back still needs the Owner's approval each time.

---

## 6. What could not be verified

- **Figma:** no access (#1609). The B · Modern look is taken only from `docs/admin-panel-spec.md` (floating icon rail, ⌘K command bar, soft cards), `docs/design/design-system.md` and the shell in `apps/admin`. Frame 142:2 and card 149:2674 were not opened.
- **Third-party POS products:** none was tried and no price was researched. Column C in §1.3 describes that kind of product in general; the stock risk comes from having two systems, whatever the product.
- **The showroom's hardware:** unknown (question 1). That the browser prints the receipt well in Bangla, that the printer's driver can open the drawer, and how wide the printable area of the roll is, depend on the model and must be tried on the real device.
- **Browser access to printers** (Web Serial, WebUSB): only looked up, not tested. Support differs by browser and changed during 2026 ([MDN, Web Serial API](https://developer.mozilla.org/docs/Web/API/Web_Serial_API)). The recommendation does not depend on it.
- **Medusa's admin as a home for a full-screen page:** not tested; §1.5 rests on how its extension pages are shown today.
- **Medusa's draft-order and order routes for a sale completed in one step:** the recipe names the Draft Order APIs, and this repo already uses them (#1934). Whether a paid, handed-over sale can be written in one transaction with Medusa's own workflows, or needs our own as the stock transfer did, is a question for the build's design.
- **Agilo starter:** README and repository data only; the app was not run. Its announced cash screen and store release were not found in the README of 27 Dec 2026.
- **VAT and tax devices:** no rate is set and the accountant's answer is open (HANDOFF §0-dec27). Whether the shops must use a tax authority's device or a fixed invoice form was not researched.
- **Barcodes in the data:** the fields exist; how many products have one was not counted.
- **Keyboard shortcuts** in `screens.md` are proposals; some keys belong to the browser on some systems and must be tried at build time.
- **New Bangla words** in `screens.md` §0.6 are proposals and need the localization specialist's review before they are drawn or built.

Sources read on 27 Dec 2026: [Medusa POS recipe](https://docs.medusajs.com/resources/recipes/pos) · [Medusa blog: Agilo POS starter](https://medusajs.com/blog/agilo-starter-pos/) · [Agilo/medusa-pos-starter README](https://github.com/Agilo/medusa-pos-starter) · [MDN: Web Serial API](https://developer.mozilla.org/docs/Web/API/Web_Serial_API).
