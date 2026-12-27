# Package Builder & Stock States: Product Spec

Figma file: https://www.figma.com/design/XlHxTqtXj2tf95Hhx6WPWV

- **TMEBD preview page:**
  - section "03 · Package Builder" (builders)
  - section "04 · Stock states" (stock)
- **Admin page:** B15 Builder rules, B16 Demand.

The Package Builder is TMEBD's main differentiator. We found no competitor in Bangladesh (Star Tech, Ryans, Tech Land) with a guided CCTV or security package builder.

## 1. Screens

| Area | Frames |
|---|---|
| Hub | P-01 (builder types and ready-made packages) |
| Quick quote | P-00 desktop (3 questions, spot picker, instant price); phones and Bangla use the same page (no separate frame, owner 27 Dec 2026) |
| CCTV builder, 7 steps | P-02a Place · P-02 Cameras · P-02b System · P-02c Recorder · P-03 Storage · P-02d Accessories & installation · P-04 Review & quotation |
| Security builder, 5 steps | P-05a Doors · P-05b Verification · P-05 Lock & hardware · P-05c Attendance · P-05d Review |
| Network / PC | P-06 Network · P-07 PC (template only: TMEBD has no CPU, motherboard or RAM stock) |
| Mobile / tablet | PM-01 Cameras step · PM-02 Package sheet · P-12 Tablet 834 |
| After the builder | P-09 Cart with grouped package · P-10 PDF quotation (A4) · P-11 Shared package link |
| Stock | S-01 card states · S-02 out-of-stock product page · S-03 request form · S-05 mobile · S-06 success, error, empty and loading states |
| Admin | B15 Builder rules · B16 Demand |

The prototype is wired: the hub leads into every builder, every step has Next/Back, and the builders lead to the cart, PDF quote and shared link.

## 2. Rules the builder must follow (acceptance criteria)

1. **Stock:**
   - It never picks an out-of-stock or incompatible part.
   - When it swaps a part, it says why.
   - Out-of-stock options are greyed out and can't be selected.
2. **Totals:**
   - Every total = the sum of the line items + installation, at today's ERP price.
   - The quote PDF shows the same total as the screen.
3. **CCTV compatibility:**
   - HD analog cameras go to an XVR/DVR; IP cameras go to an NVR (a hybrid XVR when the customer mixes both).
   - Channels: the cameras must fit the recorder's channels.
   - When every channel is used, suggest the next size up and show the price difference.
   - **HD analog over Cat6 needs one video balun pair per camera** (or use coax).
   - Each analog camera needs its own 12 V power. IP cameras need PoE ports and a PoE budget (≈ 7 W per camera + 20% spare).
   - The hard disk must fit the recorder's drive bays and maximum disk size.
4. **Storage:**
   - Recording days are shown as **estimates**, using the bitrate per resolution set in admin. The defaults (2MP = 2 Mbps, H.265) are listed in B15.
   - Motion recording is estimated at 3× longer than 24/7.
5. **Network:**
   - Count switch ports after subtracting cameras and uplinks; warn when nothing is spare.
   - Large areas get a Wi-Fi coverage warning.
6. **Security:**
   - The door type decides the lock and bracket.
   - Fail-safe locks show the backup-power advice.
   - An out-of-stock lock is "requested, not charged".
7. **Language and devices:**
   - Bangla and English everywhere in the builder.
   - Works on 360 px screens and wider.
   - The Quick quote reaches a complete package in 3 taps or fewer.
8. **Cart:**
   - A package is one group in the cart: edit it in the builder, or remove the whole package.
   - Stock is re-checked when the cart opens and again at checkout.
9. **Quotation:**
   - number, date, no price hold (owner, 27 Dec 2026): a quotation saved to an account can be accepted for 7 days, at the prices of the day it is accepted, company/BIN fields, terms, a QR code to the shared link
   - VAT "as applicable"
10. **EMI is an optional add-on.** EMI text appears only when the store has turned the EMI add-on on in Admin → Payments.

## 3. Stock states (TMEBD sells only what is in stock)

