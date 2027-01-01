# Project handoff: white-label tech store (TMEBD + Arvex)

**Last updated:** 1 Jan 2027. Read this first in any new session, then `docs/WORKFLOW.md`. Start with §0-dec31, then §0-dec30, §0-dec27 and §0-dec24; the older §0 sections hold rules that still apply, by date. What each release brought: `gh release view <tag>`.

## 0-dec31. New admin R1, prices and CI (31 Dec 2026)

**Released:** v0.42.0 (31 Dec). A release job that fails with GHCR "blob unknown to registry" on push is transient: re-run the failed job (it happened to the backend image of v0.42.0).

**New admin (`apps/admin`, epic 374, milestone "Admin R1")**
- **Hosting (#2308, PR 2321):** at `panel.<domain>`, public, with **no Cloudflare Access** (owner, 31 Dec). Runbook: `docs/runbooks/new-admin.md`. The Compose service `admin` is in the profile `admin` and stays off until the pilot (the owner plus 1–2 staff).
- **API pass-through:** the app calls `/admin/*` from its server only through the typed `ALLOWED` list in `apps/admin/src/lib/admin-api.ts`; a new backend route the new admin needs goes there first.
- **Product screen (#2313, PR 2323):** every card saves through one shared save queue in `product-screen.tsx`: one save at a time, each checked against the `updated_at` the previous save left.
- **Specs and details cards (#2316, PR 2346):** the new admin does not draw the Security builder's door fields; Save sends their values back unchanged. `DOOR_KEYS` (`apps/admin/src/lib/specs.ts`) mirrors the backend's `DOOR_ATTRIBUTES` (a test keeps them equal).
- **Price tiles (#2314, PR 2341):** switching call for price off is two requests (call for price off, then the price) until #2355.
- **R1 decisions (owner, 31 Dec):** English first (বাংলা later, #378). Adding new products and the bulk Prices & stock table (#2319) are in R1. Screens without a drawing follow the drawn B06/A04/A10 style. No two-factor yet (#2309, deferred until after the pilot). Stock work is paused: #2317 and #2335 are in "P4 · Admin growth". Price columns show `paid`, labelled "Price".

**Prices and products (backend)**
- **Shop price (#2311, PR 2326):** `POST /admin/variants/:id/shop-price {amount, remove_region?}` (`catalogue.edit` + `prices.edit`), at most 100,000,000 (`MAX_SHOP_PRICE`); it answers like `GET /admin/variants/:id/pricing`. It sets "Price BDT" and keeps every other price; refused while call for price is on. The Medusa admin's Price box (#2303) now saves through it too.
- **What customers pay (#2312, #2329):** `paid` = the region price "Price Bangladesh" when set, else "Price BDT" (`readShopPrice().paid`, `lib/shop-price.ts`). The products overview's price is `paid`; `variants=true` adds each variant's `paid` (`prices.view`, 403 without). There is an `in_stock` tab. A kit's `stock_total` counts only the locations the shop sells from.
- **Stale writes (#2325, PR 2327):** `POST /admin/products/:id` with `additional_data.expected_updated_at` answers 409 (with the current `updated_at`) when the product changed meanwhile; without it, it writes as before.
- **Widget zones (#2330, PR 2331):** a hunk in `patches/@medusajs__dashboard@2.25.5.patch` makes Medusa 2.25 respect `.before` zones again: a `.before` widget goes under its section's title card (the Price box under the product title). `.after` is unchanged. Re-check it on every Medusa upgrade.

**CI (PR 2345):** the backend integration suite runs in 12 shards, and the heavy jobs (still chosen by area) now start beside lint · typecheck · test · build. The required `backend integration tests` check is green after about 13 minutes.

## 0-dec30. Online payments tried in the sandboxes; checkout fixes (30 Dec 2026)

Nothing here is released: `main` is ahead of v0.39.0 by PRs 2262 (builder, 27 Dec), 2266, 2269, 2272 and 2273, plus docs. No migration in any of them. The gateways stay **off** at both shops.

**Merged**
- **Payment failed at checkout (#2265, PR 2266):** the failed state is clear and "Retry Payment" opens the gateway again.
- **bKash is slow to report (#2268, PR 2269):** after the shopper pays, bKash can need up to half a minute before it reports the payment. The return page now asks again by itself: every 5 seconds, no new question later than 40 seconds, then the "Check again" button. A refused execute is logged as `[payments] bkash: execute answered with an error (code …), reference …`. A bKash login without a readable answer is remembered for 60 seconds. Runbook: `docs/runbooks/online-payments.md`.
- **Return page wording (#2270 first item, PR 2273):** while the page asks, it shows only the spinner and plain text (`payChecking`, and after a first "not sure" answer `payCheckingLong`, which says not to pay again). The warning box, the phone number and the buttons come only when it has stopped asking.
- **Payment method tiles (#2267 part, PR 2272):** tiles fill the row (phone one per row, 1024 px up to two, 1440 px up to three, tablet unchanged). A logo uploaded in Admin → Settings → Business & legal → Payments replaces the icon; a wide logo gets up to 80 px. The layout was chosen without Figma (#1609): on phones Figma M40 (171:1258) draws two columns, compare when access is back. **No gateway logo files go into the repo**; the client uploads them (PNG or WebP, square about 120×120 or wide about 240×90, white background, under 50 KB).

**Tried in the sandboxes on 30 Dec (local demo, public sandbox keys; the first run is on #863 and #512, from before PR 2269; the runs on merged code and the fee results are only here)**
- **bKash, pass:** paid order placed without a press (twice on merged code); wallet without balance, blocked wallet and Cancel on bKash's page all come back to checkout with the cart kept and no order; refunds by hand and through bKash's API, partial twice and the amount above the rest refused; Refund Status shows them Completed.
- **Customer fee (#494), pass:** 1.85% for bKash and 2.5% for SSLCOMMERZ on items + delivery, rounded up to a whole taka, never on cash or showroom; bKash's page showed the total with the fee; the fee is refunded with the rest.
- **SSLCOMMERZ, pass locally:** paid, failed, cancelled and risk payments, and refunds through the API. **Not tried:** the IPN with the browser closed (needs staging, a public address), refunds seen in the merchant panel, the expired page, refund by hand, min/max.
- **bKash sandbox facts:** token at `/auth/grant-token`; execute on a payment that was not approved answers 2056, a repeated execute 2117; the query right after execute can answer 2033; the sandbox sometimes answers 9999 "System Error", and for one payment it kept doing so for hours (the shopper then stays on "not sure" and the payment check takes over). A completed query carries our reference in `merchantInvoice` (not `merchantInvoiceNumber`); this answers the open point in §0-dec27 for the sandbox, to be confirmed with the client's keys.
- Other public bKash sandbox key sets are refused for tokenised checkout. The demo page `merchantdemo.sandbox.bka.sh` is the old pop-up product, not ours.

**Owner decisions, 30 Dec**
- The owner gets each client's own bKash and SSLCOMMERZ merchant accounts later; until then we finish our side.
- Order numbers must not skip, and the order and the invoice keep one number (#2271; the lead's choice, the owner said to go with it). Needs a DB design review before any code.

**Open**
- **#2267:** failed-payment card against Figma F-19, "cancelled" told apart from "failed", the old amount on a changed cart; a logo that fails to load leaves an empty box (no fallback to the icon); the browser test covers one tile per group only.
- **#2270:** the first wait (before any answer) does not say "do not pay again"; the shared limit on the status check; stop when the cart's payment changes; log noise; the browser test for leaving the page.
- **#2271:** not started.
- `docs/runbooks/payments-go-live.md`: tick what the sandbox runs above proved, when the same runs pass on staging with the client's keys.

**Local computer**
- The demo (`.claude/worktrees/demo`, ports 9200 and 3200, database `demo_store`) runs `main` of 30 Dec with bKash and SSLCOMMERZ in sandbox mode, fees 1.85% and 2.5%, bKash refunds through the API on. Test orders up to #36.
- A leftover `jest` run and 20 old `caddy-*-test` containers with their 12 networks were removed (owner's yes). The Caddy test file that failed locally with "no free network address pool" was not run again.

## 0-dec27. State, order of work and new rules (27 Dec 2026, evening)

**Live and released**
- **Arvex:** the owner deployed on 27 Dec: first v0.37.0 (Medusa 2.25.5), then the next update. **v0.38.0 and v0.39.0 are both released; check which one runs** (`cat /srv/arvex-prod/current-release`) before you plan the next step.
- **v0.38.0:** cash and parcel handling for staff, repair of half-finished paid orders, staff guide. No migration. **v0.39.0** adds the payment check (#521) with one new table, `payment_check`.
- **TMEBD** is not live and has no server yet (#96). The planned day, 10 Dec, has passed; the owner sets a new one.
- bKash, Nagad and SSLCOMMERZ are built and **off** at both shops. Courier APIs, the CMS and the Security builder are off too.

**Work goes on.** The owner lifted the pause of 27 Dec the same night. Helper agents run on Opus, never on Fable (owner, 27 Dec).

**Owner's answers of 27 Dec (issue 1; one question is left there, the import-brand questions for Arvex)**
- **Dropped for good:** reward and loyalty points, gift vouchers, refer a friend, newsletter signup, live chat, and a dealer or wholesale mode for Arvex. Where Figma draws one, the shop leaves it out. The `dealerMode` flag is still in the client schema, off for both shops.
- **After launch, as planned:** B2B quotations and accounts, warranty and service claims, notifications centre, passkey, two-step verification and active sessions, order bump.
- **Builder:** TMEBD confirms the installation price by phone, like Arvex (preset in `client.json`, PR 2262; a setting saved before that still wins, so check Admin → Builder rules on an installation that was seeded earlier). The installation day is agreed on the call after the order; checkout has no date step. The shop's engineers do site surveys; the admin handles call-backs, with no response time promised. A quotation is not a price hold: it can be accepted for 7 days and is priced again then. No PM-03 frame.
- **POS (#400):** the owner wants the screens designed now; the build stays after launch. Recommendation (build on Medusa in our own admin, online only) and 14 screen specs are in `docs/pos/`. Open: the owner's answers to the 12 questions in `docs/pos/README.md` §5, then the Figma frames.

**Next, in this order**
1. **Postgres 18 (#2042):** reviewed and green, held on purpose. Merge it alone, only when v0.39.0 is live and the owner agrees: a shop's data has to be moved with its own script, so it must not slip into a normal update. Once opened with 18 the shop does not go back to 17 by itself.
2. **Meilisearch 1.60:** after that, also alone (local branch `feat/1723-meilisearch-1.60`).
3. **What TMEBD needs to open:** milestone "TMEBD launch", and the list below.
4. **What the gateways still need**, see below.

**Releases:** one session only makes tags. The tag starts `release.yml`; the owner's deploy session installs it with a written text (look, install, check, go back). Never move a tag.

**Before you switch something on** (replaces the older lists)
- **Any online gateway:** v0.39.0 live; the rest of #2119, #1977 and #2233; the lead's private list; then `docs/runbooks/payments-go-live.md` and #863 with the client's keys: one sandbox payment per gateway, and for bKash the exact name and value of the invoice field.
- **A courier's API:** #1925, the lead's private list, then `docs/runbooks/couriers-go-live.md`.
- **CMS:** the rest of #2028, #292 and a trial on staging with the real bucket; an own `CMS_REVALIDATE_SECRET` per installation.
- **Security builder:** its storefront pages, the owner's answers about doors and #1988; then `docs/runbooks/security-builder.md`.
- **A VAT rate:** enter none until the lead confirms it. VAT on top of prices stays refused while a rate is set.
- **New admin (`apps/admin`, #375, #376):** its hosting exists (#2308, `panel.<domain>`, Compose profile `admin`) and stays off until the trial starts (#384). Trial steps and the check before everyone moves: `docs/runbooks/new-admin.md`; staff guide: `docs/staff-guide/13-new-admin.md`.
- **Before TMEBD opens:** the server; the `age` step in the runbooks checked with the version installed there; the bucket's CORS tried; the default promises confirmed by the owner; then the catalogue load and **once** `import-page-content`.
- **Product import on a live shop:** still not allowed, until the owner and the lead lift it together.
- **Unchanged:** review request emails (#1760), `EDGE_STALE_PAGES` (`docs/runbooks/cache-purge.md`), the Google product feed (after the stock count).

**Payments**
- **The payment check (#521, `docs/architecture/payment-check.md`)** asks the gateway about every payment that was started, places the order when the money came and the order is missing, and tells staff the rest. It never refunds.
- **One open payment per cart, always for its total (#1999).** Everything that starts, changes, cancels or completes takes the cart's turn (`inTurn`, never nested). Order of locks: turn → cart → refund → order. A failed payment is opened again only through `reopenInTurn`.
- **Unsettled payments** (Order queue): what the shop can't settle by itself. The list records what staff did; it never sends money.

**Cash on delivery (`docs/architecture/cod-open-payment.md`)**
- After an edit, return, claim, exchange or credit line, a cash order has one open payment of the right amount. If the total went down after the parcel left, staff say what the customer paid. Lower amounts stay on Orders → Cash on delivery.
- Before its delivery a cash order takes money only as an advance that staff record; Medusa's own buttons are refused. An order that ever had a cash payment is a cash order.
- Only a parcel that came back or got lost can be closed as such; the next parcel then collects the amount.

**Staff, rights and accounts**
- **Default rights (#2032):** changing a default role needs a step file in `apps/backend/src/migration-scripts`; the deploy prints `[roles]`.
- **Support access (#291):** our support account (Developer role) works only while the Owner gives it access in Settings → Roles & staff, for 1, 24 or 72 hours, with a reason and up to three extra rights. Never refunds or staff management. Page changes in the CMS are not in the activity log yet (#292).
- **Sign-in log (#1922):** Settings → Sign-in log, Owner only, kept 180 days.
- **Account deletion is a request (#223):** the customer asks in Profile & Security; the Owner erases with the personal-data tool. Open orders, unsettled money and refunds refuse the erase. Runbook: `personal-data-requests.md`.
- **Unfinished sign-ups (#2164):** a phone login without a customer account is deleted after a day (`jobs/prune-unfinished-signups.ts`); `POST /store/customers` has a limit per login and per address. Sign-up refuses an email in use (409 `email_in_use`).

**Catalogue, stock and content**
- **Stock transfer and delivery received (#2018, #2019):** stock, record and activity entry are one database transaction (`lib/stock-transaction.ts`). `POST /admin/stock-transfers` needs `transfer_id`; the same one again moves nothing.
- **Purchase orders (#423):** module `purchase-order`, draft → sent → confirmed; receiving and closing come with #430. Costs need `cost.view`. It does not touch `expected_restock`, which alone gives the storefront's expected date.
- **Search (#2105):** writes run beside the event queue; a product refused 7 times gives one `[jobs] ALERT` email. SKU and Bangla spellings find products (#2131).
- **Images and PDFs (#1992):** a new field that stores a file's address goes into `lib/media-places.ts`, or the file counts as unused. A logo in a kept theme version (last 20) can't be deleted until that version drops off.
- **CMS bucket (#2170):** only for the CMS; files that no image uses are deleted a day after they are first named in the log.
- **TMEBD category intros (#553)** are in `clients/tmebd/import/page-content.json`. Guides and comparisons wait for the CMS.

**Quotations and emails**
- **Share links (#1786):** each quotation has its own link, for Security packages too; staff withdraw it or make a new one under Demand → Quotations. Quotations from before that can share one. The end period is `quotations.link_days`, off by default.
- **"Order changed" email (#2089):** one per confirmed order edit, only with "notify customer" on, with a switch under Settings → Notifications. "Mark as delivered" follows "notify customer" too. Emails for returns, exchanges and claims are designed, not built (#2092).
- **Meta Pixel (#1692):** behind its own cookie consent.

**Waiting for the owner**
- TMEBD: server (#96), domain and business email (#85), legal details (#86), brand logos (#90), showroom parking and staff names, stock count, new opening day.
- Results of the last deploys: the checks in the deploy text, and whether both Turnstile keys are active, and whether the repair in `docs/runbooks/products-without-shipping-profile.md` was run once at Arvex.
- Two optional GitHub secrets, `NEXT_ACTIONS_KEY_TMEBD` and `NEXT_ACTIONS_KEY_ARVEX` (steps in PR #1878): without them open tabs load again once after each deploy.
- The accountant's VAT rate; the wording and facts for door products; one real courier payout statement (#499, stays on the owner's computer); Figma access (#1609).
- POS: the 12 questions in `docs/pos/README.md` §5 (#400). Quotation PDF: it prints "Valid until", the account page "Accept by"; reword the PDF or leave it.

## 0-dec24. Decisions and rules (24 Dec 2026, evening)

**Decisions that hold**
- **Refunds (owner):** nothing is refunded automatically, at any gateway. Staff check and approve every refund; "Send approved refunds through …" only decides who sends the money, and stays off.
- **Delivery (owner):** the shop's own people and couriers booked by hand. Courier APIs stay off.
- **Packed, unpaid pickup orders (owner):** never cancelled by themselves; staff decide.
- **Returns at TMEBD (owner):** a customer can ask within 7 days after delivery. Set "Replacement period (days)" at set-up and make the policy page say the same.
- **Deleting an account (owner):** the customer sends a request and staff check open orders, returns and warranty first (#223). No delete-at-once button.
- **Contact email on arvexit.com (owner):** right as it is; don't ask again.
- **Security builder (owner):** the six safety sentences in `builder-security-texts.ts` are approved word for word. That is not an approval of looser rules: a fire or escape door always goes to an engineer.
- **Connection cards** for email, payments, couriers and Cloudflare Access can be changed by the Owner only (#1756, #1767).
- **Cash from a courier:** an order is recorded in full when the difference is exactly the charge on the courier's statement; otherwise staff first find out why (#499).
- **Bangla:** cash is "ক্যাশ", never "নগদ", which reads as the wallet Nagad; analog HD is "HD অ্যানালগ" (`docs/l10n/glossary.md`).

**Rules for code**
- **`canHoldCash(order, f)`** (`lib/courier-api/booking.ts`) is the one place that decides which parcels can have the order's cash. It needs the whole order: next to something to deliver, a part packed without delivery never has it. Labels and booking ask `parcelCod`; don't repeat the rule.
- **Shipping profile:** Medusa counts a product without one as "without delivery", so "no parcel needs delivery" does not mean "nothing to send". Code that creates products must leave them with the shop's profile (#1866).
- **Own delivery** (#483, #492): `metadata.courier` = `own_delivery`; who carries it is in `metadata.carried_by`, for staff only, never in a store answer, an email or on the label. On **Orders → Shipments** it has its own filter and its own cash line: never add it to what couriers owe.
- **Refund rules for staff** are one list, in this order: the entry `/admin/payments/:id/refund` in `api/middlewares.ts` (right, one at a time, order lock, no open change, no cancelled order, approval last). A new refund rule goes there, not into a gateway.
- **`settlePaymentFirst`** (`lib/cart-session.ts` in the storefront, #1867): every new way to fill a cart must call it, so that a cart with a payment is settled before it changes.
- **Door products:** safety words in texts are checked by one list, `safety-wording.ts` (#1874, in the admin #1881). Never derive "opens in a power cut" from a text.
- **Cache purge** (#1823): at most 5 calls a minute to Cloudflare; always through `lib/cloudflare-purge.ts`, never from new code.

**Open milestones:** TMEBD launch, S5 (payments, couriers, orders) and S8 (hardening and launch) come first; then P4 admin growth and P3 other builders. Numbers: `python3 tools/status/status.py`.

## 0-dec24-merged. How the parts merged on 23–24 Dec work (details in the linked documents)

**Orders, parcels, returns**
- **Status emails (#508):** Out for delivery, Order delivered and Delivery attempt failed, once per parcel and status, on by default, each with a switch under Settings → Notifications. None for a store pickup.
- **Review request email (#559):** off until staff switch it on; hourly job, 3 days after delivery (1–30), accounts only, never for old orders. The link ends in `#write-review`, which the product page does not open yet. Every one carries a stop link; customers can also stop them in their account, and staff can record it (#1738).
- **Returns (#230, #346):** a signed-in customer can ask for a return within "Replacement period (days)" (Business settings; empty = not offered). Staff get an email, receive the goods and refund or exchange; nothing is refunded automatically. The customer sees a text per return state (`returnStates` in `lib/order-return.ts`, `docs/architecture/tracking-feed.md`). Return reasons are seeded. The form's Figma check is pending (#1609).
- **Exchange and phone orders with Medusa's own screens (#346, #348):** an exchange reserves the replacement only when it has an outbound delivery method. Staff choose on the draft how the customer pays (cash on delivery or pay at showroom, #1934); the conversion is refused without it and opens that one payment, as for a shop order. Tested over the admin API, not yet clicked through on staging.
- **Pickup hold (#524):** built, off for both clients (`payments.pickup_hold_hours` empty). When on, unpaid and unpacked pickup orders are cancelled after that many hours, counted from the switch-on for older orders. An expiry that is undone leaves the order payable (#1790).
- **Cash of a parcel (#1744, #1750, #1873):** the first packed parcel still in the order that can hold cash collects all of it, the others 0; the amount is saved when the parcel is booked or shipped. Read it only through `parcelCod`, with the order passed through `withCashAnswers` first (without it the answer is too often `null`); `null` = staff must check.
- **Labels (#495):** Order queue → Print labels, 100 × 150 mm or four on A4, at most 50 orders. **Packing (#1779)** uses the location that holds the order's reservations; a set reserved at two locations is first moved to one (steps in PR #1812). Cancels are refused while an order change is open (#1751).

**Catalogue and stock**
- **Bangla product text (#303):** `title_bn`, `description_bn`, `warranty_text(_bn)` and `content_status` are our own metadata keys, plain text only; each falls back to English on its own. Changing a description without a status resets the status, except in a CSV import.
- **Stock count (#1726)** applies in parts of 50; rows not applied are listed.
- **Expected stock** lives only in `expected_restock`; Medusa's `incoming_quantity` stays unused until purchase orders (#417).
- **CSV import (#1316):** `src/workflows/hooks/product-import-metadata.ts` wraps Medusa's `CSVNormalizer.prototype.proccess` (their spelling). If an upgrade renames it, typecheck and `discontinued-successor-import.spec.ts` fail: move the wrap.
- **Product metadata in `/store` answers** passes `publicProductMetadata` (`lib/product-privacy.ts`); a new internal key goes into `PRIVATE_KEYS` there.
- **Text limits (#304)** count visible characters: `charCount` / `lengthCheck` in `packages/clients/src/content-rules.ts`, the same in admin, server and storefront.
- **TMEBD copy drafts (#76, #77):** 40 drafts in `clients/tmebd/import/copy-drafts.csv`, none approved; no import reads the sheet. `copy-approve` writes approved rows (README there). Open: staff approval, the owner's decision on `ownCopy` (products without an approved row become noindex), distributor datasheets for Hikvision.

**Reviews and customers**
- **Moderation (#326):** status `hidden` can be undone, Delete is final. Hide needs `reviews.moderate`, Delete also `content.publish`, the block list also `customers.view`. Block before deleting: a block is made from one of the customer's items.
- **Questions (#327):** "Answer as" the shop or the staff member's own name, and "Show in product FAQ" (`FAQPage` data from the same rows). A staff name stays public after the person leaves: search it under Reviews & questions and choose "The shop".
- **Public names** always go through `publicStaffName` (null = the shop's name) and `publicCustomerName` (hidden = Customer / ক্রেতা), both in `@technova/clients`.
- **Confirmed email (#1588):** quote emails and account alerts go only to a confirmed address; guest alerts are not gated.

**Package Builder**
- **Installation in the cart (#592, lead):** shown as "Paid at installation. Not part of this order.", never charged; only while it equals the PDF's amount (`packageInstallations`). Charging it is an owner decision.
- **Catalogue in memory (#1582):** a new write that changes a part (price, stock, attribute, cost, status) outside `search-sync`, `syncSearchProducts` and `reindexSearch` must call `catalogueChanged()`, or the builder shows it up to 10 minutes late. Cart and checkout always re-price.
- **Shared links** unused for 12 months are deleted nightly, unless a quotation or a saved package uses them (#1589).
- **Security builder (#606):** settings, rules and API are merged, behind `security_builder` (off); no storefront page yet. A fire or escape door always ends in "Ask an engineer".

**CMS, home page, operations**
- **Home hero rules (#139):** audience per slide and an A/B version of the first slide. The cached page is the same for everyone and `HeroRules` picks in the browser, only after cookie consent. Rules: `packages/clients/src/hero-rules.ts`. Hero A only; no automatic winner.
- **CMS (#580, #586):** scheduled publish, "Bangla" flag, and accounts can be switched off (CMS and Medusa accounts separately until #292). A publish signals the shop through Caddy's internal port 8081 with `CMS_REVALIDATE_SECRET`; times and checks in `docs/runbooks/cache-purge.md`. Before rolling back to a release from before #1688, read "Switched-off CMS accounts" in `docs/runbooks/rollback.md`.
- **Events (#25):** a failed subscriber is tried 5 times, so every subscriber must be safe to run twice (`apps/backend/README.md`). The last failure is logged as `[jobs] ALERT`. Scheduled jobs are not retried.
- **Disk alert (#31):** `disk-alert.sh`; a server installed before 24 Dec needs its cron line by hand (`docs/runbooks/monitoring.md`). The test on a server is open.
- **Edge cache (#1098):** `EDGE_STALE_PAGES` is off by default; a page is then at most about 6 minutes old. Dated price lists, filters and flash deals do not purge the edge.
- **SQL over Medusa's tables** needs `deleted_at is null` on every joined table, or its indexes are not used (#1637).

## 0-dec24-1590. RBAC: what a second stock location changes for location-scoped staff (issue 1590, 24 Dec 2026)

Lead decision (b), the owner may overrule; nothing changes while a client has one location. Once a second location is linked to a sales channel, staff limited to a location (default Sales / Showroom) **can no longer confirm an order edit, claim or exchange** that touches another location (any location of the order's sales channel, or one holding the order's reservation): 403 and a `stock.location_denied` audit row, fails closed (issue 1548). **Draft-order conversion and order / claim / exchange cancel stay allowed** for roles with their usual keys (`orders.create`, `orders.edit`, `refunds.create`), whatever the location: they only create or release reservations, never change stocked quantity, and a limit would stop showroom staff converting phone orders. Rules and comments: `apps/backend/src/lib/rbac/route-table.ts`; tests: `integration-tests/http/location-scope-orders.spec.ts`.

## 0-dec24-569. Builder insights: our own anonymous counter and the panel (issue 569, 24 Dec 2026)

- **Owner decision (23 Dec):** builds started and step drop-off are counted by the shop itself, not read from the GA4 Data API. Table `builder_metric` (module `builder-metrics`): one count per Bangladesh day, builder and event, from a fixed list (`cctv`: `start`, `step_2` … `step_7`, `quote_pdf`; `quick_quote`: `start`, `complete`; the list is in `apps/backend/src/lib/builder/insights.ts` and `apps/storefront/src/lib/builder/metrics.ts`, keep them the same). No visitor id, IP, cookie or browser storage, so it does **not** wait for analytics consent (privacy data map, section 8).
- **Ping:** the builder calls `countBuilder()` (`components/analytics/builder-metrics.ts`) at the same moments as the GA4 events, once per page load and event (memory only: a reload counts again, so the numbers are page views, not people). Browser → `POST /api/builder/metrics` (storefront, always 204) → internal `POST /store/builder/metrics` (60 a minute per IP; closed on the public API host in the Caddyfile). Counts nothing while the builder is switched off.
- **Panel:** Admin → Builder rules → **Builder insights** (`GET /admin/builder/insights?from&to`, `settings.view` or `builder.edit`, default last 30 days, at most a year). Funnel per step with the **drop-off step** (the step that lost the most page views before the next one; `funnel()` in `lib/builder/insights.ts`). From existing tables: packages added to cart and orders with a package (line `metadata.package`), average order of package orders against the others, orders with installation (`metadata.package.install` is `band`, `survey` or `phone`), quotations and quote → order within 7 days (through the cart a quotation was accepted into), site surveys and engineer requests, saved packages, shared links, and notify-me → purchase. Cancelled and draft orders are left out.
- **Limits to know:** PDF quotes of guests are not stored, so "PDF quotes downloaded" is the counter (`quote_pdf`, once per page load); notify-me → purchase follows signed-in customers only (same account and product, ordered after the email): alerts sent to guests are shown as a number that cannot be followed. A shared link opened on a later step can make a later step count more than an earlier one: shown as 0 lost and 100%.
- **Since #1637:** the order figures need `orders.view`. The storefront counts a ping only when it is JSON from our own pages (`sameOriginJson`), so a test client must send both headers.
- **Deploy:** one additive migration (`builder_metric`), run by the usual `medusa db:migrate`; `infra/caddy/Caddyfile` changed (reload Caddy on the server); storefront and backend go out together.

## 0-dec24-330. Home hero: a slide can follow a product's stock (issue 330, 24 Dec 2026)

- **Not Payload.** The hero slides are still the `home_banners` setting (Admin → Home banners, #1230); #329's Payload collection is not built. Status (Shown switch), schedule, EN/বাংলা and "a save shows within a minute" were already there. #330 adds only the stock rule on that store.
- **Linked product:** a hero slide may name one product by handle (`product`, optional; the save refuses a handle that is not a published product in the shop's sales channel). The slide is left out while that product is out of stock, unpublished or redirected to a successor; the next saved slide moves up (the rule runs before the cut to four). With none left the home page shows its own "whole shop" slide, as when every slide is switched off: never an empty hero, never client.json's slides.
- **Cache:** the home page stays static (ISR). The linked products' stock is one cached Store API read tagged `listing`, made only when a slide has a product; every stock change already revalidates `listing` and purges `/` at the edge (#737), a save revalidates `settings`. If stock cannot be read, every slide stays and that render is not cached.
- **Not built:** area restriction. Audience and A/B version came with #139 (§0-dec24).

## 0-dec23-566. Builder rules screen (B15): tabs, Test a build, builder.edit (issue 566, 23 Dec 2026)

- Admin → Builder rules now has **CCTV** and **Installation prices** tabs (storage table with GB/day, fixed recorder rules shown as "Always on", cable and PoE, accessories; bands as ranges, extras, a live **preview** of three sample packages priced by the engine with the unsaved values, the "Example values" note, site survey), a **Guards** panel (margin guard from Settings → Business & legal → Pricing; the rest are engine rules, shown not toggled) and **Test a build** (drawer: answers → `POST /admin/builder/cctv/run`, the real engine on today's catalogue with the screen's rules; saves nothing).
- **New permission `builder.edit`** (Owner and Developer, the holders of `settings.edit`): saving the `builder` setting needs it; reading and Test a build need `settings.view` or `builder.edit`. Default roles get it when the seed runs (`pnpm seed`, idempotent); until then only the Owner can save (the Owner passes every check).
- A save revalidates the storefront tag `builder` and purges `/` and `/package-builder` (ready-made package prices). Stored quotations keep their lines and totals; saved packages are re-priced live (owner, 15 Dec).
- Not built: Security/Network/PC tabs (builders do not exist), staff-defined ready-made packages (no data model; the hub's presets are in `apps/storefront/src/lib/builder/packages.ts`), Figma's "fixed price per device" and "always survey" pricing methods and per-builder "Applies to" (CCTV only), Builder insights (#569).

## 0-dec19-access. The admin can run without Cloudflare Access (owner decision, 19 Dec 2026)

`ADMIN_ACCESS` in the server env file, default `on`. Before setting it to `off`, follow the order and the owner checklist in `docs/runbooks/cloudflare-access.md` ("Turning Access off"): the deploy refuses `off` until its conditions are met, and the sign-in limits are listed there. Any other value keeps Access. **The CMS (`/cms`) stays behind Access in every mode.** A locked staff account: `infra/scripts/clear-staff-lock.sh <env-dir> <email>`. The staff sync (#1416) keeps the **Shop staff** group up to date in both modes; keep `CF_ACCESS_*` in the env file.

## 0-dec19. CMS info and policy pages (#530, #250) — merged, not used by the shop

The shop container stays off the CMS: compose sets `PAYLOAD_ENABLED=on` only on `storefront-cms`. Live policy text stays the Markdown files until the owner sets `PAYLOAD_ENABLED` on the shop. Do not put the shop on the `cms` Docker network.

- **Pages collection** (`pages`): the 17 info and policy slugs (terms, privacy, returns, refund, warranty, delivery, payment-terms, emi-terms, reward-points, cookie-policy, about, contact, corporate-sales, how-to-buy, faq, help, track-order). EN + বাংলা, draft/published, SEO, and layout blocks `inShort` and `section` (F-45 "In short" box and numbered sections, #250). A slug outside that list is refused in `beforeValidate` (draft saves skip field `validate`).
- **Seed:** `onInit` creates one **draft** per missing slug from this client's Markdown. `PAYLOAD_SEED_PAGES=off` skips it. An existing slug is never overwritten. A page with no file gets an English title and an empty Bangla field.
- **Storefront:** a published page is what the shop shows. No CMS document, the CMS off, or a failed read falls back to Markdown. A draft 404s (including when Markdown exists), except track-order, which keeps the lookup form. Cache tag `cms:pages`, `revalidate` 600. With the CMS and the shop in different containers, the CMS signals the shop (#586); if that fails, a publish shows on the next 10-minute ISR.
- **Migration:** `20261219_073030_pages`. `push` stays false. The JSON next to it is the Drizzle snapshot the next `migrate:create` diffs against.
- **Menus global** (`menus`, migration `20261219_074921_menus`, branch `feat/533-cms-menus`, stacked on the pages branch): mega menu and footer columns, EN + বাংলা labels, a target of category, brand, page, or an internal path. Publishing is refused when a link would 404; a draft save shows the problem under "Link warnings" instead (migration `20261219_082408_menu_link_warnings`). A page link follows the shop rule: a never-published page still has its Markdown file. The CMS container cannot reach Medusa, so a category or brand link is refused there until the catalogue answers. The shop uses a published menu; otherwise it keeps the generated one. A draft is not public. Cache tag `cms:menus`, same 10-minute ISR rule as pages; refreshed on publish or unpublish only, never on a draft autosave.
- Do not close #851 (only the #250 boxes are in the pages PR) or epic #513.
- **Admin theme (#589, branch `feat/589-payload-admin-theme`):** the CMS admin uses the client's default palette (tokens build `dist/payload-admin/<palette>.css`: brand primary buttons, focus ring, light + dark), Inter + Hind Siliguri, the client's logo on the login screen, logo D in the nav, its favicon and the title "… · <name> CMS". Built-in logos only (the CMS container cannot read Medusa's uploaded logos or the published palette). After changing `admin.components`, run `pnpm payload generate:importmap`.

## 0-dec19. Contact tickets, FAQ search (19 Dec 2026, #851)

Merged (PR #1473). Policy template #250 is still open, so #851 stays open.

- `POST /store/contact` stores a `contact_ticket` before it emails. The number is `C-YYYY-NNNNN` (year in Asia/Dhaka). The visitor sees it even when the email cannot be sent. `503` only when the row or the file cannot be saved. A filled honeypot stores nothing. There is no public lookup.
- One optional file, 5 MB, PNG / JPEG / WebP / PDF, private bucket. Staff download needs `demand.view` and `customers.view`; the backend streams it as a download (`no-store`, no referrer) and audits `demand.ticket.file_download`. A post with a file is limited to 5 per IP per hour (Turnstile must be on in production).
- Admin → Demand → Tickets: list, status, staff note (`demand.edit`, audited). Without `customers.view` the personal fields are left out.
- Erased 24 months after closing by the daily job `erase-old-contact-tickets` (constant `CONTACT_TICKET_RETENTION_MONTHS`; owner may change it), or earlier by an erase matched by that email or phone. The private file is deleted either way. The inbox copy is still deleted by hand (`docs/privacy-data-map.md`).
- Builder leads (issue 1585): closed leads are erased by the same job and period; `POST /store/builder/leads` allows 5 per mobile per day on top of 3 per hour; an erase matches a customer phone saved as +880… to rows stored as 01….
- Help search filters the FAQ in the browser. A topic card for a feature that is off (package builder, EMI, notify me, request this product) is hidden. About uses the same Organization JSON-LD as the home page.

## 0-dec19. Notification templates (#368)

**Desktop header search width (owner report, 19 Dec).** The category select has a fixed width (80 px below xl, 112 px from xl; long names end in "…", full name in its title) and never grows with the picked category; the search field keeps ≥ 240 px from xl (146 px below) and its placeholder ends in "…". Below xl the header gaps tighten and Account shows its icon only (v2 and V1). The v2 Package Builder button is icon-only (named, tooltip) below the new `2xl` breakpoint (1536 px, `packages/tokens` `BREAKPOINT`). Arvex's built-in logo is now option **B "Stacked compact"** (Figma Logo set 72:876/72:889; header, phone header, footer, checkout, OG and JSON-LD), like TMEBD's stacked E. The logo slot is as wide as the logo (owner, 19 Dec; was a fixed 200 px). The header row still follows `max-w-page` (content 1200 → 1440 px, issue 870); Figma has no frame wider than 1440, and the owner kept it aligned with the page (no full-bleed, 19 Dec). Test: `theme.spec.ts` "header search takes the free width".

Settings → Notifications edits the `notifications` shop setting (no migration, no new module). Each event has email, SMS and push: on/off, subject (email) and a body in English and বাংলা. Variables are an allow-list (`{customer_name}`, `{order_no}`, …); an unknown name is a 400. Nothing saved, or an enabled email with a blank subject and body in that language, keeps today's built-in email. Email off sends nothing. SMS and push have no provider: an enabled template is logged and not delivered. HTML is escaped, including the template text. `GET`/`POST /admin/settings/notifications` need `settings.view` / `settings.edit` and a save is audited `settings.notifications.update`. The value is not on the store API.

## 0-dec18-afternoon. Builder, SEO, staff sync, returns policy, wiki (18–23 Dec 2026)

- **#1404 builder** (owner review of the live builder; issues #1405–#1409):
  - a place sets the starting cameras (home 4, shop 4, office 8, factory/warehouse 16; a count the customer changed is kept);
  - steps 1–2 show "Starting package (sample)" with Next instead of Add to cart;
  - the recording estimate shows once; passing checks fold;
  - recorder filters: channels and brand chips, best 8 + Show all;
  - **untagged disks count as recorder disks** (only memory cards and `hdd_surveillance: false` are disabled).
- **#1413 product JSON-LD** (#1410, Search Console "Merchant listings"):
  - Offer `shippingDetails` to BD at the outside-Dhaka fee, free over the free-delivery total, no delivery time;
  - `hasMerchantReturnPolicy` from admin Support "Replacement period (days)": a finite window, or `MerchantReturnNotPermitted` when empty.
- **#1414 returns policy (owner, "like Star Tech")**: faulty on arrival is replaced if reported **within 24 h of delivery** with an **unbroken unboxing video**, box intact, checked at the showroom; no change-of-mind returns; software never; refunds only when not replaceable, 3–10 working days. Applies to Arvex warranty/FAQ/terms in EN and BN (Latin digits). **Live setting: Replacement period = 1** (set 18 Dec), so JSON-LD now shows a 1-day window.
- **#1395 SEO Center A09 screen**, and **#1397 Search Console metrics**: the lead reworked it to a read-only service account (JSON key in the encrypted connector, `webmasters.readonly`, JWT); Business Profile is "awaiting Google API access"; Run now has a 5-min cooldown and a 60 s budget.
- **#1415 admin fixes** found while inviting staff live:
  - **Log out** didn't return to sign-in (upstream medusajs/medusa#17285): `pnpm patch` of `@medusajs/dashboard@2.23.1` in `patches/`, copied into the backend image. **Remove it when Medusa ships the fix.**
  - Waiting invites now show their role (`GET /admin/staff/invites`).
  - **Invites are emailed** (subscriber on invite.created/resent, straight to Brevo).
- **#1416 Cloudflare Access staff sync** (owner chose "automatic"):
  - connector "Cloudflare Access (staff sync)" keeps the Access rule group **Shop staff** in step with active staff + waiting invites;
  - it only removes emails it added and never empties the group; nightly 04:15 Dhaka;
  - set up and verified live on 18 Dec: the group is included in the admin's reusable policy, and the token is an **account** API token with Access groups Edit, **IP-restricted to the server**;
  - **if the server's IP changes, edit the token's IP filter.** Runbook: `docs/runbooks/cloudflare-access.md`.

**Search Console (owner, 18 Dec):** 2 non-critical Merchant listings issues are fixed by #1413 (validate after a recrawl). Product snippets "review/aggregateRating" come only from real reviews (#1411, no code). Indexing (#1412) was checked:
- Done: Google Cloud project `arvex-seo`, Search Console API enabled, and a service account with no project roles.
- **Left:**
  1. Add the service account as a **Restricted** user in Search Console. It failed with "email not found", which is Google propagation; retry later.
  2. **The owner** creates the JSON key and pastes it with property `sc-domain:<domain>` (the lead must not create or handle the key).
- Bing key is optional; the SEO Center does not call Bing.

**Wiki (owner, 18 Dec):** github.com/<repo>/wiki, **public**. Wiki repo: `tech-ecommerce.wiki.git`. **Update it when features change.**

- **Staff session revoke rule (#290, PR 1610):** switching an account off sets `staff_security.sessions_revoked_at` to the start of the next second (never cleared). `/admin/*` answers 401 to a bearer token whose `iat` is before it, and to a cookie session made before it (`staff_signed_in_at`, ms); 403 "switched off" while the account is off. `/auth/*` drops such credentials, and every credential of a switched-off account, so nothing can be refreshed or made into a session. It also cancels pending invites that person sent and deletes their MFA factors and recovery codes (audited). Assigning the Developer role only ends sessions. **Not revoked:** a password-reset link issued before the switch-off (the account answers 403 while off). Payload access: #292.

**Builder: several PoE switches (#1353, 22 Dec):** when no single in-stock switch powers every cabled IP camera, the engine (`poePlan` in `builder-engine.ts`) lets a PoE NVR's own ports take what they can, then picks the cheapest in-stock set of **one switch model, up to `MAX_POE_SWITCHES` = 4**, for the rest; more than that is a `missing_part` (request / ask an engineer). It stays one `poe_switch` line with `quantity` N, so `picksOf`/`reopenPicks`, saved packages, the cart and the PDF carry it as `{ variant_id, quantity: N }`. Port check: the first switch's uplink goes to the NVR's LAN port (or the router) and **each further switch's uplink takes a PoE port of the one before** (without an `uplink_ports` value of 2 or more, see #1518 below): 32 cameras on the live snapshot take 3 × 16-port, not 2. `Fix.quantity` and `Option.quantity` (absent = 1) carry the count; a picked switch is set to the units needed (the pick's own quantity is ignored, so a stale count never keeps extra switches). Single-switch results are unchanged.

**Builder: switch uplinks (#1518, 23 Dec):** two builder attributes (not storefront filters), `uplink_ports` (whole number 0–8; **counts copper or combo uplinks only, a pure SFP port does not count**) and `uplink_speed_mbps` (100, 1000, 2500 or 10000). One rule for both, `BUILDER_NUMBER_RULES` in `@technova/clients/builder`: the import and attribute fixes flag or refuse other values, and every write of a product value (admin editor, spec CSV import, catalogue loader) goes through `toTypedValue`, which refuses them (400 / a row error). The definitions are created on the next catalogue import run (missing attributes are added). **Data entry:** the admin product attribute widget lists them on every PoE switch (a product with `poe_ports` and no `channels`), even though the PoE switch category does not link them (`ROLE_ATTRIBUTES`, `productAttributes()` in `api/admin/products/[id]/attributes/route.ts`). With `uplink_ports` ≥ 2 the engine chains the next switch on the second uplink, so no PoE port is lost (32 IP cameras: 2 × 16-port); without a value the conservative chain stays. When `uplink_speed_mbps` is known and the cameras' video (each camera's bitrate from settings, else 4 Mbps; for a set, only the cameras on the switches) is more than 70% of it, the engine takes an in-stock switch (or set) whose uplink is fast enough, else adds an `uplink` **warn** check (EN + বাংলা; Mbps rounded up; at 1000 Mbps or more it asks for a 2.5G / 10G uplink); unknown speed: no warning. **A single switch that powers every camera still wins over a faster multi-switch set** (the set is only planned when no single switch fits); among single switches a fast-enough one is preferred. Nothing changes until a switch has the values (list in PR 1540). 18 switches have both in `clients/tmebd/import/attribute-fixes.csv` and get them on the next import run; staff fill in the rest, and #1518 stays open until then.

**Builder camera groups (#1344, PR #1438, 19 Dec):** the Cameras step shows "Indoor · N cameras" and "Outdoor · N cameras", each with its own pick (P-02 225:7112). Contract (`@technova/clients/builder`, additive):
- `CameraPick.mount` (`indoor`/`outdoor`): either every camera pick has one or none does (a mix counts as none). A group with no pick is filled by the engine. A pick must cover its group's count, otherwise `camera_count` blocks. Picks without a mount (old links, carts, quotes) work as before.
- `Line.mount` is set on camera lines. If one model serves both groups, it is merged into one line with no mount and no reason.
- `camera_mount` is a **warn**-only check: a camera not made for outdoors (no `indoor_outdoor` outdoor/both tag and no IP66+ rating) used for an outdoor spot. Old one-model links whose model can't go outside now show this warning (accepted).
- `Option.mounts.{indoor,outdoor}` lists each group a camera suits, with `price_difference` for that group's count, `disabled_reason` and `badge`. Stock counts what the other group already holds; the engine's own picks do the same.
- Badge rules, applied in this order with at most one badge per camera and never moved to another camera: `best_match` = the engine's pick for that group; `best_value` = lowest price per megapixel; `lowest_price` = cheapest.
- **"N sold" (#1439, owner 19 Dec):** the Best value badge reads "Best value · N sold" / "সেরা ভ্যালু · Nটি বিক্রি" (Latin digits) when the camera sold at least 10 units in the last 90 days (`UNITS_SOLD_MIN`, `UNITS_SOLD_WINDOW_DAYS` in `builder-engine.ts`). Sold = units delivered (or on a `completed` order), less returns received, on orders placed in the window that are not drafts or cancelled; the payment-fee line never counts, package lines do (`apps/backend/src/lib/builder/units-sold.ts`). One SQL aggregate per variant, cached per process for an hour; `Option.units_sold` is null below 10.

**Builder Figma parts (#1334 → #1337/#1338/#1339, PR #1442, 19 Dec):** three additive engine fields, all decided by the engine (the storefront only shows them):
- `BuildResult.suggested_system`: Quick quote's rule (analog if a complete analog package builds for the answers and wishes, else IP if one does, else analog), ignoring the customer's own system and picks. It drives the System step's "Suggested for you" pill.
- `StorageEstimate.assumed` (`cameras`, `resolution_mp` or null when mixed, average `bitrate_mbps`, `motion_multiplier`) and `need_tb` (TB for the days asked at the chosen mode). They feed the "How we calculate (estimate)" box.
- `Option.suggested` / `suggested_reason`:
  - recorder: one size up when the engine's own recorder would be full on day one (`suggest_next_channel_size`), with the "Why upgrade?" text;
  - disk: the first disk recommended for the days asked.
- Days are 7/15/30/60 (90 dropped). Bangla copy follows the Bangla frames, with Latin digits.

## 0-dec18. Settings values and local tests (18 Dec 2026)

**Settings merge bug (fixed in #1400):** Medusa's generic `updateShopSettings` **deep-merges JSON objects** (probed on Postgres: a removed key, even nested, stays; arrays and scalars are replaced). The settings workflow (save and undo) now uses `replaceSettingValue` (`lib/shop-setting-value.ts`, one UPDATE, row kept). **Any new code that writes a `shop_setting` value must use it**, not `updateShopSettings`. `indexnow.ts` still updates (fixed-shape log, harmless). Test helpers: #1401 (PR open).

- `pnpm install` in a fresh worktree also needs `pnpm -C packages/tokens build` before storefront tests, and `pnpm typecheck` (not bare `tsc`) for route types.
- Local integration tests work against the `technova-postgres-1` container: `DATABASE_URL=postgres://technova:technova@localhost:5432/medusa CLIENT=tmebd TEST_TYPE=integration npx jest --runInBand <spec>` in `apps/backend`.

## 0-dec17-evening. Gotchas (17 Dec 2026)

Every camera showing as in stock is **by design** (stock tracking is off on Arvex until the stock count).
- **Deploy:** the server's repo copy is a **detached checkout of the last tag**, so `git pull` fails: run `git fetch --tags origin`, check out the new tag, then `deploy.sh` (`docs/runbooks/deploy.md`).
- **Token lint:** `tokens/no-hardcoded-values` reads an issue number like `#1377` in a storefront **test or source string** as a hex colour. Write "issue 1377" instead (comments are fine).
- **Strict request bodies:** a new field the storefront sends must also be added to the backend's zod body, or every call fails with 400. A unit test on the body now guards `seen_prices`.
- **Local `tsc`** in the storefront and backend reports missing Payload / qrcode / svg-to-pdfkit types. These are pre-existing; CI is clean. The cms-* and web-manifest vitest suites fail locally for the same reason.

## 0-dec17. The Package Builder is on for Arvex by a runtime switch (17 Dec 2026)

- **Switch-on:** the builder is on **at runtime**: shop setting `theme.flags.package_builder = true` (saved through `updateShopSettingWorkflow` as the system, storefront revalidated). `clients/arvex/client.json` `features.packageBuilder` stays `false`; the runtime flag wins. **To switch off:** Admin → Settings → Theme & layout → untick the builder. Error/404 pages still read `client.json`, so they show no builder link (minor).
- **Catalogue loader:** it needs the git-ignored `data/tmebd/builder_attributes.csv` and `products_raw.tsv` next to `data/arvex/.out/erp_snapshot.json` in whatever checkout builds the merged file. Scripts copied into the backend container must go to `/tmp` (the image is read-only) and resolve `@medusajs/framework/utils` with `require.resolve(..., { paths: ['/app/apps/backend/.medusa/server/src'] })`.

## 0-dec16. Forms, CMS decisions, owner decisions, installation by phone (16 Dec 2026)

- **Storefront restarts under crawl load** (incident #1306, fixed in PR #1309):
  - The container healthcheck now calls `/api/health` (process only, internal), and the deploy smoke test loads the home page.
  - The proxy's redirect and top-category lists never hold a request more than 300 ms.
  - `process:` log lines give the start, memory warnings and the exit cause. After a restart, run `dc logs storefront | grep "process:"`; no `process:` line before the new start means a SIGKILL.
  - Env change on the server: storefront memory limit **1536m** (heap stays 768 MB).
- **Forms keep what was typed** after a failed submit (shared `useKeptForm` in `@technova/ui`, #1311). Errors clear on edit.
- The shared `PhoneInput` caps a BD number's digits, including the `+880 0…` and `00880` forms.
- "Needed by": click-to-open picker, no past dates, at most 2 years ahead (browser and server).
- One shared **NoPhoto** placeholder everywhere a product photo can be missing (#1310).

**CMS (Payload) — merged, OFF.** Owner decisions are in issue #1308 and in `docs/sprints/cms-payload-plan.md`:
- **Where it runs:** admin at the admin host under `/cms`, behind the existing Cloudflare Access app, in its own `storefront-cms` container (compose profile `cms`) on its own `cms` network.
- **Media:** a **separate R2 bucket** with a public media subdomain and a token limited to that bucket and the server's IP (created 16 Dec; the owner holds the keys).
- **Switch-on, with the owner:**
  1. Set `PAYLOAD_SECRET`, `PAYLOAD_OWNER_EMAIL`, `PAYLOAD_S3_*` and `COMPOSE_PROFILES=storefront,cms` in the env file. The owner pastes the keys, never through Claude.
  2. Check `free -m`, and watch RSS during a 20-image upload.
  3. The owner registers first; writers are added to Access after that.
  4. Remove the unused `cms.` tunnel hostname.
- Scheduled publish and switching off a user came with #580 (§0-dec24).

**Owner decisions (16 Dec):**
- Figma wins. **Signed off:** discontinued card (S-01), compare tool, X vs Y pages. **Wishlist** (#196) is waiting for a screenshot sign-off.
- Compare on phones: keep a small × on each card (not in M12).
- **Wishlist:** no links for features that don't exist (saved packages, points). The alert line only shows when an item alert is on.
- **X vs Y:** winners come from a per-attribute "higher/lower is better" rule; pages stay noindex until staff write an English "Our verdict". **Staff to-do:** set the rule on each number attribute.
- **Discontinued:** "Discontinued · see newer model" plus a "See newer model" button only when out of stock; stock left still sells, including call-for-price items.
- **Home hero banner may be the LCP element** (#1098 closes with a production mobile Lighthouse run at LCP ≤ 2.5 s).
- **Parked or declined:**
  - Facebook sign-in parked (PR #1229 closed, #920 blocked);
  - Cloudflare Email Obfuscation stays on;
  - no UptimeRobot for now;
  - cash-on-delivery advance skipped.
- **Photo sources:** the `neverFetchHosts` rule stands. Batch 1 (#1313) used already-downloaded official Dahua/Hikvision images as a **one-time exception**. Images shared across models were dropped, and so were inexact model matches.

**Operations:**
- **Cloudflare cache rule** for `/api/search/suggest`: follows the origin's `Cache-Control`, since #162 `public, max-age=60, stale-while-revalidate=600` without `s-maxage` (Cloudflare serves no stale copy with it). To check on the live zone after the deploy: a prefix asked again after 1 to 11 minutes answers `UPDATING`.
- **Daily status report:** regenerate it on demand with `gh workflow run daily-status.yml`.

- **Merge scripts:** never `pgrep -f` for a pattern the waiting script's own command line contains (it waits on itself), and don't grep release logs for `exit 1` (the gate prints "e2e exit 1" per client). Run merges as one sequential chain.
- **Upload commands:** the owner prefers giving one command. Secrets go in a private local env file the owner edits (mode 600); Claude only checks lengths.
- `medusa exec` scripts copied to `/tmp` must `require.resolve(..., { paths: ["/app/apps/backend"] })` for Medusa packages.

**Package Builder: installation priced by phone (#1328, 16 Dec, owner decision).** Admin → Builder rules → Installation pricing: *By price bands* (the default; the bands, the above-15-ft extra and the engine behave as before) or *Confirmed by phone*. With phone the engine returns `installation.mode: "phone"` with no amount, `totals.installation` is null and `totals.total` is the parts only; the survey fee is never shown (`survey.fee` null); no band survey quote; travel and height are not asked in step 6. Every surface (summary, review step, Quick quote, ready-made packages, the hub note) says "Installation: price confirmed over the phone", EN and বাংলা, with no amount and **no response time anywhere** (a test scans the builder copy). The bands are kept while phone is on. The client's preset is `builder.installationPricing` in `client.json` (Arvex: `phone`; default `bands`): it seeds the setting, and a saved setting without a value falls back to it. Next to the installation line the shop's hotline (a `tel:` link) and a WhatsApp button show on the package summary, the review step, Quick quote and the hub note (both from the business details in admin settings, each hidden when empty), until the request forms (#610) ship. The cart line (#594) must follow `installation.mode === "phone"` the same way. Audit action is the usual `settings.builder.update`.

## 0-dec15-campaigns. Campaign pages and the offers hub (issues 242-244, 15 Dec 2026)

- **Admin → Campaign pages** (setting `campaign_pages`, same pattern as Home banners; Content & SEO can save): slug, title EN+BN, optional intro/terms, start and end in **Dhaka time**, optional hero photo (desktop + phone), a category and/or product handles. New campaigns start switched off (draft = 404). Pages: `/campaign/{slug}` (noindex before the start; after the end 200 with an "ended, see current offers" notice, still indexable) and `/offers` (live campaigns + the live flash deal; empty state and noindex when nothing runs). Sitemap: live campaigns and those ended in the last 30 days. `priceValidUntil` only on a product with a real sale price while live. A home banner may link to `/offers` or a published `/campaign/{slug}`.
- **Coupons on `/offers` (owner, 15 Dec):** only real codes from `GET /store/offers/coupons`: Medusa promotions with a code that staff **published on purpose**, active, inside their campaign dates, budget not used up, no condition but the minimum order. **Opt-in:** a code is private until staff switch on "Publish this code on the Offers & Deals page" in the promotion's **Offers page** card (metadata `show_on_offers: true`). Each card shows the code, the discount from the rule (৳ or %, "selected products", minimum order), the end date and Copy. No codes = no coupon block. Promotion changes reach the hub within the 10-minute safety net (no revalidation hook).
- **Header "Offers & Deals"** (top row and phone menu) shows only while a campaign, the flash deal or a public coupon is live, decided in the layout from the cached reads (same tags, no shorter expiry).
- Owner decisions: one product set per campaign (no category tabs). Left out as unbacked: bank/wallet offers and Figma's other offer types.

## 0-dec13-evening. Sign-in, photos and Cloudflare (13 Dec 2026)

- **Admin → Shop by need** (#1271): staff edit the home "Shop by need" tiles (up to 5: category, title and short line EN/বাংলা, order) as the `shop_by_need` setting, same permissions as Home banners; unsaved or "Reset to defaults" = client.json `home.shopByNeed`, a saved empty list hides the section; the photo always comes from the category.

**Owner decisions (13 Dec, afternoon and evening):**
- **Social sign-in:** Google now; **Facebook parked** (#1229, closed). **No auto-link by email** for any provider: a matching email is refused ("sign in with your mobile number, then connect from Profile"); Profile → Security connects or disconnects a provider; disconnect needs another way to sign in left. Security review passed after fixes (phone number fixed once set for Google accounts; 10 s timeouts).
- **Photos:** a "Photo coming soon" placeholder is better than a wrong or misleading photo. Photos come **only from the maker's own assets** (product pages, media centres, official stores, datasheets), exact model; cropping and background removal allowed; never from other shops or TMEBD's dummy site; never from hosts in `neverFetchHosts` (Hikvision, Dahua) or behind bot protection.
- Category strip: top-level categories only. Showroom times keep Latin digits on `/bn` (earlier decision stands). Load more: hybrid.

**Ops (done outside releases):**
- **Cloudflare cache rule "Cache photos"** (zone → Caching → Cache Rules): `media.` host and `/_next/image*` are eligible for cache, TTL from our headers, Vary normalised. Photos now come from the edge. **Check caching with a GET, not `curl -I`:** HEAD requests show `DYNAMIC` even for cached files.
- **Google OAuth app published** ("In production", External, basic scopes only, no logo so no verification needed). Branding: home, `/privacy`, `/terms`, authorised domain. Keys are in the server env file only.
- **Search suggestions endpoint** `/api/search/suggest` needs `locale=en|bn`; without it the answer is empty by design (do not mistake that for an outage).

**Still open (owner):**
- **Product data:** what "Intercom Set TS-500" really is (photo removed); roll length and "per roll" label for the Uniview Cat 6 and Safenet Cat 7 cables; a price for "UTP Cat 6 Cable (per metre)"; per metre or per piece for 7 whole-priced cables; the Hikvision DS-1LN6UU/CCA cable is listed twice (keep one).

## 0-dec13-postlaunch. Forms protection, feeds, IndexNow, brand hub (13–19 Dec 2026)

- **#1179** Cloudflare Turnstile on the public forms (contact, notify/price alerts, requests, order lookup, register, reset password, reviews, questions). **Off until** `TURNSTILE_SITE_KEY` (storefront) and `TURNSTILE_SECRET_KEY` (medusa-server) are set. Fails closed on a bad token, open (logged `Turnstile check skipped`) on a Cloudflare outage or wrong secret.
- **#1182** product feeds `/feeds/google.xml` (Merchant Center) and `/feeds/meta.csv`, same price and availability as the product page; only indexable, priced, single-variant products with a known stock state.
- **#1190** speed: storefront images build without a backend, so `[locale]` pages are ISR (rendered on first visit, then cached); the shared catalogue data is under its own `catalog` tag and is **served stale and refreshed in the background** after an edit, instead of every page refetching it. Also the 2 MB cache limit fix for the product index, footer contrast, static `/llms.txt`, LCP image priority. Trade-off: an uncached page's first visit during a backend outage is a 500.
- **#1187 / #1188** IndexNow and SEO Center (#511, #523). Pings Bing and the other IndexNow engines for changed indexable product and category pages; admin → **SEO Center** shows the status, "Submit all pages" (once an hour) and the indexable vs hidden product list with reasons. **`INDEXNOW_KEY` is production-only:** set it in the production env (`openssl rand -hex 16`), never staging; pings are also refused when `STOREFRONT_URL` is not a client production domain. After the shop is unlocked and the sitemaps are submitted, press "Submit all pages" once. Weekly owner routine: `docs/runbooks/seo-weekly.md` (#1186).
- **#1181 / #1189** meta descriptions without unbacked "best price" / "official warranty" claims; brand pages get their own intro, why-buy text, FAQ and SEO (admin + `import-page-content`). **Migration** `Migration20261214090000` adds the nullable `brand.content` column: `db:migrate` runs in the deploy as usual.
- **#165** brand hub extras (owner 19 Dec 2026). In the brand's `content` (no migration), edited in the brand drawer (Brands → page text), audited as `brand.content.update`: `official_partner` and `genuine` ticks (the hero badges show only when ticked), `series` chips (label EN/BN + a link to a page of this shop, query allowed, no `/bn`) and `best_sellers` (the staff pick of product handles; only this brand's products, others are refused with a 400 naming them). Best-sellers: `GET /store/brands/:handle/best-sellers` returns at most 10 in-stock, published handles ranked by units delivered in the last 30 days (the #1458 rules, `lib/brand-best-sellers.ts`, one aggregate per hour, no counts or PII); the storefront keeps in-stock ones and shows 5 (4 on phones) when at least 3 are left, else the pick as "Recommended", else nothing.

**Ops gotchas:**
- **Cloudflare Web Analytics automatic injection must be off** (zone → Web Analytics / Speed settings): it injects `static.cloudflareinsights.com/beacon.min.js`, which our CSP blocks (console error, Lighthouse issue). Do not widen the CSP for it.
- **Stock tracking is temporarily off on Arvex's published variants** (owner decision, 13 Dec) so products can be ordered before the stock count. The list of changed variant ids is saved on the server; **turn tracking back on for exactly those variants after the stock count**.
- **Hold the Merchant Center feed** (do not submit `/feeds/google.xml`) until the stock count is in: availability would be wrong.
- Owner to do: **create the Google Business Profile** for the showroom.

## 0-dec13-night. First real server: rules and gotchas (13 Dec 2026)

Hostnames, addresses, accounts and staff emails are kept out of this public repo; the lead's private notes have them.

**Server:** Arvex shares its server with other sites of the owner: **never touch those**, and do not run `bootstrap-server.sh` there. How the installation is built: `infra/README.md`.
**Backups:** nightly and before every deploy, encrypted; restore tested 13 Dec (`docs/runbooks/backups.md`, `restore.md`). The server's age 1.0 needs a classic key (`age-keygen -pq=false`).

**Gotchas found on the first real deploy:**
- **Admin sign-in** needs `POST /auth/session` through Caddy (#1173, in v0.2.3). Symptom: the login form spins and resets.
- **Publishable key:** Medusa creates its own "Default Publishable API Key" at first start. `MEDUSA_PUBLISHABLE_KEY` must be the seed's **"Web storefront"** key (linked to the `web` sales channel); with the default key every store product list is empty while search still works (Meilisearch).
- `docker compose run` inside a heredoc SSH script reads the rest of the script as stdin: use `run -T … </dev/null`.
- Storefront release builds crashed with exit 132 under QEMU arm64. Repo variable **`IMAGE_PLATFORMS=linux/amd64`** is set; add arm64 back only for an arm64 host.
- AI-written copy leaked internal wording ("ERP", "not stated"); the local copy build refuses such text. **The shared catalogue text had the same leak in ~64 products**: rewritten in #112 (`data/tmebd/catalogue_researched.json`), and `packages/catalogue-import/src/internal-wording.ts` now refuses it in `copy.csv` and in a test of that file.
- A product SEO title must not end in "| Arvex": the storefront adds the shop name.

## 0-dec13. Order pages, margin warning, notes, icons (12–15 Dec 2026)

**Owner decisions:** hreflang codes are `en` / `bn` (not en-BD / bn-BD), confirmed. The Caddy rule for old `.php`/`.html`/`?query` addresses is approved (#852). Bulk prices get the same below-margin warning as the card price.

**How these work:**
- #1163 product count per category in admin, own and with sub-categories (#1160): `GET /admin/categories/product-counts`, needs `catalogue.view`.
- #1164 coupon line on the invoice PDF and order emails (#1162): EN `Coupon (CODE)`, BN `কুপন (CODE)`, from `item_discount_total` and the first non-automatic promotion code.
- #1165 + #1168 below-margin warning (#1079, #753), now a rule of the server (#2435): Settings → Business → **Pricing** → minimum margin % (0 = off, default). A new or lower selling price below cost + margin is refused everywhere staff set one (Price box, bulk prices, Medusa's own product, variant and price list forms, the import); only the Owner saves it, with a reason that goes to the activity log. Roles without `cost.view` can only raise the price of a product that has a cost price (any other answer would reveal the cost). With 0%, a normal price below cost only warns roles with `cost.view` ("Save anyway / Go back"); a sale, campaign or promotion below cost still needs the Owner. Details: docs/architecture/modules-and-apis.md §1.2aa.
- #1166 staff internal notes on the order page (#755): `POST /admin/orders/:id/notes` (text 1–1000), append only, kept in `metadata.staff_notes`, audited as `order.note`, never shown to the customer; core order updates may not write `staff_notes`.
- #1167 small fixes: product page WhatsApp button with the product in the message (#1071); per-client web manifest (#705, **stays open** for a Lighthouse run and 192/512 icons); Caddy 301 for old addresses with an extension or `?query` (#852), which leaves Google `google….html` verification files alone.
- #1266 app icon and address-bar colour (#1263, closes the #705 follow-up): `<meta name="theme-color">` from the `brand-primary` token (a dark value only when the theme's differs); `/brand-icon/maskable-512.png` built at runtime (brand colour full bleed, a `surface-card` disc over the 80% safe zone, the favicon mark at 55% of the disc). Lighthouse 11 PWA 1/1 on both clients; checked under circle, rounded-square, squircle and safe-zone masks (15 Dec). Owner choice: the white disc, so the blue marks keep their contrast.

## 0-dec12-plan. Arvex launches first; shared catalogue (12 Dec 2026)

**Owner decisions, 12 Dec:**
- **Arvex goes live first; TMEBD later.** What only TMEBD needs is in the milestone "TMEBD launch".
- **Same catalogue as TMEBD** (1,232 products), so no separate Arvex ERP import, range, cleanup or photos for launch (#111–#114, #860 not needed now). Five Arvex-only items that sell are missing from the catalogue (CCD box adapter 12V-2A, 4/8/16-channel CCTV power supplies, 1TB laptop HDD); owner to confirm adding them.
- **Arvex installs too** (#1120): `features.installation` is on for both clients.

**Arvex catalogue import (#113, 12 Dec):** `clients/arvex/import/import.json` holds only `catalogueFrom: "tmebd"` plus its own `outDir` and `report`; every import command and the backend loader resolve it through `resolveImport()` (`packages/clients/src/import-config.ts`), so the catalogue files stay once in `clients/tmebd/import/` and both shops get the same 1,232 rows (checked: identical merged output; 1,221 products loaded for each client in a scratch database). An optional `clients/arvex/import/overrides.csv` is laid over TMEBD's. **TMEBD's `overrides.csv` is now shared:** six service lines and placeholders were excluded there (ERP 67, 70, 676, 677, 678, 1426), so published at launch is **1,162** (was 1,168) and 11 rows are excluded. Server steps: `docs/runbooks/catalogue-first-import.md` (build `data/arvex/.out/catalogue_merged.json` locally, copy it to `/srv/arvex-prod/import/`, seed, dry run, load inside the backend container with `file=`). The loader writes names and descriptions only when it creates a product; Arvex's own copy is in `clients/arvex/import/copy.csv` (`clients/arvex/import/README.md`).

**Arvex gets no TMEBD cost or stock, and its own SKU prefix (#113, owner 12 Dec; security review finding H2):**
- **Rule for every `catalogueFrom`, no opt-out key:** the import drops the catalogue owner's cost and stock right after the ERP is read (`withoutCostAndStock()` in `packages/catalogue-import/src/extract.ts`, called in `cli.ts`). Arvex's snapshot, merged file and report have no `prices.cost`, no `stock` and no flag made from them. Selling prices, call for price and sale units stay. Checked on the real data: Arvex's 1,232 rows equal TMEBD's minus those fields, and TMEBD's own products and `REPORT.md` are exactly what they were.
- **Loader:** a product with no cost in the file (absent or null) gets no cost, and a cost staff entered survives a re-import. It never read stock: a missing showroom level is created at 0 and an existing level is left alone. Arvex staff enter their own costs; stock comes from Arvex's own go-live count.
- **SKUs:** `"skuPrefix": { "TME-": "ARX-" }` in `clients/arvex/import/import.json`. Only placeholder codes change (588 SKUs, 535 published; `TME-0353` → `ARX-0353`); real model codes do not. All 1,232 SKUs stay unique, and the import now stops on a duplicate SKU for every client. The SKU lives in each shop's own database, so search, invoices, the count sheet and the stock upload follow it; overrides, photos and research are keyed by ERP id.
- A database loaded before this keeps `TME-…` SKUs (the loader sets a SKU only on create): load Arvex's server from a fresh database. Details: `clients/arvex/import/README.md`, `docs/runbooks/catalogue-first-import.md`.

**Admin writes and uploads (security review H1, #371):** every POST/PUT/PATCH/DELETE on `/admin/*` and `/auth/user/*` must come from the admin origin (`ADMIN_CORS`) with a JSON body; `Sec-Fetch-Site: same-site|cross-site` or a foreign `Origin` gets 403, a form or text body 415 (`apps/backend/src/lib/admin-write-guard.ts`). Multipart is allowed only on `/admin/uploads` and `/admin/products/import`: a new admin route that takes a file must be added to `MULTIPART_ROUTES`. `POST /admin/uploads` accepts only JPEG, PNG, WebP, AVIF and GIF, checked by their bytes (no SVG, HEIC or PDF); presigned upload URLs are private only. **Owner step per client zone:** the two Cloudflare response-header rules for `media.` in `infra/README.md` §5.

**CI:** the main ruleset requires a check named `e2e (storefront + mock API)`. Since the e2e job became a per-client matrix (#1121), a small `e2e-gate` job keeps that name and passes only if every client's run passed (or e2e was skipped).

## 0-dec12-371. Security review fixes (issue 371, 12 Dec 2026)

Report and per-finding status: `docs/security/admin-review-2026-12-12.md`. PR #1149 (M1, L1-L5, L7) and #1150 (M2, stacked on it).
- **Guest order confirmation needs a token now:** core `GET /store/orders/:id` answers only the order's signed-in customer or `x-order-token` (`order_token` from cart complete, kept in the `tn_order` cookie). A new storefront code path that reads an order must send one of the two.
- **Public reads are rate limited per IP** (bulk prices, price history, filter pages, cart creation), except calls from the private network (the storefront server). Cloudflare rule to set by hand: `infra/README.md` §5b.
- **Price alerts:** a guest sign-up never changes a waiting alert (another price = another alert). After deploy: `db:migrate` (new demand migration).
- **Personal data requests:** Owner only, on the customer page (card "Personal data"): export JSON, erase. Runbook `docs/runbooks/personal-data-requests.md`. Open: privacy pages should mention public review names before the reviews storefront (#1134) is live.
- Storefront images carry only their own `clients/<id>`; the backend image stays shared (accepted). Backend image has no inline source maps.

## 0-dec12-905. Bulk prices (issue 905, part 1 of 3, 12 Dec 2026)

- **What it is:** Medusa's own quantity prices, so the cart charges the tier by the line's quantity. On for Arvex (`features.quantityPrices`), off for TMEBD. Contract: `docs/architecture/modules-and-apis.md` §1.2c.
- **Staff steps (after deploy):** Medusa admin → Products → open the product → open the variant → card **Bulk prices** → "Add a bulk price" → From quantity (2 or more) and Price each (whole taka, lower than the normal price) → up to four rows, each cheaper than the one before → Save. Removing every row and saving removes the bulk prices. Needs `prices.edit`; each save is in the Activity log as `price.bulk.update`.
- **Where they are kept:** a price list named "Bulk pricing" that the first save creates. Staff must leave it active, without dates and without customer groups, and must not delete it (deleting it removes every bulk price). Tiers can also be entered in any price list with Medusa's own quantity pricing; the product page shows those too.
- **With other prices:** a flash deal and a bulk price never add up; the shopper pays whichever is lower at that quantity. On a cable sold by the metre the quantity is metres. A coupon applies to the bulk price.
- **Storefront:** a "Bulk Pricing" tab on the product page, only for products that have bulk prices. The price in the buy box stays the single-unit price; the cart shows the bulk price.
- **Price history (part 2):** every change of a variant's shown price is recorded from now on (staff price edits, price lists, flash deal start, end and sell-out). The product page shows a "Price History" chart (30, 90, 180 days) only once a product has **two recorded prices**, so on the day of the deploy no product has a chart. Nothing is invented or back-filled. **After deploy, once:** `pnpm --filter @technova/backend db:migrate`, then `pnpm --filter @technova/backend price-history:baseline` (writes today's price as each variant's first point; run it again after a catalogue import). Contract: `docs/architecture/modules-and-apis.md` §1.2d.
- **Price alerts (part 3):** on a product that has a price and is in stock, the shopper enters a price and an email ("Notify me when the price drops to"). When the product's price is at or below it (a staff price edit, a price list, a flash deal), one email goes out through Brevo in the shopper's language, and the alert is done. No account needed; a signed-in customer sees and cancels theirs under `/account/alerts`, now titled "Price & Stock Alerts". Same privacy rules as Notify me: a guest's alert is never matched to an account by email. It follows the shop's "Notify me" switch (Settings → Business & legal → Stock): off means no price alerts either. Emails need the email connector (Brevo) configured in admin; until then alerts wait and are sent by the 10-minute retry job. **After deploy:** `db:migrate` (new tables `variant_price_point`, `price_alert`). Contract: `docs/architecture/modules-and-apis.md` §1.5b.
- **Open on 905:** staff cannot see price alerts in the Demand board; the chart and the alert are for the variant the page opens with (a product with several variants does not switch them with the selector); Figma's buy-box "Add to Compare" and "Add to Wishlist" links are not built (compare #192, wishlist #196).

## 0-dec12. Arvex info pages and e2e for both clients (issue 818, 12 Dec 2026)

- **Arvex has its own info pages:** `clients/arvex/content/`, the same ten pages as TMEBD in EN and বাংলা, in Arvex's own wording (no sentence shared with TMEBD's pages), same policy substance (cash only, manufacturer warranty; returns: the 18 Dec policy, faulty on arrival replaced within 24 h with an unboxing video, refund only when not replaceable). The privacy page names Google Analytics and YouTube.
- **Local e2e trap:** empty `apps/storefront/.next/cache/fetch-cache` before a second run against a restarted storefront (`e2e/README.md`).

## 0-dec7. Delivery card, extras, flash deals, cables (7 Dec 2026)

**How these work:**
- **#1087 delivery card (issue 906):** fees from `GET /store/settings/storefront` `delivery.*`, a "Delivering to … Change" zone control kept in localStorage (`tn_delivery_zone`), free-delivery line only when `free_over` is set, pickup and COD rows. No express, dates or outlet stock.
- **#1088 product extras (issue 907):** Frequently Bought Together (admin product notes `bought_with`, up to 3 handles; live total; "Add All N to Cart"), product video (admin `video_url`, YouTube only, saved as `https://youtu.be/<id>` so the audit log keeps the id), desktop "More similar products" side list. FBT and video show on no product until staff fill them in: start with 10–20 best sellers.
- **#1089 Rating component (issue 1074)** in packages/ui. It shows the number by default, because the `rating` token is under 3:1 on light surfaces. Not used by any page yet (reviews are issue 190).
- **#1090 per-client message overrides (issue 1069):** optional `clients/<id>/messages/{en,bn}.json`, sparse. The build fails on an unknown key, a changed placeholder, a broken ICU message, a Bangla rule, or an en/bn pair that doesn't match. No client has overrides yet.
- **#1093 import overrides (issue 840):** `overrides.csv` gains `call_for_price` and `name`. Six cables are held at call for price (ERP ids 407, 905, 1179, 1213, 1398, 1452: per-length ERP prices on whole items). `name` applies only when the loader first creates a product; on an installed store, rename in admin (the slug 301 applies there).
- **#1094 account Stock Alerts and Quotations (issue 925):** `/account/alerts` lists the customer's Notify-me sign-ups with cancel and a sidebar badge; `/account/quotations` lists their requests and statuses. New store routes `GET /store/demand/alerts`, `DELETE /store/demand/alerts/:id` and `GET /store/demand/requests` are scoped by the session `customer_id` only; guest sign-ups are never matched by email (emails are unverified). Wishlist, Saved Packages, Reward Points and Warranty are left out.

**Also:**
- **#1096 product video in privacy mode:** CSP `frame-src https://www.youtube-nocookie.com` (was `'none'`; the CSP must not grow beyond this one host); a click-to-load facade, so nothing from YouTube loads before the tap; plays in a dialog.
- **#1097 cable sale units (issue 840):** a per-variant "Sold by: metre | piece" with min and step, set in admin (audited `variant.sale_unit.update`), enforced by cart hooks (create, add, update, complete); the unit is saved on order lines (`orderCreated` hook); the import no longer refreshes the price or call for price of a staff-configured variant.
- **#1091 price list Figma match (issue 1075):** explicit table roles (`role="table|row|cell|…"`), because the phone (flex) and tablet (grid) rows change `display`, which drops table semantics in WebKit; same pattern as `/account/quotations`.

**Flash deals, staff steps (after deploy):** Medusa admin → Price lists → Create, type Sale, start and end dates → add products and deal prices → Active → in the "Flash deal" card switch on "Show as flash deal", optionally a quantity per product → Save. Only a list for every shopper (no customer groups) can be a flash deal. When the quantity is ordered, that product's deal price is removed (audited `price_list.flash_deal.sold_out`) and kept in the list's metadata; raising the quantity, unmarking the list or cancelling orders restores it (`…restored`). Removal and restore take the Redis lock `flash-sold-out:<list id>`, so the server and the worker can't clash. Known limit: a cart priced just before the last unit can still check out at the deal price. Contract: `docs/architecture/modules-and-apis.md` §1.2b.

**Cable sale units, staff steps (after deploy):** keep the imported variant as the per-metre one (its ERP price is a per-length price), set Sold by = Metre with a minimum and step, and add the coil or box as a NEW variant with Sold by = Piece and the coil price. When the owner says a cable's unit is set, a developer removes its `call_for_price` row from `clients/tmebd/import/overrides.csv` in a PR; otherwise the next import puts it back to call for price.

**Owner decisions, 7 Dec:**
- **Flash deals (issue 1073):** a Medusa sale price list marked as a flash deal; staff-entered quantities; claimed = units ordered since the start (draft and cancelled orders excluded; returns still count); **the quantity is a cap**; COD orders count at order time and are released when staff cancel (the marketplace standard); a `/deals` page, indexable only while a deal is live; built before launch. Phones show no claimed bar (TM-01 draws none).
- **Cables:** the sale unit is configurable per variant (per metre and/or box or coil), not decided in code. The six unclear cables stay at call for price until staff set them up. Real names for the six come from the shop; there is a `name` override for new installs.
- **Product video:** embedded in privacy mode, loaded on tap.
- **Outlet stock ("Stock at Our Outlets"):** left out for launch; staff don't count stock per outlet (recorded on issue 906).
- **Footer newsletter and app badges:** left out (no mailing plan, no app); issue 886 closed as not planned.
- **Wishlist:** after launch, issue 196.
- **Questions to the owner:** ask decisions as small multiple-choice sets based on standard practice, recommended option first.

**Follow-ups open:**
- #858: native Bangla check now also covers the delivery card, FBT, the video strings, flash deals (storefront and widget), account alerts and quotations, and the sale-unit captions.
- Staff order paths (order edits, draft orders, exchanges, claims) don't enforce the sale unit (#1097 "left open").

**The main checkout is shared:** its branch can change under you. Work and commit from your own worktree, and remove the worktree once its PR is merged.

## 0-night. Stock, categories, content keys, hero (6–24 Dec 2026)

**Stock by location (issue 315, 24 Dec).** Inventory → Stock by location (`admin/routes/stock-by-location`, `GET /admin/stock-by-location`, `stock.view`): a card per stock location and one row per tracked variant with its quantity at each location, search, "Low, out or to reorder" and pages cut on the server (`lib/stock-by-location.ts` reads every tracked variant and filters in memory, like the products overview; since issue 1615 the rows are kept in the process while the overview's fingerprint `overviewStamp` and the set of locations are unchanged, ten minutes at most, and the search box waits 300 ms: on 1,227 products a request takes about 350 ms when it reads the catalogue and about 12 ms otherwise). Status is the shop's stock state over all locations the shop sells from (`lib/stock-state.ts`: the product's own `in_stock_min`, else the shop's); a location not linked to its sales channel is marked "Not sold in the shop" and does not count. **Reorder points (issue 316)** are staff-only purchasing data, set per variant for all locations or one (widget on the product page): they never change the status, only add the "Reorder" badge, the "Reorder at" column and the daily list (06:00 Dhaka). Do not add a fourth low-stock level. **Everyone with `stock.view` sees every location; staff limited to a location can edit their own only** (lead's decision of 24 Dec, issue 1615, the owner may overrule: a branch can tell a customer that another branch has the item, and it matches Medusa's own inventory pages). Each location in the response carries `editable`, worked out on the server from the staff access (`mayEditAt`: `stock.edit` and the own location), and the screen shows the other cells as plain numbers. A quantity is changed in place through Medusa's `POST /admin/inventory-items/:id/location-levels/:location_id` (`stock.edit`, own location, audited as `stock.adjust`), which refuses another location with 403 whatever the screen shows; a kit, a bundle (`required_quantity` above 1: the number shown is whole bundles, not the units stored) or a location without a level is not editable there. Built without Figma A10 open: needs a visual check.

**Stock lock (issue 1622, 24 Dec).** Every write of a stock level runs inside `withStockLock` (`apps/backend/src/lib/stock-lock.ts`), keyed by the inventory item id: the same key Medusa's fulfilment, return and reservation steps take, so do not prefix it. Receive, stock count apply and the core level routes (through the `holdStockLock` middleware) take it; a taken lock answers 409 "try again" after 3 s. Stock transfer takes it; a new stock write (purchase orders) must take it too. Details: `docs/architecture/modules-and-apis.md` §1.4.

**Stock transfer (issue 317, 24 Dec).** Each row of Stock by location has "Transfer" (roles with `stock.edit`; not for kits): from a location with units that can be sold, to any other location, a quantity and an optional note (`POST /admin/stock-transfers`, workflow `transfer-stock`). Both levels change or neither; never more than stocked minus reserved at the source; staff limited to a location can send out of their own location only, to any location (only the source is checked: lead's decision of 24 Dec on the issue, the owner may overrule); it runs under the shared stock lock (issue 1622, the paragraph above), 409 "try again" when the product is busy; one `stock.transfer` entry in the activity log with both locations and both levels. No transfer table: the activity log is the history. Details in `docs/architecture/modules-and-apis.md` §1.4.

**Categories in admin (issue 307, 12 Dec).** Everything on a category is edited on its Medusa page (Products → Categories → a category); the tree itself (nest, reorder by drag, hide) is Medusa's own.
- "Category page text": now also the home page tile switch (`featured`), the menu icon (a list of the shop's icons) and the menu group (the mega menu column a sub-category sits under). The import still fills an empty icon from `categories.csv`.
- "Filters": switch a filter on or off, move it up or down, and choose how it is drawn (`POST /admin/categories/:id/attributes`). Adding a new attribute to a category is still done by the import (`category-facets.csv`).
- "Brand pages for Google": the indexable filter landing pages (`/cctv-camera/dahua`). They are **kept in admin now**, in the table `filter_page`, not read from `clients/<id>/filter-pages.json` at build. That file is only the starting list: `import:catalogue` creates each pair once and never brings back one that staff deleted. The storefront reads `GET /store/filter-pages`; `GET /store/filter-pages/resolve` answers `noindex: true` for every filter combination that is not on the list. Arvex has no file, so it starts with none and adds them in admin.
- Redirects for these pages (issue 1126): a brand handle change (`POST /admin/brands/:id`) leaves one-hop 301s from `/brand/{old}` and from each landing page's old address; deleting a landing page redirects its address to the category page (staff can change it in Redirects); adding a page the shop shows, creating an active brand or switching a brand on removes an old redirect on that address. All inside the brand and filter-page workflows (`syncSlugRedirects`), audited `redirect.*`, undone with the change. Deleting a brand leaves no redirect.
- Known limits: renaming a brand's handle moves its landing pages but leaves no redirect from the old address; a deleted page's address is "not found" (add a redirect by hand if it had traffic).

**Admin content keys (one source of truth).** Validation lives in `packages/clients/src/content-rules.ts` and `content.ts`; the storefront readers import the same rules, and a contract test checks that whatever the admin accepts is shown.
- Category (widget "Category page text", `POST /admin/categories/:id/content`, audited `category.content.update`): `name_bn`, `icon`, `menu_group`, `featured`, the category description and `description_bn`, `note`/`note_bn`, `bottom_heading`/`bottom_text`, `faqs`, `seo_title`/`seo_description` (+ `_bn`), `og_image`. Also `price_list_answer`/`_bn` (PR 1085).
- Product SEO (`POST /admin/products/:id/seo`) and product notes (`POST /admin/products/:id/content`): `seo_*`, `og_image`, `pros`, `cons`, `best_for`, `in_box`, `summary_bn`, `compare_with` (existing handles only), `spec_pdf` (https .pdf only). Writers may edit product SEO (role matrix). Raw `seo_*` writes through core `POST /admin/products/:id` are refused.
- Product details (issue 297; widget "Model, warranty and key specs", `POST /admin/products/:id/details`, audited `product.details.update`): `model_number`, `mpn`, `warranty` (months; needs `catalogue.edit`, the rest `catalogue.edit_content`), `features`, `key_specs`, `needs_photo` and `featured` (issue 1118: the switch "Show first in Featured on the home page"; needs `catalogue.edit`, so not Writer or Content & SEO; the home page follows through the `listing` cache tag). The home row reads the switched-on products through `GET /store/featured-products` (ids, whatever the product's age), then fills up with the newest products. After staff upload a real photo they switch "No real photo yet" off (and "Hide from Google" if the import set it). The audit log shows `key_specs` as `spec_rows`, because it masks any key with the word "key".
- Products overview (Products → Products overview): tabs for no SEO text, no description, needs photo, hidden from Google, low or out of stock. It reads all products in memory; measure it on staging (#1076).

**Hero B/C (#138):** Admin → Settings → Theme & layout → "Home page hero" (a/b/c, default a; publish needs theme.edit + theme.publish, audited). Only the selected variant's client code ships. Hero C's Quick quote waits for the Package Builder (P2), so hero C shows hero A's content in the story layout. Figma's scene photos were not used (licence unknown); TMEBD can supply a showroom or installation photo. The old client.json `theme.hero` is removed (#1068).

**Owner decisions and rules, 6 Dec night:**
- **Process kills:** stop only your own processes, by PID or your own ports. Never `pkill`/`killall` by pattern. Don't restart Docker or other shared services without the owner's OK.
- **Closing issues:** only when every acceptance checkbox is verified (tick it in the issue). A milestone audit that closed 42 old sprint issues on "the main file exists" was reversed (40 reopened); S0–S8 percentages are honest again.

## 0-pm. Price lists and free delivery (6 Dec 2026)

**Price list page (#167, merged in PR 1061):** `/price-list/{category handle}` and `/bn/…` for every category or sub-category with a priced product (404 otherwise), listed in `/sitemaps/price-lists.xml` and the Bangla sitemap. Table cheapest first, 20 rows a page, `?page=n` self-canonical; a chip (`?brand=` or `?attr_…=`) makes the page noindex. The page is rendered per request, so the month in the H1 is always the current Dhaka month. Quick answer = min / median / max of priced in-stock products, or the shop's own text in category metadata `price_list_answer` / `price_list_answer_bn` (plain text). The FAQ is the category's `faqs`. Left out as unbacked: the "Checked by …" line, a time of day on the stamp, price-band chips and "Best for …" picks (the picks are lowest prices only). Spec chips need the search index; brand chips work without it.
**Owner decisions, 6 Dec:**
- **One source of truth.** The owner rejected keeping a value in two places (free delivery was first stored as a setting *and* a price rule). Design so the shop's promise is derived from what checkout actually does. The same rule made #1030 use Medusa's own price calculation.
- Free delivery is optional and configurable; nothing is seeded for any client.
- **Figma fix, F-15 free-delivery strip:** background, text and bar were all `status/success`, so only the emoji showed. Figma now has a **"Free-delivery strip" component** (node 357:24037, beside F-15) with states **Progress** ("Just ৳1,800 more and delivery is FREE") and **Unlocked** ("🎉 You've unlocked FREE delivery!"); F-15 uses the Unlocked instance. Tints sit on separate layers with layer opacity, because a variable-bound paint's opacity is dropped inside instances.

## 0. Figma match: decisions and local tests (4–15 Dec 2026)

The owner decided the storefront must **match Figma in full, including the deferred features** (4 Dec, epic #872, "Figma wins").

- **Free delivery (#964, built 6 Dec):** optional and off by default. Staff enter the amount under Admin → Settings → Business & legal → Delivery (empty = off; nothing is seeded for any client, so **TMEBD's ৳5,000 must be entered in admin after deploy**). The amount is **not a stored setting**: it lives only as a 0 price with an `item_total ≥ amount` rule on the home-delivery shipping options, so Medusa waives the fee itself. The Delivery tab and Medusa's shipping-option prices edit the same data. The Store API gives `delivery.free_over` only when every home-delivery fee is waived from one shared amount, else `null`. Every delivery charge the website states is what checkout takes (`lib/delivery-prices.ts`: "Price Bangladesh" first, else "Price BDT"). The home trust strip and the cart FREE row show it only then. Figma's drawer and phone-cart progress strip is #1028.

**Owner decisions, 4–5 Dec **
- **Figma wins** on visuals, **except where it would put false or unbacked claims in shared code.** The rule is: no free delivery, delivery dates, EMI, demo promises, points, wishlist, offers or live chat until the feature or backend exists. **Free delivery** shows only when the shop has set a threshold in admin (#964). **Unbacked features**, such as stat cards and promo tiles, are left out, not stubbed.
- Shop by place tiles are out of the TMEBD config until place landing pages exist (#1005). The component stays.
- No invoice download on cancelled orders. Processing orders still offer it (#992).
- No fake controls: no slider dots, chevrons that do nothing, or a country picker (#990).
- Forgot password keeps the "No email? Call or visit us" note and the hotline, although Figma doesn't draw it (#990). Phone-only accounts need it.
- The order confirmation page has no step row (Figma S-01); cart, checkout and payment return show 4 steps (#1001).
- **Checkout steps 1–2 differ from Figma (owner, 15 Dec, #1283):** step 1 is "Contact" only; step 2 "Delivery" starts on Home delivery with the address under that card (upazila / thana list from #1285, stored by English name like the district); pickup shows the showroom address and hours.
- Home category strip: tiles spread evenly across the card (#1007; supersedes #963 for short rows). Search dropdown takes the search bar's edges, not Figma's fixed 782 px (#1008, recorded on #876). The footer Mastercard chip is Figma's two-disc mark; swap in official artwork if the client sends it (#1010, recorded on #885).
- Mega menu (#1002): top-level categories are **disclosure buttons**, with the category page reached via "Show all …". Count links read "IP Camera 30 products". The panel is `role=group` named by its trigger.
- Toasts (#1003): the default style is alert, dark only for "Added to cart" and "Notify me", and an error is never dark. **Only one cart drawer exists:** `CartDrawerHost` in the locale layout. Add to Cart forms only announce (`lib/cart-drawer-bus.ts`), and the drawer closes on navigation (#1012). Below lg, toasts are hidden visually while a dialog is open and drawn again after it closes.

**Agents and tools:**
- **Pre-push checklist:** run the root `pnpm lint`, not just the storefront one, because it also lints `packages/ui` and the e2e folder.
  - The token lint reads "#NNN" in strings, such as test names, as a hex colour. Write "issue NNN".
  - Unused e2e fixtures fail `@technova/e2e:lint`.
- **Local e2e:**
  - Under load (several dev servers), whole suites time out at about 30–40 s. Rerun with `--workers=2` or `3` before blaming code.
  - After rebuilding `@technova/tokens` while `next dev` runs, every route answers 500. Delete `.next/dev` and restart.
- **Browser checks** (chrome-devtools MCP) catch what tests miss: the stacked drawers, the mega menu semantics and the layout shifts were all found by the owner's eyes, not CI. Always look at a page before calling it done.

## 0b. How the main parts work (from 4 Dec 2026)

**Working rules:**
- **The GitHub repo is public** (owner, 4 Dec, for free Actions minutes, "until the full development complete"). Nothing secret, no client data, no cost prices in commits, issues or PRs. Make it private again when development is done.

**Lead process:**
- The lead (main session) is product owner and merges PRs via merge commit once checks pass and a review is done. Auth/payment PRs also get a `security-engineer` review.
- Never force-push. If GitGuardian flags a fake test secret in history, replace the PR with a squashed `-vN` branch from `origin/main` and prove the tree is identical (done for #736 → #782).
- **CI:** `test:integration` runs with `--maxWorkers=1 --workerIdleMemoryLimit=1500MB` (#844; `--runInBand` ran out of heap). The "Connection Error: Connection ended unexpectedly" lines in its log are noise; a red run is a real failing test (see #865). `pnpm audit --prod --audit-level high` runs in CI (#861).
- **e2e runs the whole suite per client (issue 818, 12 Dec):** the `e2e` job is a `client` matrix (`tmebd`, `arvex`), one job each, side by side, about 13 minutes (timeout 30). A new client folder needs a line in the matrix. The tests read the client's own files through `e2e/tests/helpers.ts` (`clientPage()`, `clientFaq()`, `pageIndexable()`, `clientHome()`, `inCatalogue()`, `hasFilterPage()`); a test for something the client lacks skips with the reason. See `e2e/README.md`. This replaces the sequence of #1105 (one job, a second build, only the wording spec on :3002) and the "allowed to 404" and "only this spec runs for Arvex" notes below.
- **CI traps that failed PRs on 3 Dec:** (1) `packages/clients/test/no-client-names.test.ts` fails any file under apps/, packages/ or e2e/ that names a client (comments and `?? "<client>"` fallbacks too); (2) lint reads `#123` inside a string literal as a hex colour, so keep issue numbers in comments; (3) no literal passwords in tests: derive them.

- **Local demo:** `tools/local-demo/` (setup/start/stop, staff-user helper) and the `run-local-demo` skill.

**Lead decisions on 3 Dec:**
- **Info/policy pages are static Markdown** in `clients/<id>/content/<slug>.<locale>.md` (`status: draft|approved`; drafts are noindex and stay out of the sitemap). Payload (#574) is after launch-critical work.
- **Customers log in with phonepass only** (phone or email + password); customer emailpass is off. GET on customer auth routes answers 405 (backend + Caddy). Limits: 5 failed logins per number/15 min, 30 per IP. Numbers stored as `01XXXXXXXXX`. No DB unique index on customer phone. Register may say a number is taken.
- Phone-only customers who forget their password: showroom staff verify identity, add an email in admin, the customer uses Forgot password.
- Account area at launch: password change = emailed reset link; email read-only; stock alerts `/account/alerts` and quotations `/account/quotations` (#925, PR 1094); no invoice download or extra timeline steps (#789, post-launch).
- Call-for-price products emit no Product JSON-LD. Product pages emit hreflang only for indexable locales (none for /bn product pages at launch).
- GA4 id: Admin → Settings → Business & legal → Integrations → Google Analytics 4. GA4 loads for every visitor in Consent Mode (owner, 14 Dec): cookieless until the visitor accepts, Accept turns on analytics storage only; only on the production domain, never on `/account/reset-password`. Keep "Page changes based on browser history events" on in GA4.
- Storefront building blocks: `tap-target` utility (44 px hit area via pseudo-element); `tn_signed_in` = readable flag cookie (no PII) beside the httpOnly `tn_auth`, used only to label the header.
- Launch leftovers (4 Dec): **maintenance page** = `MAINTENANCE=on` in the server env file, then `dc up -d caddy` (`docs/runbooks/maintenance.md`; shop hosts answer 503, admin and API keep working). **Admin menu** hides links a role cannot open: `GET /admin/me/permissions` returns `hidden_menu`, worked out from the route table by `apps/backend/src/lib/rbac/menu.ts` (a new admin page with a menu link gets a line there). **VAT line** on the storefront shows only when the VAT rate is above 0. **COD cash:** Order handling asks staff to record the cash once a COD order is delivered (core capture, `payments.mark_paid`: Owner, Manager, Accounts).
- **Online payments (#491, pulled into launch 4 Dec, switched off):** SSLCOMMERZ and bKash are built as Medusa payment providers; Nagad is not merged. Nothing shows at checkout until the client saves keys and sets "Show at checkout" to On in Admin → Settings → Business & legal → Integrations. How to switch on, set the customer fee, what the log lines mean: `docs/runbooks/online-payments.md`; keys and sandbox checklist: `docs/runbooks/payments-go-live.md`. Staff approve every refund; bKash can then send it when "Send approved refunds through bKash" is On (off by default, #1689). bKash is untested against its real sandbox (no keys yet). Card price stays display-only. **Payment step (8 Dec, issues 512 and 210):** methods show in groups (mobile wallets, card and banking, pay later) in the admin order; a payment the gateway refused or the shopper cancelled comes back to checkout with a "Payment failed" message and the cart kept (the return page keeps only "not confirmed yet" and "paid but no order"). Since issue 1115 that message is the F-19 card (Retry Payment = the form's own submit with the method chosen in step 3, the refused one by default; Change Payment Method = a link to step 3), the form is filled again from the cart (`failedCheckoutDefaults`, only while the cart's payment is "failed"), and tablets show the method pills without group names. **Gateway logos (19 Dec, issue 1115):** Admin → Payments takes a logo per method (upload `POST /admin/settings/payments/logo`, `settings.edit`, PNG/WebP/JPEG ≤ 2 MB on the media host, audited `media.upload` with `purpose: "payments.logo"`); saved as `payments.methods[].logo {url, width, height}` (checked on the media host on save) and drawn in the method's 30 px tile on the card colour instead of the theme-colour icon. No logo = the icon, as before. The official files are client input (#90). Still open on 1115: the "Card & 0% EMI" group name (EMI add-on #447) and the native Bangla review (#858). **Customer fee (8 Dec, issue 494, owner decision):** Admin → Payments takes a percent (0–10, 2 decimals, default 0) on SSLCOMMERZ and bKash only. Fee = ceil((items + delivery) × percent / 100) taka. It is one custom line item (no variant, `metadata.payment_fee {code, percent}`) that only the server writes: added when a gateway payment session is created (middleware on `POST /store/payment-collections/:id/payment-sessions`, `lib/payments/payment-fee.ts`), removed first thing in every cart refresh (`refreshCartItemsWorkflow` pricing-context hook) and when a COD/showroom session is created, so free delivery and min/max are always decided without it. Every list of items leaves it out (`withoutPaymentFee` in `@technova/clients/payment-fee`: cart view and count, order queue and packing, invoice, emails, account orders); it shows as "Payment fee (n%)" in the checkout summary, order confirmation, account order, invoice, emails and the admin order widget. In Medusa's own admin it is an item called "Payment fee": staff leave it out when fulfilling, so Medusa shows such orders as "partially" fulfilled/delivered (our status mappers already read those as the full state). Back at checkout after a failed payment, the storefront drops the fee line before delivery is priced again (Medusa prices delivery on the cart as it is). e2e covers each provider's way back (success, fail, cancel) on the mock; real sandbox runs still need the keys.
- **Theme & Layout (4 Dec, pulled into launch):** Admin → Settings → Theme & layout (`theme.view`; publishing needs `theme.edit` + `theme.publish`: Owner, Developer). Stored as the `theme` key of `shop_settings`; a publish is audited and shows on the second request to each page: the theme has its own `theme` cache tag served stale while it refreshes, so no shopper waits for a render, and the shop host is purged at Cloudflare at once and again about 10 s later so the edge never keeps the old page (#1454, 19 Dec) (drafts, versions and rollback added by #354 on 18 Dec; admin-only storefront preview of the draft #358 and logo slots #357 after it). Switches: palette (the client's `theme.json` only), hero A/B/C, and (epic 855 PR 3, issues 361–363) desktop header v2 / V1 "Browse categories" (12:3164), home layout A Classic / B Editorial / C Deals-first (140:2277; C = a sale bar above the header on every page from the live campaign or flash deal and a public coupon, the flash deal first, then the first three hero slides as compact tiles instead of the hero), sign-in style C In-site / A Classic / B Modern split (A and B keep the site header and footer: owner, 19 Dec), heading font Inter / Poppins / Montserrat (A08 144:1531; it sets `--tn-font-display` for h1–h3; a palette's own `displayFont` in `theme.json` is not applied by itself); the flags `installation` and `shopper_dark_mode` (off); `wishlist` and `compare` (on, in `DEFAULT_ON_FLAGS`; off hides every entry point and closes their pages and the wishlist Store API, data kept: #1426, #1427); `reviews` and `qna` (on, in `DEFAULT_ON_FLAGS`; off drops the tabs, rating row and AggregateRating, and their Store API answers 404, rows kept: #1428, #1429), and `store_pickup` (#1434, on; a theme saved without it keeps pickup on: off hides the checkout's pickup card and "Pay at showroom", the product page's pickup line and the footer mark, and the Store API stops listing and refuses pickup and the showroom payment; orders already placed are unchanged). **#1431/#1432 closed as covered by #323** (lead, 19 Dec): "Request this product" and price alerts keep their single switch in Business & legal → Stock (`demand.product_requests`, `demand.notify_me`; price alerts follow Notify me). **#1433 `pc_builder` waits for the PC builder (#564)**: no flag until there is a feature to switch. **Bangla site** `bangla_site` (#1435, 19 Dec; on = today, default-on like `store_pickup`): off hides the language switch, hreflang and the /bn sitemap, emails link to English, and /bn answers a **302** (temporary, never 301) to the English page, except guide articles, which may be Bangla-only; it is a **long-term decision, not a quick test** (Google drops the Bangla pages and can take weeks to list them again), so the admin warns and asks to confirm. **No "Powered by" credit** (owner, 19 Dec: #1436 closed). **Designed options only** (lead, 4 Dec). **Card style and corner radius are dropped from epic 855** (owner, 19 Dec); the schema refuses them. **Every page inlines the CSS of exactly one palette, the one in use, in one `<style>`; no stylesheet holds palette colours** (#359, 19 Dec: one render-blocking stylesheet instead of two, so the default-look HTML is about 1.5 KB gz bigger than before and no longer byte-identical; it is the same look). A heading font adds its rule to that `<style>`. Per-palette screenshot baselines run in the e2e job when the look can change (#364, `e2e/README.md` "Screenshot baselines"); since issue 855 (22 Dec) they are **not in git**: main records them after each push as the artifact `visual-baselines-<client>` (90 days; the Actions cache is full and evicts within the hour) and a PR downloads the newest and compares; an intended change of look gets the PR label `visual-change` (recorded, not compared, uploaded as an artifact). Square mark (#1423): a fourth logo slot (square, ≥ 512 px) drives the favicon, apple-touch and manifest icons (published theme only, `?v=` cache-busting; a preview does not change icons); the checkout header uses the uploaded logos; a draft preview that switches the Package Builder on opens it for the previewing browser only. **Icon colours after a palette publish (#1448):** `theme-color` changes on the next page; the manifest colours and the maskable icon background (and the disc of the other icons) are redrawn at once on the server, but icon URLs are versioned by the uploaded mark only, so browsers keep the old icons up to their 1-hour `max-age`, and an installed app keeps its icon until the phone re-reads the manifest. A preview never changes the manifest or icons. **Preview needs** the Cloudflare cache rule to skip requests with the `tn_theme_preview` cookie, or an edge-cached page shows the live look to the previewing admin (customers are never affected). Details: `docs/architecture/modules-and-apis.md` §1.9, `packages/tokens/README.md`.
- **Courier APIs pulled into launch (owner, 4 Dec), switched off by default:** Steadfast, Pathao, RedX and eCourier. Nothing changes until the owner saves a courier's keys under Settings → Integrations (mode `Off` switches it off again); manual booking stays as the fallback. Status is asked every 15 minutes; a callback only makes the store ask sooner. **Orders → Shipments** (#492, #856) lists every parcel, also those sent by hand; bulk booking and the price and area lookup show there while a courier is on. Keys, what each courier can do and the test checklist: `docs/runbooks/couriers-go-live.md`; day-to-day use: `docs/runbooks/courier-api.md`.

**Owner decisions, 4 Dec:** the 8 info/policy pages are final launch content (`status: approved`, indexable, in the sitemap; the owner edits them later). TMEBD **does not charge VAT**; **no refunds** at launch, returns case by case through the showroom (superseded: §0-dec24; faulty on arrival replaced within 24 h with an unboxing video, refund only when not replaceable; TMEBD pages updated in issue 1560); manufacturer warranty through TMEBD. All researched product copy is approved: `copyApproved: true` in `clients/tmebd/import/import.json` drops the `unchecked_copy` noindex reason on the next `import:catalogue` (products stay noindex only while they have no photo).

**Raw import inputs (4 Dec):** the git-ignored `data/tmebd/products_raw.tsv` and `data/tmebd/builder_attributes.csv` were copied into the main checkout on 4 Dec (git-ignored). The attribute sheet is research and cannot be rebuilt from the ERP: keep a backup. Corrections to the sheet are in git as `clients/tmebd/import/attribute-fixes.csv` and `attributesNotFor` in `import.json` (#775).

**Status at a glance:** `python3 tools/status/status.py`.

## 1. What this project is

A **white-label e-commerce platform** for computer and CCTV/security shops in Bangladesh. It has feature parity with Star Tech, Ryans and Tech Land, with an original design. One template is sold to many clients; each client changes only theme, logo, colours and presets.

| Client | Who | Address / contact | What they sell |
|---|---|---|---|
| **TMEBD = The Mihan Engineer’s** (first to launch) | CCTV/security retailer + installer | 583 Anamika Concorde, 1st floor, Shop 243–245 · 01832-298761 · tmebd.com | CCTV cameras, NVR/XVR, PoE, cable, access control, intercom, some IT |
| **Arvex Technologies** | Wholesaler/importer **and** retailer (retail only; no dealer mode, owner 27 Dec 2026) | 583 Anamika Concorde, 1st floor, Shop 202 · 01609-254301 · arvexit.com | Hard disks, CCTV accessories (imported: baluns, racks, PSUs, KVM), Wi-Fi cameras; same catalogue as TMEBD |

## 2. Decisions already made (don’t re-open without the owner)

1. **Independent, in both senses:**
   - **No ERP link:** products and prices are imported once from the client’s Yii/MySQL ERP; stock, orders and everything else live in the store admin. There is **no stock sync** for now.
   - **Separate installation per client:** own DB, domain, admin, payment and courier accounts. Only the code is shared.
2. **One template for all clients.** Arvex uses TMEBD’s template with a different palette and presets.
3. **Every designed variant is an admin switch** (Theme & Layout):
   - what can be switched: palette, dark mode, fonts, home layout, hero A/B/C, header/logo, login style A/B/C, card style, feature flags
   - curated presets only; only the selected variant loads
4. **Stack:**
   - Next.js + Tailwind (storefront + admin)
   - **Medusa v2** commerce backend (PostgreSQL)
   - **Payload CMS** (pages, blog, hero, FAQ; EN + বাংলা)
   - Meilisearch, Redis
   - Fallback if the team is PHP-only: Laravel + Bagisto
5. **Hosting:** not shared hosting. A VPS + Cloudflare + R2 + backups, one Docker Compose stack.
6. **Business rules:**
   - Delivery: the shop's own people and couriers booked by hand (owner, 24 Dec 2026); courier APIs are built and off.
   - Phone number: required and unique (one account per number). OTP comes later, when an SMS gateway exists.
   - Login: social login (Google/Facebook/Apple) is allowed but must add a phone number.
   - Payments: every gateway (bKash, Nagad, SSLCOMMERZ, COD) is configurable in admin. **EMI is an optional add-on.**
   - Out of stock: TMEBD **does not sell on order**. Zero stock means out of stock: Notify me, Request this product, similar items in stock. "Expected" shows only when a PO exists.
   - Installation pricing: TMEBD and Arvex both install (owner, 12 Dec 2026: Arvex installs too; `features.installation` is on for both). The installation price is **confirmed by phone** at both shops (owner, 27 Dec 2026); the package-value bands stay available as a setting in admin.
7. **Launch order (owner, 12 Dec 2026):** Arvex first (live), then TMEBD. Builders: CCTV is built; then Security, then Network/PC.
8. **Build approach:** backend and frontend together, in **vertical slices**, with the backend one sprint ahead. See `docs/WORKFLOW.md`.
9. **Admin (3 Dec 2026):** launch on **Medusa's ready-made admin** plus Medusa admin extensions for our own features. The custom B · Modern admin (Figma 142:2) is built **after launch** and replaces it screen by screen. **No multi-store switcher** (one installation per client).
10. **CMS (3 Dec 2026):** Payload runs inside the storefront Next.js app.

### Owner decisions, 3 Dec 2026 (supersede older notes where they differ)
**Owner handover (3 Dec 2026):** the owner delegated product ownership, all decisions and merging to the lead (main Claude session). The lead decides and records decisions here; the owner keeps final say on business matters.

| Topic | Decision |
|---|---|
| Launch scope | **Core shop** (catalogue, home, categories + filters, search, product page, stock states, Notify me + Request this product, cart, checkout, phone-login accounts, order emails, SEO basics) + **admin essentials** (Medusa admin, 10 default roles, business settings, Demand board, order handling) + **full Bangla `/bn` site**. Everything else is post-launch. |
| Payments | **Cash on Delivery + pay at showroom.** Online gateways are built or being built, off, and switched on per client in admin (§0-dec24 "Before you switch something on"). |
| Couriers | **Manual booking**: staff book on the courier portal and paste the tracking number, or choose Own delivery. APIs off. |
| Store pickup | Yes, from the showroom. |
| Stock locations | Configurable; seed **one showroom** by default. |
| Stock states | In stock / Low / Out of stock, with **Notify me + Request this product + Demand board at launch**. **No "Expected" state** at launch. |
| Roles | **10 default roles**: Owner, Manager, Order manager, Sales/Showroom, Warehouse/Stock, Accounts, Content & SEO, Writer, Support (read-only), Developer/our support (break-glass). |
| Admin protection | **Cloudflare Access** in front of Medusa admin and Payload admin. **19 Dec 2026:** optional per installation for Medusa's admin (`ADMIN_ACCESS=off`, owner decision; then rate-limited logins with two-factor are the door; the CMS stays behind Access, §0-dec19-access). |
| Secrets | Integration keys (payments, couriers, SMS, email) are entered in **admin settings**, stored encrypted in the DB. Server boot secrets (DB password, encryption key, JWT/cookie secrets) live only in the server env file. |
| Hosting ownership | Accounts in the **client's name**; we manage with delegated access. |
| Cost price | Imported from the ERP, visible only to roles allowed to see it. |
| Prices | Imported from the ERP; **re-import shortly before launch**; admin is the source after launch. |
| Product photos | Manufacturer images may be used (TMEBD accepts the licence risk); download and host them ourselves, no hot-linking. |
| VAT | **Configurable** in admin (TMEBD's status unknown). |
| Mobile design | Build from the generic mobile frames (47:19611, M01–M44) with the TMEBD theme. |
| Theme colours | Designed palettes only (no free hex). New palette = new Figma mode + release. |
| Dark mode | Off for shoppers at launch (tokens support it). |
| **No paid services** | Free and open-source software and free tiers only (Cloudflare free + Access ≤50 users, R2 free tier, GitHub free, Brevo/Resend free email tier, UptimeRobot free). No paid licences (e.g. no Medusa Enterprise: we build our own roles layer). Unavoidable usage costs belong to TMEBD's business (payment and courier fees, SMS later). |
| Hosting | Arvex: live. TMEBD: server not decided (#96). The build is host-independent: one Docker Compose production stack. |
| Cloudflare Access login | **One-time code by email** (free). Google sign-in optional later. |
| Secrets backup | Owner keeps an **encrypted offline copy** of the server boot secrets and the settings encryption key (own device + one printed/USB copy); used only if the server is lost. |
| Medusa licence | Build our own minimal RBAC + audit; never buy Enterprise. |
| Role matrix | 10 roles per `docs/architecture/data-model.md` §2.9 (branch docs/system-design). Accounts sees cost; refunds need `refunds.create`; Writer edits product text + content; Content & SEO publishes directly. |
| `/bn` content | UI, menus, categories, policies in Bangla; **product names/specs/descriptions stay English** at launch. `/bn` product pages without a Bangla description show English with a notice and are `noindex` until translated. **Latin digits** in prices. |
| Delivery | **৳60 inside Dhaka, ৳120 outside**, store pickup free (editable in admin). |
| COD | **No limit**; staff phone the customer to confirm before shipping (no SMS/OTP at launch). |
| Analytics | **GA4 + Search Console** at launch (Google account in TMEBD's name), with a cookie consent banner. |
| Order alerts | Recipients set in admin settings before launch. |
| Audit rule | Audit-write failure blocks our own module changes; core Medusa changes go through, the entry retries and alerts. |
| Git content | Client logo SVGs live in git (small, used by code). Raw ERP data exports are **not** kept in git from now on. |
| Card price | Display-only until online payments launch. |
| Lead decisions (3 Dec, issue #1) | Desktop screens without a mobile frame: build responsive from desktop. No installation pricing at launch ("Installation available, we'll call you"). No coupons, returns/refunds, WhatsApp, "Shop by place", X-vs-Y pages at launch (**superseded for the storefront by epic #872, owner 4 Dec: full Figma match, these are in scope**). Notify me by email. Launch header = master 283:1159 only; login style C only. Untranslated `/bn` documents 301 to English; product pages English + notice + noindex. Slugs: category wins, product = brand + model, suffix on collision. |
| Design-system calls (lead) | **Figma's exact colours win** (owner, 4 Dec, #872 / #933): muted, success and danger are the Figma variables in light and dark, their AA failures are advisory in the tokens build and axe colour-contrast is off in e2e; only warning text keeps a code-side contrast fix; `border/strong` contrast advisory only; theme ids `tmebd` / `arvex`; dark mode via `data-appearance`; Inter at launch (Hind Siliguri for বাংলা and ৳); off-scale spacing/radius snap to the scale; no "Arvex Option 3". |

## 3. Where everything is

### Planning docs (Claude Docs)
- **TMEBD Store — Build Plan:** https://claude.ai/artifact/FHddKJ2C2JocqC6o8W49MB (sprints, team, client inputs, risks, launch checklist, costs, theme switches)
- **Platform project plan** (all clients, architecture, stack/hosting/SEO decisions): https://claude.ai/artifact/PpjHxsVXp1p2weDUBvrgBr

### Repo docs (`docs/`)
| File | What |
|---|---|
| `design-review.md` | Full design review + status of implemented/open items |
| `competitor-analysis.md` | Star Tech, Ryans, Tech Land feature comparison |
| `seo-research.md` | Competitor SEO findings, launch checklist |
| `campaign-calendar.md` | Seasonal campaigns Dec 2026 – Jun 2027 (Ramadan, Eid, Boishakh, summer UPS): dates, banner lead times, true-offers rule |
| `technical-seo-spec.md` | URLs, schema, sitemaps, filters, duplicate-content rule, CWV targets |
| `admin-panel-spec.md` | Admin modules, promotions engine, automations, integrations; §7 business decisions |
| `package-builder-spec.md` | Builder screens, rules/acceptance, stock states, phases, data work |
| `arvex-analysis.md` | Arvex ERP analysis (sales, import via SHA Global, margins, data issues) |
| `WORKFLOW.md` | Team and roles, slice loop, git rules, definition of done, design backup, Karpathy rules, monitoring |
| `TECH-STACK.md` | The stack (free and open-source only) |
| `BACKLOG.md` | Every epic → GitHub issue |
| `architecture/` | System design: overview, ADRs 0001–0008, data model, modules and APIs, environments |
| `design/design-system.md` | Visual design system: themes (TMEBD = mode 56:0, Arvex = 56:1), tokens, typography, components, contrast |
| `sprints/package-builder-plan.md` | **CCTV Package Builder build plan** (15 Dec): phases, agents, data gaps, owner decisions |
| `sprints/launch-plan.md` | **7-day launch plan** (3–10 Dec): day by day, agents, critical path, risks, client inputs |

### Figma (file `XlHxTqtXj2tf95Hhx6WPWV`)
**Master design (decided 3 Dec 2026):** 🏪 TMEBD — Real Site · Desktop (283:1159) is the single design for the whole ecosystem. All clients are built from it; they differ only by theme and presets.

Page convention for **every client**:
- Logo kit, cards & old template
- Real Site · Desktop
- Real Site · Mobile & Tablet
- Package Builder (if used)

| Page (id) | Contents |
|---|---|
| 🎨 Design System (47:19608) | Components; variables "Theme Colors" (10 modes) + "Appearance" (Light/Dark); icon set |
| 🖥 Desktop / 📱 Mobile / 📲 Tablet (47:19610 / 47:19611 / 47:19612) | Generic template prototype (demo brand "tmebd.com") |
| ✨ Variations (47:19613) | Layout presets, dark mode, theme showcase |
| 🏢 TMEBD — Logo kit, cards & old template (58:2) | Logo kit, web logo pack, visiting cards, the old template copy |
| 🏪 TMEBD — Real Site · Desktop (283:1159) | 13 main pages with real products, 50 full-site screens, hero A/B/C + dynamic, stock states |
| 📱 TMEBD — Real Site · Mobile & Tablet (283:1160) | Mobile + tablet (TT-01..05), mobile/tablet stock states |
| 📦 TMEBD — Package Builder (283:1161) | CCTV (7 steps, Quick quote, Bangla), Security, Network, PC, cart package, PDF quote |
| 📹 TMEBD — Product photos & assets (198:2) | Uploaded product photos + AI illustrations |
| 🏢 Arvex — Logo kit, cards & old template (58:43372) | Logo kit, cards; old laptop template archived |
| 🛒 Arvex — Real Site · Desktop (271:2) | Retail redesign AX-01..04 + 65 rebranded screens |
| 📱 Arvex — Real Site · Mobile & Tablet (271:26010) | Mobile (AX-M1/M2, AXM-10..14) + tablet |
| 🛠 Admin Panel (142:2) | A Classic (A01–A20), **B Modern (recommended)**; B13 Payments, B14 Shipments, B15 Builder rules, B16 Demand, B17 Home hero |

Prototype links are wired for TMEBD and Arvex. Export settings (PDF + SVG) are on all 302 components and 24 visiting cards.

### Data (`data/`)
- `data/tmebd/`
  - `products_raw.tsv` (1,232 products)
  - `catalogue_researched.json` (385 researched)
  - `web/` + `trimmed/` photos, `figma_hashes.json`
  - `builder_attributes.csv` (363 rows, 204 to check)
  - `ai-images/`
  - `RESEARCH_BRIEF.md`
- `data/arvex/ai-placeholders/`: AI placeholder photos for 6 imported items. These must be replaced with real photos.
- In the old Yii ERP schema `prod_brands` holds **categories**; the brand is inside `model_name`.

### Code
- Monorepo on `main` (pnpm + Turborepo): see the root `README.md` for the folder map, first run and scripts.
- Built so far: see §0 (storefront, backend, admin extensions, tokens, catalogue import, CI). API contracts are in `docs/architecture/modules-and-apis.md` (store/admin routes, the search index §2.1, facets §1.3).
- `tools/figma_export_to_ai.py`: turns a Figma ⇧⌘E export folder into AI/PDF/SVG folders.

## 4. How to run things (gotchas)
- **Node:** version 26 (`.nvmrc`); on Linux `nvm use`. On the owner's Mac use Homebrew Node: `export PATH=/opt/homebrew/bin:$PATH`. The nvm Node 14 in PATH is an x86 binary and fails ("Bad CPU type").
- **Figma API gotchas:**
  - A failed `use_figma` script rolls back everything.
  - **Clone across pages drops tint opacity and breaks prototype links; move with `appendChild` instead** (keeps IDs, opacity and links).
  - Load fonts via `getRangeAllFontNames`. Bangla text must use Hind Siliguri, as must the ৳ sign.
  - `setReactionsAsync` works with `DISSOLVE` transitions (SLIDE_IN silently failed).
- **Cached catalogue pages (#1274):** a page that reads `searchParams`, makes a `cache: "no-store"` fetch (incl. `getRedirectRules()` from `lib/redirects.ts`; use `getCachedRedirectRules()`) or has a dynamic segment without `generateStaticParams` is rendered per request and sent `no-store`. Product pages (proxy rewrites the clean `/{handle}` to `app/[locale]/%5Fp/`, using a 1-minute list of top-level category handles), All Brands (`?q=` goes to `%5Fq/brands`) and showrooms are ISR at the origin (`x-nextjs-cache`; All Brands and showrooms send `s-maxage=600`). **Listings (category, landing, brand page, price list) stay per request on purpose:** a filter/sort change is a client navigation that must stay within one route, or the sidebar, focus and scroll are lost (#1232; a twin route remounts the page). Catalogue documents (products and listings) get `Cache-Control: public, s-maxage=60` from `next.config.ts` headers (`edgeCacheRules`: edge only, same HTML for everyone, never on `RSC`/prefetch/`_rsc` requests; the proxy cannot do this because Next strips router headers before it runs), and the listings' clean index query is cached; the proxy sets `no-store` on any query the page reads, and its header wins over next.config's. Only known products (the in-memory catalogue list, `lib/product-handles.ts`) go to the product twin, so no 404 becomes an ISR entry (#1482: before, every made-up `/{slug}` was stored, ~200 KB each); an unknown path's product lookup is uncached, and a product lookup gives up after 5 s. Unknown paths the proxy can judge get a complete server-rendered 404 page (#1667, `missingRoute` in `lib/query-route.ts`); every `notFound()` inside a page is still Next's error shell (`__next_error__`; ADR 0006 lists which); a dynamic API before `notFound()` in an ISR route is a 500, not an uncached 404. Guides, authors and showrooms (#1484): only published slugs and existing listing pages go to their ISR routes; any other one goes to a per-request twin (`app/[locale]/%5Fq/{guides,author,stores}`), using the known slugs in `lib/known-slugs.ts` (set by `guideCatalogue()` and `loadShowroom()`, so they follow `cms:posts`/`settings`; a new article renders per request once, then is cached). While the product list is missing (cold start), every path renders per request, real products included (#1482 regression in v0.33.0: the earlier handle-shape fallback stored each cold-start 404 as an ISR entry, each rendered in 20–25 s while the list loaded), with a log line if still missing 5 min after start; a per-request render reads the list in memory only, for at most 0.5 s, never the walk fallback (the mega menu then has no counts), ISR renders still wait for it. **Next upgrade check:** `lib/nav-menus.ts` tells the two apart with Next's private `next/dist/server/app-render/work-unit-async-storage.external` (`type === "request"`); after a Next upgrade confirm the path and store types still exist (`e2e/tests/cold-start.spec.ts` fails if a 404 waits again); `findProduct` skips segments that cannot be handles once the list is loaded (with no list it looks everything up, so staff-typed or Unicode handles still work). Unknown-slug twins are sent `no-store`, not the guides' `s-maxage=600`. Dotted paths (#1486): the proxy matcher skips any path with a dot, so a `next.config.ts` `afterFiles` rewrite (`lib/dotted-paths.ts`) sends every dotted path no file or static route answers (`/wp-login.php`, `/.env`, `/en/guides/x.php`) to a per-request 404 (`app/[locale]/%5Fq/missing`); real files, `/_next`, and the dotted route handlers (`/feeds`, `/sitemaps`, `/brand-icon`, `/api`, `/cms`) are untouched. The 404 is sent `no-store`; the guide/author edge rules (`cmsEdgeCacheRules`) skip dotted paths, else their `public, s-maxage=600` would win (a `/brand/<file>` miss keeps the logo rule's day-long header). A new dynamic route handler serving dotted paths must be added to `DOTTED_ROUTE_PREFIXES` (`e2e/tests/dotted-paths.spec.ts`). A `listing`/`catalog` revalidation makes the proxy reload its category list; `search:reindex` ends with a `listing` revalidation. **Cloudflare (arvexit.com, 15 Dec):** rule "Shop pages (respect origin s-maxage)": Edge TTL follows the origin's Cache-Control (bypass without one), no `rsc`/`next-router-prefetch` requests, no 5xx stored, Browser TTL bypass; ADR 0006 §2 "As built". Ad tags (`utm_*`, `fbclid`, `gclid`) do not count as a query (`lib/query-route.ts`). A new top-level folder in `app/[locale]` must be added to `OWN_ROUTES` (a unit test fails otherwise). `e2e/tests/catalogue-cache.spec.ts` fails if these pages go `no-store` again.
- **Whole-catalogue list in memory (#1455, 19 Dec):** pages never call `listProductsForSitemap()` directly; they use `catalogProducts()` from `lib/data/catalog-memory.ts` (loaded by a timer from `instrumentation-node.ts`, reloaded after a `listing`/`catalog` revalidation and every 10 min). Reason: an ISR render waits for a stale `unstable_cache` entry, so the whole-catalogue walk made the first product page or 404 after each revalidation take 4–9 s live. `deploy.sh` warms `/`, `/bn`, one made-up 404 path (#1482: live, the first 404 after a deploy took ~20 s, later ones 0.5 s; cause not found locally), 10 categories and 20 products after the smoke test. **Owner, Cloudflare (#1447):** set Browser TTL to "Respect origin" in the "Shop pages" and "Shop icons" rules; "Bypass cache" appends `no-store` to cached GETs (ADR 0006, runbook `cache-purge.md`).
- **Mega menu columns on demand (#1455, 19 Dec, branch `perf/lighter-shell`):** the v2 desktop mega menu's link columns, except Top brands, are no longer in every page's HTML and RSC payload. Each panel keeps its trigger, its **Top brands** column (brand landing links stay crawlable sitewide, owner 20 Dec), its promo tile and its footer (summary and "Show all <category>" link) in the HTML. The columns come from `GET /api/mega-menu/<locale>` (ISR, same data, tags and 10-minute safety net as the layout, via `lib/nav-menus.ts`; allow-listed in Caddy's `@public_api`). `MegaMenuEscape` fetches them when the pointer or focus first reaches the bar, or when a desktop-wide page is idle, and opens a panel once they are in. Without JS, a panel shows its brand links and footer link. Sub-category links stay in the HTML through the phone menu. A published CMS menu has no generated brand column, so all its columns load on demand. Header V1 is unchanged.
- **Security:** never bypass site bot protection (no spoofed user agents, no browser extensions to scrape Hikvision). Never use TMEBD’s current website as a data source: it’s a dummy site.
- **Figma AI credits** are the user’s. Use them only for illustrations, never for product photos.

## 5. Open items / waiting on the client
- **Visiting cards:** placeholder contact details in Figma must be fixed before printing.
- **Values to confirm later:** PSU specs. (Arvex baluns are sold per pair, #116.)

## 6. Next steps
Work comes from §0-dec27, then the milestones in §0-dec24 and their issues. The lead runs `python3 tools/status/status.py` at the start of each session, briefs agents, reviews and merges (`docs/WORKFLOW.md`).

## 7. Gotchas for the backend, GitHub and Figma (3 Dec 2026)
- Medusa v2 core RBAC and audit logs need a **paid Enterprise licence**; under the no-paid rule we build a minimal RBAC + audit ourselves. Staff log in by email; core has staff MFA (TOTP). Customer phone login is a custom `phonepass` provider.
- Most mobile frames (M13–M44) exist only on the generic page 47:19611, not on TMEBD mobile 283:1160.
- GitHub: create issues with ~3 s spacing; a sub-issue link can succeed even when the call times out (re-link returns HTTP 422, which is harmless).
- Figma MCP screenshots are rate-limited; exports of hundreds of frames take hours.

### Backend gotchas (backend4, 3 Dec)
- **Medusa 2.23 middleware order:** our route middlewares run **after** core body validation, so a change to the request must go on `req.validatedBody` as well as `req.body` (see `staffOwnsNoindex`).
- **Events:** use the inventory **module** events (`inventory.inventory-level.*`, `inventory.reservation-item.*`). They fire on every path (admin, checkout reservations, the stock-count import); the workflow names (`inventory-level.*`) do not. Our own modules emit no product events, so their workflows end with `syncSearchStep` (re-index, plus storefront revalidation once #749 lands).
- **Meilisearch v1.59:** `filterableAttributes: ["attrs"]` makes every nested `attrs.<key>` filterable; the pattern `"attrs.*"` does **not** match nested keys. The backend key is limited to `products`, so a reindex updates in place (no swap to a temp index).
- **Stock in the Store API:** only `stock_state` (`in` | `low` | `out`) plus `low_stock_qty` when low; `inventory_quantity` is always stripped. If the stock lookup fails the answer is 503, never a list without states.
- **Expected state (issue 319, backend only so far):** `stock_state` stays `out`; a sold-out product or variant with an open expected restock record whose date has not passed also carries `expected_date` (`YYYY-MM-DD`) in the Store API and the search document. Records are kept through `/admin/expected-restocks` (`stock.view` / `stock.edit`, audited; receiving adds the stock). Still to build: the admin screen (product widget, Demand "Add to PO" #320) and the storefront's "Expected ~date" text (EN + বাংলা); until then no shopper sees a difference. Details in `docs/architecture/modules-and-apis.md` §1.4.
- **Expected restocks in the admin (issue 319):** the product page has an "Expected restocks" widget (`src/admin/widgets/product-expected-restock.tsx`, side column, EN + বাংলা): open records, the latest received and cancelled ones, and for `stock.edit` add, edit, cancel and receive. The location is chosen when receiving (the record has none), from the locations the staff member may use. Demand "Add to PO" (#320) is still to build.
- **Private files:** exports and product-import chunks go to the private R2 bucket by filename. Staff download them through `GET /admin/files/download?id=private/<name>`, which checks the export key on every click. `GET /admin/uploads/private%2F…` is the only admin path where the guard accepts an encoded `/`.
- **Notifications:** for roles without `customers.view` + `orders.view`, the list is forced to `channel=feed`, because core returns customer emails on other channels to any admin.
- **Admin shell reads** (`/admin/modules`, `layouts/*` GET, `search-indexes`, `cloud/announcements`) are open to all staff. Denying them made the dashboard retry in a loop (#739).
- **Tests locally:** `DATABASE_URL=postgres://technova:technova@localhost:5432/medusa CLIENT=tmebd pnpm --filter @technova/backend test:integration` with the compose services up. The suite needs the 4 GB heap now set in the script (CI ran out of memory at 2 GB). `search.spec.ts` creates and deletes its own Meilisearch index.