| State | Rule | Customer action |
|---|---|---|
| In stock | stock ≥ 4 | Add to cart |
| Low stock | 1–3 | "Only N left", Add to cart |
| Expected | 0 and a purchase order exists | "Expected ~date", Notify me (pre-order is an admin switch, off by default) |
| Out of stock | 0, no purchase order | Notify me, Request this product, similar products in stock |
| Discontinued | brand stopped the model | page stays live and links to the newer model |

**Listings:**
- out-of-stock items go to the end and are never hidden by default
- an "In stock only" filter is available
- no discount badge on out-of-stock items

**Alerts:**
- email + WhatsApp at launch
- SMS once the SMS gateway is connected

**When stock arrives:**
- notify people in the order they asked
- optional 24-hour hold for the first requesters
- create a call-back task for each quantity request

## 4. Success metrics (track from day one; set targets after the first month)

- builder started → package added to cart
- average order value of package orders vs single items
- share of orders that include installation
- PDF quotes downloaded and site surveys booked
- the step where people drop off
- quote → order within 7 days
- notify-me → purchase after restock

## 5. Scope (decided on 2 Dec 2026: the store launches first, then the builders phase by phase; every screen is designed now)

| Release | Contents |
|---|---|
| Launch | CCTV builder (Quick quote + ready-made packages + full steps), PDF quote, cart package, Notify me, similar products in stock |
| Phase 2 | Security builder, Request form + Demand board, shared link |
| Phase 3 | Network builder; PC builder only when PC parts are stocked |

The builder is a generic engine with rules per client. For other clients it is an **optional module**, which also makes it a good paid "Pro" add-on.

**Schedule impact:** about +3 sprints on the project plan (rules engine, product attributes, PDF).

## 6. Data work (critical path, owned by TMEBD staff)

- `data/tmebd/builder_attributes.csv` lists 363 core products. It is pre-filled where research allowed:
  - signal type
  - resolution
  - channels
  - PoE ports and budget
  - hard disk bays
  - IP rating
  - audio
  - lens
- 204 rows are marked `needs_check`.
- **Staff confirm or complete:**
  - every `needs_check` row
  - `max_hdd_tb` for recorders
  - PoE budget for switches
- **Stock (decided 2 Dec 2026):** there is no live ERP stock sync for now. Stock is entered and kept up to date in the store admin. The builder and the stock states use the store stock. The ERP's opening stock is unreliable (849 of 1,232 products show zero or negative stock but 416 of them sold in the last 12 months), so check counts before go-live.

## 7. Operations decisions needed before launch

1. ~~Installation pricing model~~ **Decided:** the price depends on package value, using bands set in Admin B15 (example: up to ৳15k → ৳1,500; ৳15–30k → ৳2,000; ৳30–60k → ৳3,500; ৳60k–1.2 lakh → ৳6,000; above that, a site survey quote), plus extra charges for outside Dhaka, height and conduit. **Decided (owner, 27 Dec 2026):** TMEBD confirms the installation price by phone, like Arvex (`builder.installationPricing: "phone"`), so it needs no band values; the bands stay for a client that wants them. The shop's own engineers do site surveys, arranged by phone. The installation day is agreed on the call after the order; checkout has no date step.
2. ~~Call-backs~~ **Decided (owner, 27 Dec 2026):** the admin handles call-back requests; the site promises no response time.
3. ~~Quote hold~~ **Decided (owner, 27 Dec 2026):** a quotation is not a price hold. It shows the prices of its day; the order takes the price of the day it is placed.
4. ~~Launch scope~~ **Decided:** the store launches on the current dates. Phase 2: CCTV builder + stock features. Phase 3: Security builder + Request form + Demand board. Phase 4: Network + PC builders. Everything is designed up front.
5. **Template:** should the builder be a paid module for other clients?
6. **Brand assets:** official logo files for bKash, Nagad, Rocket, SSLCOMMERZ, VISA/Mastercard/AMEX and the camera brands. The ones in the designs are placeholders.

## 8. Sample content in the designs (replace before launch)

The following are illustrations:
- ratings and review counts
- the Google rating (stars are greyed until the profile is connected)
- the price-history chart
- quotation and request numbers
- "people waiting" and Demand counts
- installation prices (example values)

Prices and the opening catalogue come from a one-time ERP import. Stock is managed in the store admin.
