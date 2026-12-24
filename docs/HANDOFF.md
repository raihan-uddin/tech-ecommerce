# Project handoff: white-label tech store (TMEBD + Arvex)

**Last updated:** 24 Dec 2026. **Live:** Arvex runs v0.35.0 since 24 Dec 2026; v0.35.1 is built and waits for its deploy; what is merged after the tag waits for the next release. TMEBD is not live yet. Read this first in any new session. **Start with §0-dec24**, then §0-dec19-access and §0-dec19, then §0-dec18-afternoon, then §0-dec18, §0-dec17-evening, §0-dec17, §0-dec16, §0-dec15-campaigns, §0-dec13-evening, §0-dec13-postlaunch, §0-dec13-night, §0-dec13, §0-dec12-plan, §0-dec12-371, §0-dec12 and §0-dec7, then §0-night, §0-pm, §0, §0b (the 4 Dec launch-code handover) and the linked docs. Releases v0.3.0 to v0.9.0 (14–15 Dec) are in `gh release view <tag>`.

## 0-dec24. Merged on 23–24 Dec 2026 (short; details in the linked documents)

**Orders, parcels, returns**
- **Status emails (#508):** Out for delivery, Order delivered and Delivery attempt failed, once per parcel and status, on by default, each with a switch under Settings → Notifications. None for a store pickup.
- **Review request email (#559):** off until staff switch it on; hourly job, 3 days after delivery (1–30), accounts only, never for old orders. The link ends in `#write-review`, which the product page does not open yet. Staff can record that someone wants no more of these emails (#1785).
- **Returns (#230, #346):** a signed-in customer can ask for a return within "Replacement period (days)" (Business settings; empty = not offered). Staff get an email, receive the goods and refund or exchange; nothing is refunded automatically. Return reasons are seeded. The form's Figma check is pending (#1609).
- **Exchange and phone orders with Medusa's own screens (#346, #348):** an exchange reserves the replacement only when it has an outbound delivery method. A converted draft order already has one unpaid payment: mark that one paid, do not add a second. Tested over the admin API, not yet clicked through on staging.
- **Pickup hold (#524):** built, off for both clients (`payments.pickup_hold_hours` empty). When on, unpaid and unpacked pickup orders are cancelled after that many hours, counted from the switch-on for older orders. An expiry that is undone leaves the order payable (#1790).
- **Cash of a parcel (#1744, #1750):** the first packed parcel still in the order collects all of it, the others 0; the amount is saved when the parcel is booked or shipped. Read it only through `parcelCod`; `null` = staff must check.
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

## 0-dec19-access. Medusa's admin can run without Cloudflare Access (owner decision, 19 Dec 2026)

The owner finds the emailed Access code too annoying and decided to take Access away from the admin, knowing it exposes Medusa's login page to the internet. PR #1474 (with the security review's fixes).
- **Switch:** `ADMIN_ACCESS` in the server env file (default `on` = unchanged). With exactly `off`, Caddy's `admin.` host skips the `forward_auth` check (#676) for Medusa's admin only; any other value keeps it (fail closed). **The CMS (`/cms`, `/_next`) stays behind Access in every mode** (Payload has no second factor), so it needs a path-scoped Access application before the host-wide one goes. Caddy reads the value at start: recreate (`up -d caddy`), not reload.
- **deploy.sh with `off`:** refuses without `AUTH_MFA_ENCRYPTION_KEY` (now passed to the backend; staff can enrol TOTP), while the CMS runs with no account, and while any staff account has no two-factor (override `ADMIN_ACCESS_ALLOW_NO_MFA=yes`, logged every deploy); the smoke test expects Medusa's login, `robots.txt`, `/cms` 403 and logs `⚠⚠⚠ … NOT behind Cloudflare Access` every deploy.
- **Limits (both modes, IPv6 by /64):** staff sign-in and `/auth/session` 10/min + 40/h per IP; failed logins 10/IP and 5 per email **per network** (/24, /64), 50 per account overall (no lock-out of the owner from elsewhere); `/auth/mfa/*` 5/min + 20/h (core voids a challenge after 5 wrong codes, pinned); reset 10/IP + 3/email per 15 min; register 5/IP/h; verification 10/IP/15 min; CMS login 5/min + 20/h and CMS forgot-password 10/IP + 3/email, on the decoded route. `admin.` sends noindex and a disallow-all `robots.txt`.
- **Order and owner checklist** (strong unique passwords, remove unused accounts, everyone enrols two-factor, Cloudflare rate-limit rule, clearing a lock in Redis): `docs/runbooks/cloudflare-access.md` "Turning Access off". Forcing every staff member to enrol is #289 (Medusa cannot); until then deploy.sh refuses `off` while anyone has not enrolled. A locked account: `infra/scripts/clear-staff-lock.sh <env-dir> <email>`.
- The staff sync (#1416) keeps the **Shop staff** group up to date and logs that Access is off. Keep `CF_ACCESS_*` in the env file.
- The §2 decision "Admin protection: Cloudflare Access" is now optional per installation for Medusa's admin.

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

## 0-dec18-afternoon. v0.17.0 + v0.17.1 live; Cloudflare staff sync; returns policy; wiki (18 Dec 2026)

**Live on Arvex: v0.17.1** (tag on 046ca33c, deployed 07:54 UTC). v0.17.0 (5dbc8a54) went out at 06:50 UTC. Both passed CI on `main`, the deploy smoke test and live checks.

**v0.17.0 holds:**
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

**v0.17.1 holds:**
- **#1417:** the admin's "Forgot password" now emails staff a reset link (`auth.password_reset`, `actor_type user`, switched-on accounts only, 15 min). Tested live on the owner's account (201, sent; awaiting the owner's inbox confirmation).
- Stale docs fixed: Lighthouse on main only, no staging, Node 26, the lead merges, architecture status, staff guide roles.

**Search Console (owner, 18 Dec):** 2 non-critical Merchant listings issues are fixed by #1413 (validate after a recrawl). Product snippets "review/aggregateRating" come only from real reviews (#1411, no code). Indexing (#1412) was checked:
- the 273 noindex pages are by design (no photo, or `/bn` untranslated);
- robots 2 = filter + search; redirect 1 = http→https;
- **do not "Validate fix" the noindex row.** Photos are the lever.

**Staff:** the TMEBD CEO is invited as **Manager** and is in the Shop staff group. **Owner to do:** Resend the invite (it predates the invite email), then change the role to Owner after acceptance (Owner cannot be invited directly, by design).

**Search Console metrics setup (half done, 18 Dec):**
- Done: Google Cloud project `arvex-seo`, Search Console API enabled, and a service account with no project roles.
- **Left:**
  1. Add the service account as a **Restricted** user in Search Console. It failed with "email not found", which is Google propagation; retry later.
  2. **The owner** creates the JSON key and pastes it with property `sc-domain:<domain>` (the lead must not create or handle the key).
- Bing key is optional; the SEO Center does not call Bing.

**Wiki (owner, 18 Dec):** github.com/<repo>/wiki, **public**. 45 pages: staff guide (12), admin screens (23), developer guide (9), Home + sidebar. Drafted by 3 helper agents, reviewed and scanned for secrets by the lead. Wiki repo: `tech-ecommerce.wiki.git`. **Update it when features change.**

**Open:**
- Grok 3 staff-access PRs: #290 in PR 1610 (security review each); the others not started.
- **Staff session revoke rule (#290, PR 1610):** switching an account off sets `staff_security.sessions_revoked_at` to the start of the next second (never cleared). `/admin/*` answers 401 to a bearer token whose `iat` is before it, and to a cookie session made before it (`staff_signed_in_at`, ms); 403 "switched off" while the account is off. `/auth/*` drops such credentials, and every credential of a switched-off account, so nothing can be refreshed or made into a session. It also cancels pending invites that person sent and deletes their MFA factors and recovery codes (audited). Assigning the Developer role only ends sessions. **Not revoked:** a password-reset link issued before the switch-off (the account answers 403 while off). Payload access: #292.
- Photos for 587 products.
- Recheck Search Console counts in about 2 weeks (#1412).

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

## 0-dec18. Overnight 17→18 Dec: v0.13.0 → v0.16.0 live, Grok sessions, settings merge bug (18 Dec 2026)

**Live on Arvex: v0.16.0** (tag 21bb9200, deployed 21:45 UTC 17 Dec). Releases tonight, each tested on `main` and checked live:
- **v0.13.0:** #1382 builder System before Cameras, camera list follows the system (99 analog / 165 IP instead of 289), best 8 + filters; #1378 (#1377) indoor default no longer the 1MP camera (2MP ৳400), recorder-check wording, "1 disk bay", cable in metres.
- **v0.14.0:** #1383 Quick quote extra places as a [−] n [+] stepper; #1380 "+ Compare" on similar products; #1384 CI by area.
- **v0.15.0:** #1392 blog/buying guides (Payload; **invisible while the CMS is off**: routes 404, no links, no sitemap); #1381 All Brands one-track A–Z bar; #1394 (#1379) cable/conduit in metres in cart package and PDF quote, a length counts as one item ("Your cart (108)" fixed); #1391 midnight-safe price-pill e2e.
- **v0.16.0:** #1393 nightly **SEO issues report** (admin SEO page; job 03:45 Dhaka, first run expected 18 Dec night); #1396 feed exclusions report and Dhaka/outside shipping in the Google feed, `/feeds/status`; #1400 **settings save replaces the value** (see below); #1399 backend integration timeout 25→40 min; #1398 GA4 runbook.

**Feed status on live (v0.16.0):** 475 products in the Google feed, **587 left out for no photo**, 33 noindex, 14 per metre. Photos are the biggest feed/SEO gap. Feeds are still **not submitted** (Merchant Center waits for the stock count).

**Settings merge bug (fixed in #1400):** Medusa's generic `updateShopSettings` **deep-merges JSON objects** (probed on Postgres: a removed key, even nested, stays; arrays and scalars are replaced). The settings workflow (save and undo) now uses `replaceSettingValue` (`lib/shop-setting-value.ts`, one UPDATE, row kept). **Any new code that writes a `shop_setting` value must use it**, not `updateShopSettings`. `indexnow.ts` still updates (fixed-shape log, harmless). Test helpers: #1401 (PR open).

**Grok sessions** (5 running, the owner prompts them; the lead reviews and merges). Brief scopes are in §0-dec17-evening; Grok 5 = SEO Center (#529 plan with the lead's conditions on the issue). State at handoff:
- Grok 1 (category/search): #1381 merged (lead wrote its e2e).
- Grok 2 (product page): #1380 merged (lead fixed its stale e2e).
- Grok 3 (staff access): all six plans got the lead's decision on 18 Dec (#290 opt 1 first; #288 opt 2 = cookie stays 10 h; #289 opt 1; #287 **opt 2 = custom roles cannot hold staff.manage, cost.edit, customers.export, audit.export, refunds.create**; #293 opt 1; #291 design only). No PRs yet.
- Grok 4 (blog): its 5 stacked PRs were replaced by the lead's #1392 (merged). Continue from `main`.
- Grok 5 (SEO): #1393, #1396, #1398 merged. **#1395** (SEO Center screen) needs a `main` update + conflict fix. **#1397** (metrics) **changes requested**: drop OAuth for a read-only service account, no `business.manage` scope, Business Profile as "awaiting access", 403 tests per write, Run-now cooldown.

**Worktrees:** Grok 5 worked in the main checkout (`tech-ecommerce`) on 17 Dec and switched its branch; the lead now works in `~/PycharmProjects/te-lead`. Every agent needs its own worktree.

**Gotchas from tonight:**
- The backend integration suite now takes 20–24 min; if it nears 30, split it into two jobs.
- `pnpm install` in a fresh worktree also needs `pnpm -C packages/tokens build` before storefront tests, and `pnpm typecheck` (not bare `tsc`) for route types.
- Local integration tests work against the `technova-postgres-1` container: `DATABASE_URL=postgres://technova:technova@localhost:5432/medusa CLIENT=tmebd TEST_TYPE=integration npx jest --runInBand <spec>` in `apps/backend`.

## 0-dec17-evening. Builder P0 hotfix v0.12.2, builder fixes in flight, Grok sessions, CI by area (17 Dec 2026)

**v0.12.2 is live on Arvex** (tag dfc0171c, PR #1375, deployed ~21:05 Dhaka). The owner found "Prices couldn't be loaded" on every builder step after the first answer:
- **Cause:** the storefront sends `seen_prices` on every re-price; the backend's `EvaluateBody` (strict zod) did not list it, so every re-price was a 400. The go-live check only loaded pages, so it never re-priced. **Fixed** in the validator (bounds match the storefront filter), with unit and integration tests.
- **Also fixed:** steps ticked the last *priced* result (System, recording, days, cable), so a new click showed the old tick while pricing was pending or failed. Now a stale result has the shopper's own choices laid over it (`chosenAnswers`); once fresh, the engine's answers win (it derives `system` from the camera picks).
- **Verified live in a browser:** a change re-prices, the System tick follows the click, the Review step loads. The storefront logs show no "package builder call failed".

**Merged, not yet released:** #1378 (closes #1377):
- indoor spots now take untagged cameras (the default package no longer uses the only tagged-indoor model, a 1MP); outdoors needs an outdoor/both tag or IP66+;
- a swap keeps the mount;
- data gaps are reported per mount;
- the recorder check has no nested brackets;
- "1 disk bay";
- cable/conduit reads "· 125 m" (BN "মি.");
- the summary context line is not link blue.

Every camera showing as in stock is **by design** (stock tracking is off on Arvex until the stock count).

**Open PRs at handoff** (all checks running, none failing):
| PR | What | Next |
|---|---|---|
| #1382 (closes #1376) | **System before Cameras**; camera options follow the system (hybrid: both), no price-on-request, best first by priorities, `Option.brand`; list shows the **best 8 + "Show all"**, chips for MP band / brand / colour at night (owner decisions 17 Dec, on the issue). Reviewed, fixes in. | Merge when green → with #1378 and #1383 tag **v0.13.0** (feat = MINOR) → deploy → live check |
| #1383 | Quick quote "extra places" as a labelled [−] n [+] stepper (owner: the old "+" text link was hard to find) | Merge with #1382 |
| #1384 | **CI by area** (owner decision): backend integration only for backend/shared/clients/lockfile/CI/unknown paths; e2e + CMS smoke only for storefront/e2e/ui/tokens/shared/clients/lockfile/CI/unknown; Lighthouse moved to push on `main` + manual. `docs/WORKFLOW.md` updated. | Merge when green |
| #1380 (Grok 2, #192) | "+ Compare" on the similar-products side list (Figma 198:3847). The lead pushed the stale e2e test fix to the branch. | Re-check CI, look at it on a local build, merge |
| #1381 (Grok 1, #166) | All Brands A–Z one-track bar, sticky below `lg`. Required checks are green. | Waiting on Grok's e2e test (asked on the PR); lead does the Figma side-by-side (252:44101) |

**Grok sessions (owner, 17 Dec):** four Grok sessions work in parallel; the lead reviews and merges every PR. Each has its own worktree. Briefs, given to the owner (paste-ready):
1. Milestone 3 (category, filters, search): #162, #166, #165, #151, #153.
2. Milestone 4 (product page): audit first, then gaps: reviews/Q&A #188–#191, #325–#327, PDP #168 children, compare #192, #183.
3. Staff access (backend + admin only): #290, #288, #289, #287, #293; #291 plan only. They post a plan and wait for the lead's 👍 before anything with a migration or login change. **Security review on every PR.**
4. Blog and guides on Payload (CMS stays **off** in prod: blog routes 404, no links): #516, #519, #522, #525, #145.

Kept out of all four briefs: the Package Builder (the lead's area). Grok PRs so far have no screenshots (no browser), so check them on a local build before merging. When the lead pushes to a Grok branch, say so on the PR (Grok must `git pull` first).

**Issues filed today:** #1376 and #1377 (above), #1379 (cart package group and PDF quote still show cable as a bare count).

**Gotchas from today:**
- **Deploy:** the server's repo copy is a **detached checkout of the last tag**, so `git pull` fails. Run `git -C ~/tech-ecommerce fetch --tags origin && git -C ~/tech-ecommerce checkout vX.Y.Z`, then `deploy.sh /srv/arvex-prod vX.Y.Z`.
- **Token lint:** `tokens/no-hardcoded-values` reads an issue number like `#1377` in a storefront **test or source string** as a hex colour. Write "issue 1377" instead (comments are fine).
- **Strict request bodies:** a new field the storefront sends must also be added to the backend's zod body, or every call fails with 400. A unit test on the body now guards `seen_prices`.
- **Local `tsc`** in the storefront and backend reports missing Payload / qrcode / svg-to-pdfkit types on this Mac. These are pre-existing; CI is clean. The cms-* and web-manifest vitest suites fail locally for the same reason.

## 0-dec17. CCTV Package Builder is live on Arvex; v0.12.0 and v0.12.1 (17 Dec 2026)

**Owner, 17 Dec ~13:00 Dhaka: "now deploy... and enable the cctv build on production".** Done:

- **v0.12.0** (tag on `main` 58ee11f9): the builder work of milestone 10 (Bangla, phase B gaps, cart package group, PDF quote, installation by phone, Wi-Fi/4G cameras, step 1 questions, step 6 cable stepper, phone package bar, one-line package in cart/checkout), plus media library + PDF documents (#808), audit CSV export and History (#732), staff invites with location scope (#752), tablet 834 px fixes (#729), photo batch 2, 35 verified maker specs (#74). **Three additive migrations:** `Migration20261217063000` (media `media_item`), `Migration20261217061500` (staff-invite `location_id`), `Migration20261217061501` (staff-rbac `location_id`). No new env vars. Notes: `gh release view v0.12.0`.
- **v0.12.1** (tag 85acf2c2): #1360 (#1336) step 2 "What matters most" chips (priorities + colour at night + audio in one row) and the spare-channel note. Live 17 Dec 13:49 Dhaka.
- **Catalogue load on Arvex after v0.12.0** (backup `arvex-prod/db/manual/20261217T070122Z` first): merged file rebuilt from the v0.12.0 inputs with `--from-snapshot` (the 16 Dec ERP snapshot), streamed into the backend container, dry run → load → second run. Result: **0 product creates/updates (no price changes)**, `power` options +solar/+battery/+usb_5v (loader step 3c, #1369), `connection` and `hdd_surveillance` created; live values connection 63, power 43, hdd_surveillance 4. `flag-product-checks.js apply`: 21 more products flagged (none drafted). Search reindexed: 1,109 products.
- **Builder dry run on the live snapshot:** 36/40 builds ok, no anomalies; the 4 incomplete are the 32-camera IP builds (one PoE switch cannot power 32 cameras → #1353).
- **Switch-on:** the builder is on **at runtime**: shop setting `theme.flags.package_builder = true` (saved through `updateShopSettingWorkflow` as the system, storefront revalidated). `clients/arvex/client.json` `features.packageBuilder` stays `false`; the runtime flag wins. **To switch off:** Admin → Settings → Theme & layout → untick the builder. The admin is behind Cloudflare Access, which the lead cannot pass; it used a one-off `medusa exec` script in `/tmp` of the container (removed afterwards). Error/404 pages still read `client.json`, so they show no builder link (minor).
- Live check: `/package-builder`, `/bn/package-builder`, quick quote (4 cameras ৳19,630, "Installation: price confirmed over the phone", all checks passed), PDF quote routes answer.

**Open for the owner (switch-on checklist #572):**
1. **Cloudflare rate-limit rule** (the Free plan has one): the expression is in `infra/README.md` §5b (#709). `/api/builder/quote` is limited by the backend.
2. Staff told about the Hero C banners and the call-back requests (admin handles call-backs; no response time promised).
3. `deploy.sh` cannot verify the private bucket: Cloudflare → R2 → `arvex-private`: public access off, no custom domain (or set `CF_ACCOUNT_ID` + `CF_R2_READ_TOKEN` so it checks).

**Lead to-do:** Figma side-by-side before closing #1343 (PM-01 228:9146, Bangla 250:16528) and #1340 (P-02d 240:12139, Bangla 258:33536); open the Builder rules and media library screens in a browser (needs the owner's Access session). Remaining milestone 10 issues: #1353 multi-switch, #1352 data gaps, #1344 camera groups, #1341 rack/monitor add-ons, #1339 step 5, #1338 option cards, #1337 step 3 cards, #1334 umbrella, #610 leads, #600/#603 share, #607/#225 saved packages, #569 insights, #1072, #575/#572/#592/#594/#598/#566/#545 (umbrellas or awaiting QA boxes). Cleanup later: old worktrees (`~/.gemini` Antigravity, scratchpad `wt-*`, `tech-ecommerce-wt-*`).

**Agents:** owner rule 17 Dec: **no new agents and no new agent work until the owner says** (memory `feedback-agent-concurrency`). The lead reviews, merges and does small fixes itself.

**Gotchas from today:** the catalogue loader needs the git-ignored `data/tmebd/builder_attributes.csv` and `products_raw.tsv` next to `data/arvex/.out/erp_snapshot.json` in whatever checkout builds the merged file. Scripts copied into the backend container must go to `/tmp` (the image is read-only) and resolve `@medusajs/framework/utils` with `require.resolve(..., { paths: ['/app/apps/backend/.medusa/server/src'] })`. `backup.sh` is run from `~/tech-ecommerce/infra/scripts/` (not from `current-release`, which is a file).

## 0-dec16. Crash fix, CMS foundation, Figma matches, photos and SEO copy (16 Dec 2026)

Same rule as below: no hostnames, addresses, keys, account ids or personal emails here.

**Releases on 16 Dec** (`gh release view <tag>` has the full notes):
- **v0.9.1:** city thanas, QA fixes #1275–#1279, inline phone checks on every form, product card stories, hero carousel progress bar, area combobox, stock-alert polish (#731).
- **v0.9.2:** **storefront restart under crawl load fixed** (incident #1306, PR #1309), and the Bangla shop name in LocalBusiness JSON-LD on `/bn` (#1305).
  - The container healthcheck now calls `/api/health` (process only, internal), and the deploy smoke test loads the home page.
  - The proxy's redirect and top-category lists never hold a request more than 300 ms.
  - `process:` log lines give the start, memory warnings and the exit cause. After a restart, run `dc logs storefront | grep "process:"`; no `process:` line before the new start means a SIGKILL.
  - Load test in `perf/crawl/`.
  - Env change on the server: storefront memory limit **1536m** (heap stays 768 MB).
- **v0.10.0:**
  - **Forms keep what was typed** after a failed submit (shared `useKeptForm` in `@technova/ui`, #1311). Errors clear on edit.
  - The shared `PhoneInput` caps a BD number's digits, including the `+880 0…` and `00880` forms.
  - "Needed by": click-to-open picker, no past dates, at most 2 years ahead (browser and server).
  - One shared **NoPhoto** placeholder everywhere a product photo can be missing (#1310).
  - **Payload CMS foundation, switched off** (#1308, see below).
- **v0.11.0** (releasing):
  - discontinued products with a successor link and an optional 301 (#179, #1312, #1318);
  - compare tool to Figma T-05 and M12 (#1320);
  - X vs Y pages to F-49/T49/M29, with admin-written content (#1322);
  - wishlist Share List and Add All to Cart (#1319);
  - admin products overview cached by a DB fingerprint (#1321: about 1.1 s to milliseconds);
  - product SEO widget: canonical override, Merchant Center switch, GTIN/MPN, SERP preview (#1323);
  - dark-mode admin login logo (#1317).
  - Migrations: `attribute.better` and `comparison.content`, both nullable.

**CMS (Payload) — merged, OFF.** Owner decisions are in issue #1308 and in `docs/sprints/cms-payload-plan.md`:
- **Where it runs:** admin at the admin host under `/cms`, behind the existing Cloudflare Access app, in its own `storefront-cms` container (compose profile `cms`) on its own `cms` network.
- **Media:** a **separate R2 bucket** with a public media subdomain and a token limited to that bucket and the server's IP (created 16 Dec; the owner holds the keys).
- **Security:** two security reviews passed (findings 1–10, N1–N7 and N2b fixed). The CMS smoke tests run in CI.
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

**Data and ops done on 16 Dec:**
- **SEO meta** (title and description, EN + বাংলা) for the **115 published products that had none**. Fill-empty only, after a DB backup. Admin "Missing SEO" went from 188 to 73; the rest are drafts.
- **Photo batch 1:** 92 official images for **42 products**, built with `media build`, uploaded with `media upload` and attached on the server with `attach-images.js`. Sources are logged in `photo-sources.csv` (#1325). About 590 published products still have no photo.
- **222 macOS `._*` junk files** deleted from the product photo bucket.
- **Cloudflare cache rule** for `/api/search/suggest`: follows the origin's `Cache-Control`, since #162 `public, max-age=60, stale-while-revalidate=600` without `s-maxage` (Cloudflare serves no stale copy with it). To check on the live zone after the deploy: a prefix asked again after 1 to 11 minutes answers `UPDATING`.
- **Live GTIN count:** 0 products have a GTIN, so the new check-digit rule removes nothing from the feeds.
- **Daily status report:** regenerate it on demand with `gh workflow run daily-status.yml`.

**Process lessons:**
- **Local release gate:**
  - Failures under machine load are usually false. Re-run the failing file alone on the gate commit before deciding.
  - Ask agents to pause local e2e while a gate runs.
  - A merge to main during a release cancels main CI.
- **Merge scripts:** never `pgrep -f` for a pattern the waiting script's own command line contains (it waits on itself), and don't grep release logs for `exit 1` (the gate prints "e2e exit 1" per client). Run merges as one sequential chain.
- **Upload commands:** the owner prefers giving one command. Secrets go in a private local env file the owner edits (`~/.arvex-r2.env`, mode 600); Claude only checks lengths.
- `medusa exec` scripts copied to `/tmp` must `require.resolve(..., { paths: ["/app/apps/backend"] })` for Medusa packages.

**Open (owner unless noted):**
- Wishlist screenshot sign-off (#196).
- CMS switch-on (above).
- Staff: "higher/lower is better" on number attributes; "Our verdict" texts for comparison pages.
- **Photo batches 2+:** allowed hosts, distributor packs or own photos only. 11 batch-1 products had no exact match.
- 9 products with thin source data need better descriptions (list on #1313).
- External checks: Merchant Center (#504), Meta Commerce Manager (#510), production Lighthouse (#1098).
- **Lead:**
  - #1316: discontinued follow-ups (Antigravity);
  - #1324: warn about canonical targets that are noindex or redirected;
  - #912, #303, #304 remaining parts (#304 code merged; boxes to verify).
- TMEBD launch date and host still open (#96).

**Package Builder: installation priced by phone (#1328, 16 Dec, owner decision).** Admin → Builder rules → Installation pricing: *By price bands* (the default; the bands, the above-15-ft extra and the engine behave as before) or *Confirmed by phone*. With phone the engine returns `installation.mode: "phone"` with no amount, `totals.installation` is null and `totals.total` is the parts only; the survey fee is never shown (`survey.fee` null); no band survey quote; travel and height are not asked in step 6. Every surface (summary, review step, Quick quote, ready-made packages, the hub note) says "Installation: price confirmed over the phone", EN and বাংলা, with no amount and **no response time anywhere** (a test scans the builder copy). The bands are kept while phone is on. The client's preset is `builder.installationPricing` in `client.json` (Arvex: `phone`; default `bands`): it seeds the setting, and a saved setting without a value falls back to it. Next to the installation line the shop's hotline (a `tel:` link) and a WhatsApp button show on the package summary, the review step, Quick quote and the hub note (both from the business details in admin settings, each hidden when empty), until the request forms (#610) ship. The cart line (#594) must follow `installation.mode === "phone"` the same way. Audit action is the usual `settings.builder.update`.

## 0-dec15-campaigns. Campaign pages and the offers hub (issues 242-244, 15 Dec 2026)

- **Admin → Campaign pages** (setting `campaign_pages`, same pattern as Home banners; Content & SEO can save): slug, title EN+BN, optional intro/terms, start and end in **Dhaka time**, optional hero photo (desktop + phone), a category and/or product handles. New campaigns start switched off (draft = 404). Pages: `/campaign/{slug}` (noindex before the start; after the end 200 with an "ended, see current offers" notice, still indexable) and `/offers` (live campaigns + the live flash deal; empty state and noindex when nothing runs). Sitemap: live campaigns and those ended in the last 30 days. `priceValidUntil` only on a product with a real sale price while live. A home banner may link to `/offers` or a published `/campaign/{slug}`.
- **Coupons on `/offers` (owner, 15 Dec):** only real codes from `GET /store/offers/coupons`: Medusa promotions with a code that staff **published on purpose**, active, inside their campaign dates, budget not used up, no condition but the minimum order. **Opt-in:** a code is private until staff switch on "Publish this code on the Offers & Deals page" in the promotion's **Offers page** card (metadata `show_on_offers: true`). Each card shows the code, the discount from the rule (৳ or %, "selected products", minimum order), the end date and Copy. No codes = no coupon block. Promotion changes reach the hub within the 10-minute safety net (no revalidation hook).
- **Header "Offers & Deals"** (top row and phone menu) shows only while a campaign, the flash deal or a public coupon is live, decided in the layout from the cached reads (same tags, no shorter expiry).
- Owner decisions: one product set per campaign (no category tabs). Left out as unbacked: bank/wallet offers and Figma's other offer types.

## 0-dec13-evening. Arvex is public; releases v0.2.5 to v0.2.9 (13 Dec 2026)

Same rule as below: no hostnames, addresses, keys, account ids or personal emails here.

**Live:** arvexit.com runs **v0.2.9** (deployed 13 Dec, ~15:00 UTC). The pre-launch lock is off; the admin and `cms.` stay behind Cloudflare Access.

**What each release brought** (`gh release view <tag>` has the full notes):
- **v0.2.5:** wishlist (#1191) with price-drop alerts (#1208), compare and "X vs Y" pages managed in the shop admin (#1193, #1211), robots switches (#1218), SEO connections and verification tokens (#1216), `llms.txt` with showroom and categories (#1215), Web Vitals to GA4 (#1217), Lighthouse in CI (#1219), feed cache (#1209), `import-page-content` revalidates (#1210), privacy data map and release runbook docs.
- **v0.2.6:** **origin JWT check for Cloudflare Access** (#1220): Caddy `forward_auth` to the `access-verify` service, so `admin.` and `cms.` refuse requests that did not pass Access even if the tunnel is bypassed. Needs `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` in the env file.
- **v0.2.7:** **Google sign-in for customers** (#1228), admin **Home banners** page (#1230: hero, side and promo banners with photos, links, schedules; save shows within a minute, dates within ~11 min), generated hero and side banners (#1226), optional sign-in panel photo (#1227, #1225), redirects: 410 gone (#1222), CSV import (#1223), 404 log with one-click 301 (#1224), SEO title templates (#1221), LocalBusiness JSON-LD (#1214).
- **v0.2.8:** search relevance (#1234: category first, `quality_rank`, short queries match word starts, brand counts, "/ m" on per-metre cables, no-photo placeholder in suggestions), home category strip = top-level categories only and fuller showroom cards (#1233: "Every day except Sunday", Open now and Today line in Dhaka time, map placeholder, Call and WhatsApp), Bangla summary on `/bn` only (#1231), Notify-me focus race fixed (#1236), photo source log (#1235). **Search was reindexed after this deploy** (1,121 products).
- **v0.2.9:** listings (#1232): hybrid loading (two automatic loads, then a "Load more" button; `?upto=N` restores what was loaded, capped at 240 products; crawlable `?page=N` links kept, visually hidden), filters/sort/chips keep the scroll position, list view rebuilt (no clipping, small "Quick view" button for mouse users only), Quick View on hover only, clear Compare icon with active state, square card photos (owner decision; the Figma ratios are now out of date).
- **Admin → Shop by need** (#1271, unreleased): staff edit the home "Shop by need" tiles (up to 5: category, title and short line EN/বাংলা, order) as the `shop_by_need` setting, same permissions as Home banners; unsaved or "Reset to defaults" = client.json `home.shopByNeed`, a saved empty list hides the section; the photo always comes from the category.

**Owner decisions (13 Dec, afternoon and evening):**
- **Social sign-in:** Google now; **Facebook parked** (#1229 open, built, unmerged). **No auto-link by email** for any provider: a matching email is refused ("sign in with your mobile number, then connect from Profile"); Profile → Security connects or disconnects a provider; disconnect needs another way to sign in left. Security review passed after fixes (phone number fixed once set for Google accounts; 10 s timeouts).
- **Facebook verification route:** Arvex has no documents of its own; it runs under TMEBD's business (sole proprietorship). Meta verification would use TMEBD's existing Meta business portfolio with TMEBD's trade licence and VAT certificate, the portfolio address must match the licence, and the owner's account needs **Full control** on that portfolio first. Personal tax and ID numbers never go on the site or in files.
- **Photos:** a "Photo coming soon" placeholder is better than a wrong or misleading photo. Photos come **only from the maker's own assets** (product pages, media centres, official stores, datasheets), exact model; cropping and background removal allowed; never from other shops or TMEBD's dummy site; never from hosts in `neverFetchHosts` (Hikvision, Dahua) or behind bot protection.
- Category strip: top-level categories only. Showroom times keep Latin digits on `/bn` (earlier decision stands). Load more: hybrid.

**Ops (done outside releases):**
- **Cloudflare cache rule "Cache photos"** (zone → Caching → Cache Rules): `media.` host and `/_next/image*` are eligible for cache, TTL from our headers, Vary normalised. Photos now come from the edge. **Check caching with a GET, not `curl -I`:** HEAD requests show `DYNAMIC` even for cached files.
- **Google OAuth app published** ("In production", External, basic scopes only, no logo so no verification needed). Branding: home, `/privacy`, `/terms`, authorised domain. Keys are in the server env file only.
- **Search suggestions endpoint** `/api/search/suggest` needs `locale=en|bn`; without it the answer is empty by design (do not mistake that for an outage).
- **Photo audit** (all 728 photos checked): 5 wrong photos removed (products show the placeholder and are auto-noindexed), 18 photos added from makers' sites. Automatic sourcing stopped at ~1 usable photo per 10 products. `rembg` lives in a scratch venv only, not in the repo.
- Release scripts that wait for a merge must check the PR is MERGED before tagging (a merge loop that times out still exits 0).

**Still open (owner unless noted):**
- **Photos:** 652 published products have none. Fastest: distributor dealer photo packs (Hikvision, Dahua, EZVIZ, Imou) and shop photos of unbranded items, with the model in each file name or a sheet; the data helper matches, trims, whitens and uploads.
- **Facebook:** Full control on TMEBD's Meta portfolio, then business verification, domain verification (DNS TXT), connect the app, switch to Live; then merge #1229 after its security review, set `FACEBOOK_APP_ID/SECRET`, point data deletion to the backend callback.
- **Product data:** what "Intercom Set TS-500" really is (photo removed); roll length and "per roll" label for the Uniview Cat 6 and Safenet Cat 7 cables; a price for "UTP Cat 6 Cable (per metre)"; per metre or per piece for 7 whole-priced cables; the Hikvision DS-1LN6UU/CCA cable is listed twice (keep one).
- Optional: Cloudflare **Bot Fight Mode**; most of today's foreign traffic was crawlers and scanners.
- Lead: commit the removal of the wrong source photo `data/tmebd/trimmed/1106.jpg`; decide on the long-running local demo stack (`demo` worktree); update the Figma card photo ratio note.

## 0-dec13-postlaunch. First post-launch work, release v0.2.4 (13 Dec 2026)

Same rule as below: no hostnames, addresses, keys or account ids here.

**v0.2.4 contents** (PRs merged or in review on 13 Dec; check `gh release view v0.2.4` for the final list):
- **#1180** admin sign-in: Caddy passes `/auth/mfa/*` and `/auth/verification/*` (Medusa 2.23's admin calls them; Caddy answered 404). Hot-patched on arvex-prod v0.2.3 before the release.
- **#1179** Cloudflare Turnstile on the public forms (contact, notify/price alerts, requests, order lookup, register, reset password, reviews, questions). **Off until** `TURNSTILE_SITE_KEY` (storefront) and `TURNSTILE_SECRET_KEY` (medusa-server) are set. Fails closed on a bad token, open (logged `Turnstile check skipped`) on a Cloudflare outage or wrong secret.
- **#1182** product feeds `/feeds/google.xml` (Merchant Center) and `/feeds/meta.csv`, same price and availability as the product page; only indexable, priced, single-variant products with a known stock state.
- **#1185** every version tag gets a GitHub Release with notes (release.yml `github-release` job).
- **#1190** speed: storefront images build without a backend, so `[locale]` pages are ISR (rendered on first visit, then cached); the shared catalogue data is under its own `catalog` tag and is **served stale and refreshed in the background** after an edit, instead of every page refetching it. Also the 2 MB cache limit fix for the product index, footer contrast, static `/llms.txt`, LCP image priority. Trade-off: an uncached page's first visit during a backend outage is a 500.
- **#1187 / #1188** IndexNow and SEO Center (#511, #523). Pings Bing and the other IndexNow engines for changed indexable product and category pages; admin → **SEO Center** shows the status, "Submit all pages" (once an hour) and the indexable vs hidden product list with reasons. **`INDEXNOW_KEY` is production-only:** set it in the production env (`openssl rand -hex 16`), never staging; pings are also refused when `STOREFRONT_URL` is not a client production domain. After the shop is unlocked and the sitemaps are submitted, press "Submit all pages" once. Weekly owner routine: `docs/runbooks/seo-weekly.md` (#1186).
- **#1181 / #1189** meta descriptions without unbacked "best price" / "official warranty" claims; brand pages get their own intro, why-buy text, FAQ and SEO (admin + `import-page-content`). **Migration** `Migration20261214090000` adds the nullable `brand.content` column: `db:migrate` runs in the deploy as usual.
- **#165** brand hub extras (owner 19 Dec 2026). In the brand's `content` (no migration), edited in the brand drawer (Brands → page text), audited as `brand.content.update`: `official_partner` and `genuine` ticks (the hero badges show only when ticked), `series` chips (label EN/BN + a link to a page of this shop, query allowed, no `/bn`) and `best_sellers` (the staff pick of product handles; only this brand's products, others are refused with a 400 naming them). Best-sellers: `GET /store/brands/:handle/best-sellers` returns at most 10 in-stock, published handles ranked by units delivered in the last 30 days (the #1458 rules, `lib/brand-best-sellers.ts`, one aggregate per hour, no counts or PII); the storefront keeps in-stock ones and shows 5 (4 on phones) when at least 3 are left, else the pick as "Recommended", else nothing.

**Ops gotchas:**
- **Run `search:reindex` after the deploy that brings the search relevance fix (#1234)**: new index settings (category first, `quality_rank` ranking rule) and a new document field; until then search keeps the old order. Runbook: `docs/runbooks/search-reindex.md`.
- **Cloudflare Web Analytics automatic injection must be off** (zone → Web Analytics / Speed settings): it injects `static.cloudflareinsights.com/beacon.min.js`, which our CSP blocks (console error, Lighthouse issue). Do not widen the CSP for it.
- **Stock tracking is temporarily off on Arvex's published variants** (owner decision, 13 Dec) so products can be ordered before the stock count. The list of changed variant ids is saved on the server; **turn tracking back on for exactly those variants after the stock count**.
- **Hold the Merchant Center feed** (do not submit `/feeds/google.xml`) until the stock count is in: availability would be wrong.
- Owner to do: **create the Google Business Profile** for the showroom.

## 0-dec13-night. Arvex is installed and loaded on a real server (13 Dec 2026)

Hostnames, addresses, accounts and staff emails are kept out of this public repo; the lead's private notes have them.

**Owner decisions (13 Dec night):** start on the owner's own existing server instead of paying for one now (a dedicated host before real order volume); contact email **info@arvexit.com**; the owner gave the lead full power to take Arvex live and to publish AI-researched product copy **without per-batch review** (spot-check the top sellers instead), with up to 3 helper agents; Medusa Options and Collections stay unused.

**Server:** the owner's shared staging server (2 vCPU / 5.8 GB, Ubuntu 22.04, amd64). It also runs the owner's other sites (nginx on 80/443, MySQL, Postgres, Redis): **never touch those**, and do not run `bootstrap-server.sh` there (it turns off root login, runs apt upgrade and restarts Docker). Arvex runs as a separate `deploy` user in `/srv/arvex-prod`, release **v0.2.3**, with memory caps lowered in its env file (stack ~0.6 GB idle). To move: back up, restore on the new host, point the tunnel.

**Cloudflare:** Zero Trust Free; tunnel `arvex-prod` with routes for the apex, `www`, `api`, `admin`, `cms` → `http://caddy:8080` (DNS made by the tunnel); login by one-time PIN or Cloudflare; Access policy "Arvex staff" on two applications: **Arvex admin** (`admin.`, `cms.`) and **Arvex shop pre-launch lock** (apex, `www`, `api`). SSL Full (strict), Always Use HTTPS on. R2 buckets `arvex-media` (custom domain `media.`, transform rule "media: no sniffing, no scripts"), `arvex-private` (checked: no public URL, no domain), `arvex-backups`; one Object Read & Write token per bucket. Search Console domain property verified by the owner.

**Backups:** nightly and before every deploy, encrypted to the owner's age key; **restore tested** 13 Dec (dump decrypted on the owner's machine, restored into a scratch Postgres: 1,221 products, 33 categories). The key is a classic X25519 key: the server's age 1.0 cannot use age 1.4's default post-quantum keys (`age-keygen -pq=false`).

**Data on the server:** catalogue (1,221 products); Arvex's own copy for all 1,033 published products (`clients/arvex/import/copy.csv`, #1176); product notes, Bangla summaries and SEO for the same products and text for all 32 categories (`import-page-content`, #1174); photos for 463 products; search reindexed. 438 products are indexable (photo + own copy), 437 in the product sitemap.

**Gotchas found on the first real deploy:**
- **Admin sign-in** needs `POST /auth/session` through Caddy (#1173, in v0.2.3). Symptom: the login form spins and resets.
- **Publishable key:** Medusa creates its own "Default Publishable API Key" at first start. `MEDUSA_PUBLISHABLE_KEY` must be the seed's **"Web storefront"** key (linked to the `web` sales channel); with the default key every store product list is empty while search still works (Meilisearch).
- `docker compose run` inside a heredoc SSH script reads the rest of the script as stdin: use `run -T … </dev/null`.
- Storefront release builds crashed with exit 132 under QEMU arm64. Repo variable **`IMAGE_PLATFORMS=linux/amd64`** is set; add arm64 back only for an arm64 host.
- AI-written copy leaked internal wording ("ERP", "not stated"); the local copy build refuses such text. **The shared catalogue text had the same leak in ~64 products**: rewritten in #112 (`data/tmebd/catalogue_researched.json`), and `packages/catalogue-import/src/internal-wording.ts` now refuses it in `copy.csv` and in a test of that file.
- A product SEO title must not end in "| Arvex": the storefront adds the shop name.

**Still open (owner unless noted):** unlock the shop (Zero Trust → Access → Applications → remove **Arvex shop pre-launch lock**; keep **Arvex admin**), then submit `sitemap.xml` and `sitemaps/bn.xml` in Search Console; stock count; email (Brevo + DNS); change the first admin password, then delete the initial-password file on the server; put the backup key in the vault; spot-check the top sellers' copy; GHCR packages are public (runbook: private + read token on the host); lead: second media transform rule (Content-Disposition), API rate-limit rule, R2 lifecycle rules, cache-purge token, uptime check, Sentry, log-alert SMTP.

## 0-dec13. Hosting attempt and late 12 Dec merges (13 Dec 2026)

**Hosting: owner wants $0, never paid.** Never click Upgrade or Pay As You Go in Oracle, and do not propose paid hosts again unless the owner asks. The Oracle Cloud account exists (Free Tier, home region **ap-mumbai-1**, one availability domain; the home region cannot change and Always Free resources exist only there).
- **No server yet:** every create of `VM.Standard.A1.Flex` (4/24, 2/12 and 1/6) answers "Out of host capacity" (12–13 Dec).
- **Made through the OCI CLI (all free):** VCN `arvex-vcn` 10.0.0.0/16, internet gateway `arvex-igw`, default route 0.0.0.0/0 to it, public subnet `arvex-public` 10.0.0.0/24 (default security list: only 22 open from outside). Image: Canonical Ubuntu 24.04 aarch64 2026.11.05.
- **Automatic retry on the owner's Mac:** `~/oci-retry/retry.sh` (run under `caffeinate -i`, log `~/oci-retry/retry.log`) tries 4/24, then 2/12, then 1/6 every ~3 minutes with a public IP and a 100 GB boot volume, and stops (Mac notification) once an instance named `arvex-prod` exists. It pauses while the Mac sleeps or the lid is closed. Check it: `tail ~/oci-retry/retry.log`, `pgrep -fl retry.sh`. CLI config `~/.oci/config` with an API key made on the Mac; SSH key `~/.ssh/arvex_oci` (user `ubuntu`).
- **When it exists:** `ssh -i ~/.ssh/arvex_oci ubuntu@<IP>`, then the first install (`infra/README.md`, `docs/runbooks/`). The host is **arm64**: release images are already built for amd64 and arm64.
- **Free fallbacks told to the owner:** a spare shop PC or laptop with 8 GB+ behind the free Cloudflare Tunnel (works with the planned setup; down when that PC is off). Last resort: split free tiers (Cloudflare for the storefront, Neon/Supabase Postgres, Upstash Redis, Render/Koyeb for Medusa); slow and fragile, because Medusa on 512 MB that sleeps is not fit for a shop. Not allowed: Vercel Hobby (non-commercial only), a second Oracle account. The owner has not answered yet whether a spare PC exists.

**Owner decisions:** hreflang codes are `en` / `bn` (not en-BD / bn-BD), confirmed. The Caddy rule for old `.php`/`.html`/`?query` addresses is approved (#852). Bulk prices get the same below-margin warning as the card price.

**Merged late 12 Dec:**
- #1161 order pages show the coupon line and the paid gateway (#917).
- #1163 product count per category in admin, own and with sub-categories (#1160): `GET /admin/categories/product-counts`, needs `catalogue.view`.
- #1164 coupon line on the invoice PDF and order emails (#1162): EN `Coupon (CODE)`, BN `কুপন (CODE)`, from `item_discount_total` and the first non-automatic promotion code.
- #1165 + #1168 below-margin warning (#1079, #753): Settings → Business → **Pricing** → minimum margin % (0 = off, default). The card price and each bulk price ask "Save anyway / Go back" when below cost + margin, and show the lowest price that keeps it. Roles without `cost.view` get no warning (it would reveal the cost). **#753 stays open:** the cash price is edited in Medusa's own price editor, which cannot ask before saving; the variant card only shows a warning after.
- #1166 staff internal notes on the order page (#755): `POST /admin/orders/:id/notes` (text 1–1000), append only, kept in `metadata.staff_notes`, audited as `order.note`, never shown to the customer; core order updates may not write `staff_notes`.
- #1167 small fixes: product page WhatsApp button with the product in the message (#1071); per-client web manifest (#705, **stays open** for a Lighthouse run and 192/512 icons); Caddy 301 for old addresses with an extension or `?query` (#852), which leaves Google `google….html` verification files alone.
- #1266 app icon and address-bar colour (#1263, closes the #705 follow-up): `<meta name="theme-color">` from the `brand-primary` token (a dark value only when the theme's differs); `/brand-icon/maskable-512.png` built at runtime (brand colour full bleed, a `surface-card` disc over the 80% safe zone, the favicon mark at 55% of the disc). Lighthouse 11 PWA 1/1 on both clients; checked under circle, rounded-square, squircle and safe-zone masks (15 Dec). Owner choice: the white disc, so the blue marks keep their contrast.
- Closed after checking they were already built: #1118, #907 (360° view moved to #733, Compare to #192), #699. Epic #872 body updated with ticks and a status section.

**Waiting on the owner (unchanged plus):** a spare PC answer; Cloudflare (R2 with three buckets, Tunnel, Access, DNS API token); an `age` public key; a GHCR `read:packages` token; the email decision; batch 1 approvals; #650 photo packs, payment logos, #863 bKash sandbox, #1101 TMEBD privacy wording.

## 0-dec12-plan. Arvex launches first: owner decisions and state (12 Dec 2026)

**Owner decisions, 12 Dec:**
- **Arvex goes live first; TMEBD later.** The "Launch · 10 Dec 2026" milestone stays open. Its shared work (hosting, admin, payments, go-live process) is done for Arvex first; the TMEBD-only items (TMEBD data, stock counts, TMEBD inputs, TMEBD SEO) wait.
- **Same catalogue as TMEBD** (1,232 products), so no separate Arvex ERP import, range, cleanup or photos for launch (#111–#114, #860 not needed now). Five Arvex-only items that sell are missing from the catalogue (CCD box adapter 12V-2A, 4/8/16-channel CCTV power supplies, 1TB laptop HDD); owner to confirm adding them.
- **Arvex installs too** (#1120): `features.installation` is on for both clients.
- **Domain: arvexit.com** (#1122; Cloudflare zone exists). The contact email is **info@arvexit.com** (owner, 13 Dec).
- **Unique copy (changed later on 12 Dec):** Arvex is a separate company and gets its own descriptions, titles, meta, home, category and info pages. **Launch no longer waits for all 1,232:** Arvex goes live once its best sellers' copy is approved; a product whose Arvex copy is not approved yet is **on sale but noindex** (out of the sitemap) until it is. AI drafts batches of 100; **the owner approves each batch**. Review sheets: `data/arvex/review/description-review-batchNN.csv` + `questions-batchNN.csv` (untracked). Batches 1–8 are written (ranks 1–800, ~420 identity questions); a duplicate audit is in `duplicates-audit.csv`. The copy-import layer (`clients/arvex/import/copy.csv`, see its README) and the noindex-until-approved switch are **not built yet**. TMEBD needs its own copy too (#76).
- **Inputs for Arvex:** couriers are booked by hand at launch (no API keys); legal ids (trade licence, TIN, BIN, DBID) come after go-live (pages show them once entered); company story, policies and FAQ are seeded placeholders (§0-dec12 below). Without a trade licence online payment merchant accounts are unlikely, so Arvex probably opens with cash on delivery and pickup only.
- **Pre-launch Figma scope narrowed (epic #872):** only #904 content cards, #903 reviews and Q&A, #905 bulk pricing, and coupons from #912. The rest after launch.
- **Hosting:** one install per client, **no separate staging** (Cloudflare's free certificate covers one subdomain level): Arvex goes on arvexit.com locked behind Cloudflare Access until go-live (#628). Options checked with the owner: Oracle Always Free ARM (2 OCPU / 12 GB reported, $0, reclamation risk), **Contabo Cloud VPS 4** (4 vCPU / 8 GB / 100 GB, about $7.70/mo + region fee; best value), Hosttier (Bangladesh, BDT, 4 GB Standard is the minimum), DigitalOcean blr1 8 GB (about $48, reliable). Needs: Ubuntu 24.04, KVM, root SSH, 8 GB recommended (idle stack ~0.9 GB), only port 22 open. The owner's existing droplet was rejected (1 vCPU / 2 GB, 7 other sites). **No server yet.**
- **Agents (latest, 12 Dec):** no new agents unless the owner names the work; when allowed, 2 at a time. **No new Fable agents** (Fable usage at 98%): Opus for security/performance/complex backend, Sonnet for text/docs/data/tests, Haiku for mechanical. The lead reviews and merges; every PR is updated against main and green before merge, and the full suite runs on main before any release tag.

**Arvex catalogue import (#113, 12 Dec):** `clients/arvex/import/import.json` holds only `catalogueFrom: "tmebd"` plus its own `outDir` and `report`; every import command and the backend loader resolve it through `resolveImport()` (`packages/clients/src/import-config.ts`), so the catalogue files stay once in `clients/tmebd/import/` and both shops get the same 1,232 rows (checked: identical merged output; 1,221 products loaded for each client in a scratch database). An optional `clients/arvex/import/overrides.csv` is laid over TMEBD's. **TMEBD's `overrides.csv` is now shared:** six service lines and placeholders were excluded there (ERP 67, 70, 676, 677, 678, 1426), so published at launch is **1,162** (was 1,168) and 11 rows are excluded. Server steps: `docs/runbooks/catalogue-first-import.md` (build `data/arvex/.out/catalogue_merged.json` locally, copy it to `/srv/arvex-prod/import/`, seed, dry run, load inside the backend container with `file=`); the release must be tagged after #113 merged. Seed, dry run and load were run in a locally built backend image against a scratch Postgres; not on a real host yet. **Two image findings from that test:** the backend image on `main` (and `v0.1.0`) could not start any `medusa` command, because the Dockerfile did not copy `packages/permissions` and `packages/ui/src/data/bd-geo.ts` (fixed in the same PR); and `medusa db:migrate`, the step `deploy.sh` runs, failed 3 of 3 times in the local image with `Knex: Timeout acquiring a connection` (works from a checkout; cause not found, may be local Docker: check on the first staging deploy). **Arvex's own descriptions are not imported yet:** the place is `clients/arvex/import/copy.csv` (`clients/arvex/import/README.md`, "Own product copy"); the loader writes names and descriptions only when it creates a product, so decide before the first batch whether the copy is loaded before the first server import or the loader gets a copy refresh.

**Arvex gets no TMEBD cost or stock, and its own SKU prefix (#113, owner 12 Dec; security review finding H2):**
- **Rule for every `catalogueFrom`, no opt-out key:** the import drops the catalogue owner's cost and stock right after the ERP is read (`withoutCostAndStock()` in `packages/catalogue-import/src/extract.ts`, called in `cli.ts`). Arvex's snapshot, merged file and report have no `prices.cost`, no `stock` and no flag made from them. Selling prices, call for price and sale units stay. Checked on the real data: Arvex's 1,232 rows equal TMEBD's minus those fields, and TMEBD's own products and `REPORT.md` are exactly what they were.
- **Loader:** a product with no cost in the file (absent or null) gets no cost, and a cost staff entered survives a re-import. It never read stock: a missing showroom level is created at 0 and an existing level is left alone. Arvex staff enter their own costs; stock comes from Arvex's own go-live count.
- **SKUs:** `"skuPrefix": { "TME-": "ARX-" }` in `clients/arvex/import/import.json`. Only placeholder codes change (588 SKUs, 535 published; `TME-0353` → `ARX-0353`); real model codes do not. All 1,232 SKUs stay unique, and the import now stops on a duplicate SKU for every client. The SKU lives in each shop's own database, so search, invoices, the count sheet and the stock upload follow it; overrides, photos and research are keyed by ERP id.
- **Not changed, for the owner to decide:** `SRV-005`, `SRV-024` (both excluded) and `SRV-037` (published) are not placeholders by TMEBD's pattern and keep their code in both shops. `sold_120d` is **kept** in Arvex's file (owner, 12 Dec). (TMEBD's 120-day sales count per product) is still in Arvex's file; the loader does not read it.
- A database loaded before this keeps `TME-…` SKUs (the loader sets a SKU only on create): load Arvex's server from a fresh database. Details: `clients/arvex/import/README.md`, `docs/runbooks/catalogue-first-import.md`.

**Later on 12 Dec (merged):** #1124 content cards (#904); #1127 categories in admin (#307); #1129 coupons (#912); #1130/#1131/#1133 bulk prices, price history, price alerts (#905); #1132/#1134 reviews and Q&A (#903); #1136/#1142 Arvex shared-catalogue import (no TMEBD cost/stock, `ARX-` SKUs); #1137 admin Settings reload (#854); #1138 audit id keys (#1135); #1139 production stack fixes (migrate needs `sslmode=disable`, deploy smoke, `SITE_URL`, private R2 keys); #1140 security review report; #1141 LICENSE (proprietary, Raihan Uddin), SECURITY, CODE_OF_CONDUCT, ACCESSIBILITY; #1143 H1 admin write guard and image-only uploads; #1144 product Featured switch and featured row (#1118); #1145 brand and landing-page redirects (#1126); #1148 Dependabot (10 of 11; glob 7 left open, see security-scan runbook); #1149/#1150 security follow-ups M1, M2 (Owner export/erase customer data), L1–L5, L7; #1151 Cloudflare purge on change (#23); #1152 Arvex privacy line on reviews; #1153 product name style (#765); #1154 payment wording and sandbox labels (#863); #1155 launch docs (UAT `docs/uat/`, staff guide `docs/staff-guide/`, account register template, `docs/runbooks/go-live-arvex.md`); #1156 `www.` 301 to the bare domain; #1157 mobile LCP (#1098). **Release `v0.2.0`** (tag on 07ed6377) was built for amd64 and arm64 after the full suite passed on main; a `v0.2.1` follows the later merges.

**Owner steps in Cloudflare, once the zone is set up:** the two media response-header rules (`infra/README.md` §5, H1), the rate-limit rule (§5b), and `CF_ZONE_ID` + `CF_PURGE_TOKEN` for cache purge (`docs/runbooks/cache-purge.md`).

**Open decisions for the owner:** the short cookie-banner text (#1157, EN/BN); AVIF images with the CDN; how to wipe UAT test data before go-live (go-live runbook); approve batch 1 and the question sheets; names that do not say what the product is (#765 report: WGP, TX-20 Pro, 60 Amplifier, …); Arvex about/delivery/terms say "cash only" until online payments go on.

**Done 12 Dec:** #1119 admin product facts widget (#297), #1120 Arvex installs, #1121 Arvex info pages + e2e matrix per client (§0-dec12 below), #1122 domain. **`v0.1.0` tagged:** `release.yml` ran for the first time and built backend + `storefront-arvex` + `storefront-tmebd` for amd64 and arm64 to GHCR. Package visibility could not be checked from the lead's token: the owner checks they are Private.

**Admin writes and uploads (security review H1, #371):** every POST/PUT/PATCH/DELETE on `/admin/*` and `/auth/user/*` must come from the admin origin (`ADMIN_CORS`) with a JSON body; `Sec-Fetch-Site: same-site|cross-site` or a foreign `Origin` gets 403, a form or text body 415 (`apps/backend/src/lib/admin-write-guard.ts`). Multipart is allowed only on `/admin/uploads` and `/admin/products/import`: a new admin route that takes a file must be added to `MULTIPART_ROUTES`. `POST /admin/uploads` accepts only JPEG, PNG, WebP, AVIF and GIF, checked by their bytes (no SVG, HEIC or PDF); presigned upload URLs are private only. **Owner step per client zone:** the two Cloudflare response-header rules for `media.` in `infra/README.md` §5.

**Production stack checked locally (#110, 12 Dec):** both arm64 images built from the Dockerfiles, `compose.prod.yaml` run on a laptop with `infra/compose.local-check.yaml` (no tunnel, Caddy on 127.0.0.1:18080), the whole first install + Arvex catalogue load + smoke test pass (`infra/README.md` §8). Fixed: the `/apiary` smoke check failed every deploy with the storefront on; the migrate "Knex timeout" = `DATABASE_URL` without `sslmode=disable` (deploy.sh now refuses it); Compose did not pass `SITE_URL` or the private-bucket token. **Tag a new release before the first deploy, and `git pull` the host clone** (deploy.sh runs from it).

**CI:** the main ruleset requires a check named `e2e (storefront + mock API)`. Since the e2e job became a per-client matrix (#1121), a small `e2e-gate` job keeps that name and passes only if every client's run passed (or e2e was skipped).

**Waiting on the owner:** the Oracle instance IP (see §0-dec13: capacity retry running); Cloudflare R2 (card on file, three buckets), Tunnel, Access, a DNS-scoped API token; an `age` public key for backups; a `read:packages` GHCR token; the email decision; noindex or index for the placeholder info pages; batch 1–2 approvals.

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

- **Owner, 12 Dec:** Arvex launches first; it sells the same catalogue and installs too (#1120).
- **Arvex has info pages now:** `clients/arvex/content/`, the same ten pages as TMEBD in EN and বাংলা, in Arvex's own wording (no sentence shared with TMEBD's pages), same policy substance (cash only, manufacturer warranty; returns: the 18 Dec policy, faulty on arrival replaced within 24 h with an unboxing video, refund only when not replaceable). The privacy page names Google Analytics and YouTube.
- **They are placeholders:** every file has `status: placeholder`. Like a draft, a placeholder page is shown and linked but is `noindex` and out of the sitemaps. To publish a page for search: set both language files to `status: approved` and rebuild. Find them with `grep -l "^status: placeholder" clients/arvex/content/*.md`. What Arvex still has to give is listed in `clients/arvex/content/README.md`.
- **Open for the owner:** (1) Arvex goes live with its info pages noindex unless they are approved first; (2) Arvex has no `filter-pages.json` (curated pages such as `/cctv-camera/dahua`; since issue 307 these are added in admin, on a category's "Brand pages for Google" card, each with Arvex's own intro in English and Bangla: see "Categories in admin" in §0-night), no `home.shopByNeed`, `home.menuPromos` or `home.featuredSubtitle`, so those sections are not on its site; (3) Arvex's seed has no opening hours or map link, so those lines are left out until they are entered in admin.
- **Local e2e trap:** empty `apps/storefront/.next/cache/fetch-cache` before a second run against a restarted storefront (`e2e/README.md`).

## 0-dec7. Update, 7 Dec 2026

**Merged 7 Dec (7 PRs, each passed a reviewer agent and green CI):**
- **#1087 delivery card (issue 906):** fees from `GET /store/settings/storefront` `delivery.*`, a "Delivering to … Change" zone control kept in localStorage (`tn_delivery_zone`), free-delivery line only when `free_over` is set, pickup and COD rows. No express, dates or outlet stock.
- **#1088 product extras (issue 907):** Frequently Bought Together (admin product notes `bought_with`, up to 3 handles; live total; "Add All N to Cart"), product video (admin `video_url`, YouTube only, saved as `https://youtu.be/<id>` so the audit log keeps the id), desktop "More similar products" side list. FBT and video show on no product until staff fill them in: start with 10–20 best sellers.
- **#1089 Rating component (issue 1074)** in packages/ui. It shows the number by default, because the `rating` token is under 3:1 on light surfaces. Not used by any page yet (reviews are issue 190).
- **#1090 per-client message overrides (issue 1069):** optional `clients/<id>/messages/{en,bn}.json`, sparse. The build fails on an unknown key, a changed placeholder, a broken ICU message, a Bangla rule, or an en/bn pair that doesn't match. No client has overrides yet.
- **#1092 Flash Deals and /deals (issue 1073).** See the decisions and staff steps below.
- **#1093 import overrides (issue 840):** `overrides.csv` gains `call_for_price` and `name`. Six cables are held at call for price (ERP ids 407, 905, 1179, 1213, 1398, 1452: per-length ERP prices on whole items). `name` applies only when the loader first creates a product; on an installed store, rename in admin (the slug 301 applies there).
- **#1094 account Stock Alerts and Quotations (issue 925):** `/account/alerts` lists the customer's Notify-me sign-ups with cancel and a sidebar badge; `/account/quotations` lists their requests and statuses. New store routes `GET /store/demand/alerts`, `DELETE /store/demand/alerts/:id` and `GET /store/demand/requests` are scoped by the session `customer_id` only; guest sign-ups are never matched by email (emails are unverified). Wishlist, Saved Packages, Reward Points and Warranty are left out.

**Merged later on 7 Dec (lead review, green CI):**
- **#1096 product video in privacy mode:** CSP `frame-src https://www.youtube-nocookie.com` (was `'none'`; the CSP must not grow beyond this one host); a click-to-load facade, so nothing from YouTube loads before the tap; plays in a dialog.
- **#1097 cable sale units (issue 840):** a per-variant "Sold by: metre | piece" with min and step, set in admin (audited `variant.sale_unit.update`), enforced by cart hooks (create, add, update, complete); the unit is saved on order lines (`orderCreated` hook); the import no longer refreshes the price or call for price of a staff-configured variant.
- **#1091 price list Figma match (Grok, issue 1075):** owner OK'd the merge. The lead added explicit table roles (`role="table|row|cell|…"`), because the phone (flex) and tablet (grid) rows change `display`, which drops table semantics in WebKit; same pattern as `/account/quotations`.
- **#1099 launch quality gate dry run (issue 102):** results in `docs/qa/launch-gate-dry-run-2026-12-07.md`; checkout meta description and header tap targets fixed. Mobile LCP over 2.5 s everywhere is #1098 (consent banner is the LCP element; Bangla font not preloaded). Issue 102 stays open for the production-hardware run.
- **#1100 / #1102 this handover:** #1100 merged its first version only; the rest came in #1102 (see the lesson below).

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

**After deploy, in addition to §0-pm:**
1. `import:catalogue`, then `search:reindex` (the six cables become call for price; search documents gain `min_quantity` and `quantity_step`).
2. Revalidate the storefront, or wait 10 minutes.
3. Check by hand on staging: the flash deal admin card (including its warning toast), the sale-unit widget, the real YouTube player on iOS Safari.

**Follow-ups filed or open:**
- #1095: a signed-in Notify me is dropped when an active guest alert with the same email exists (needs a per-customer unique key).
- #1101 (launch milestone): the privacy policy's third-party list names only Google Analytics; playing a product video contacts YouTube (Google). Proposed EN/BN line is on the issue; TMEBD's page is `approved`, so the shop OKs the wording first. Arvex gets it with its content pages (#818).
- #1097 follow-up: a shopper can send `metadata.sale_unit` on a cart line; the order hook overwrites it with the real unit, so it only matters if that write fails (display only, never the quantity rule).
- #858: native Bangla check now also covers the delivery card, FBT, the video strings, flash deals (storefront and widget), account alerts and quotations, and the sale-unit captions.
- Issues 906 and 907 stay open: their acceptance criteria want measured Figma values at 1440/834/390 (the PRs had screenshots), and 907 also lists 360° (no data). A brief for this measurement pass, with WhatsApp issue 1071, was written for Grok.
- Staff order paths (order edits, draft orders, exchanges, claims) don't enforce the sale unit (#1097 "left open").
- `card-actions.spec.ts:80` (a card's Notify me opens the form, by keyboard) failed intermittently in local runs; it passed in CI each time. Watch it.

**Agents, lessons of 7 Dec:** several agents shared the scratchpad and used generic `mock.pid`/`sf.pid` files; one agent's cleanup killed another's servers mid-run. Every brief now says: pid and log files go in a private scratchpad subfolder, and stop only a PID that `lsof` shows listening on your own ports. Secret gists (the brief's evidence screenshots) trip the "public data-sharing" monitor; they are secret, not public. Port map used on 7 Dec: 3195/9195 (lead), 3205/9205 (Grok), 3215, 3225, 3235, 3245, 3255, 3265 (agents).

**Lead, lessons of 7 Dec (late):** the main checkout is shared, and its branch changed under the lead mid-session (`docs/handoff-7-dec` → `feat/889-category-below`), so a HANDOFF commit landed on the wrong branch and #1100 merged without it. Run `git branch --show-current` before every commit in the main checkout, or commit from your own worktree. Worktree cleanup (owner OK, 7 Dec): 175 old worktrees and 172 local branches removed; only `.claude/worktrees/demo` is left (the `run-local-demo` skill uses it, and it holds the newest `catalogue_merged.json`, 4 Dec; rebuild with `packages/catalogue-import` if it goes). New agent worktrees should be removed once their PR merges.

**Open questions for the owner:** sign-in options (#920); keep the cart cross-sell row on phones; a showroom photo for hero B; real names and units for the six cables; the YouTube line for the privacy policy (#1101).

## 0-night. Update, 6 Dec 2026 (night)

**Merged since §0-pm (about 20 more; 6 Dec total is over 60):**
- Storefront: #1038 desktop photo viewer fits at 1440x900 (#1041); #849 variant switching (#1047), with chips that write `#variant=<id>` (a URL hash GA4 ignores; `?variant=` deep links still work) and lock while Add to Cart is pending (#1060); #1044 a Division picked before hydration is kept (#1045); #952 flaky e2e fixed at the root (#1043); #947 card focus ring (#1033); #904 product content cards shown only with data (#1052); #981 full-screen phone search overlay (#1053); #979 search sub-category tabs, any `?category=` (#1056); #969 facet display `chip` for Lens (#1055); #167 **price list page** (#1061); #138 **hero B and C** switchable in Theme & layout (#1063).
- Backend and admin: #1026 index former price and needs_photo from Medusa's calculated prices (#1030); #852 slug-change 301s, one hop, lowercase (#1040) and their follow-ups (#1048); renamed landings stay in the sitemap and mega menu via a cached redirect read (#1057); #941/#945 footer about text and payment marks derived from the real "Show at checkout" switches (#1054); **admin content widgets** (#1062, #1064): category page text, product SEO, product notes and a Products overview page.
- SEO: separate Bangla sitemap, Twitter cards, metadata overrides, head snapshots, one BreadcrumbList helper, default share image on every page (#1051).
- Ops: **CI guardrail** `tools/guardrails/check-test-switches.sh` fails a PR that reads any `E2E_*` variable in app or package source, next.config, turbo.json or infra (#1059); TMEBD seed no longer promises "7-day replacement" (#1058, matched the Terms of that time; since 18 Dec the Terms state the replacement/refund policy, issue 1560).
- Late night: Grok's #1065 (EN/BN message-key parity test, every sort), #1066 (load more in the URL; the lead made its server action rebuild filters on the server, it used to trust the request: never pass client-derived filters into a search query), #1067 (WhatsApp greeting per language, Clear history) are merged. The lead did #1068 (PR 1084: `theme.hero` removed from client config; the strict schema now rejects it) and #1082 (PR 1085: price list answer in the category widget; the facet-display route is in `SELF_AUDITED`, proven by an integration test that fails without it). #1077 was a duplicate of PR 1062 and is closed with both criteria verified.

**Stock by location (issue 315, 24 Dec).** Inventory → Stock by location (`admin/routes/stock-by-location`, `GET /admin/stock-by-location`, `stock.view`): a card per stock location and one row per tracked variant with its quantity at each location, search, "Low, out or to reorder" and pages cut on the server (`lib/stock-by-location.ts` reads every tracked variant and filters in memory, like the products overview; since issue 1615 the rows are kept in the process while the overview's fingerprint `overviewStamp` and the set of locations are unchanged, ten minutes at most, and the search box waits 300 ms: on 1,227 products a request takes about 350 ms when it reads the catalogue and about 12 ms otherwise). Status is the shop's stock state over all locations the shop sells from (`lib/stock-state.ts`: the product's own `in_stock_min`, else the shop's); a location not linked to its sales channel is marked "Not sold in the shop" and does not count. **Reorder points (issue 316)** are staff-only purchasing data, set per variant for all locations or one (widget on the product page): they never change the status, only add the "Reorder" badge, the "Reorder at" column and the daily list (06:00 Dhaka). Do not add a fourth low-stock level. **Everyone with `stock.view` sees every location; staff limited to a location can edit their own only** (lead's decision of 24 Dec, issue 1615, the owner may overrule: a branch can tell a customer that another branch has the item, and it matches Medusa's own inventory pages). Each location in the response carries `editable`, worked out on the server from the staff access (`mayEditAt`: `stock.edit` and the own location), and the screen shows the other cells as plain numbers. A quantity is changed in place through Medusa's `POST /admin/inventory-items/:id/location-levels/:location_id` (`stock.edit`, own location, audited as `stock.adjust`), which refuses another location with 403 whatever the screen shows; a kit, a bundle (`required_quantity` above 1: the number shown is whole bundles, not the units stored) or a location without a level is not editable there. Built without Figma A10 open: needs a visual check.

**Stock lock (issue 1622, 24 Dec).** Every write of a stock level runs inside `withStockLock` (`apps/backend/src/lib/stock-lock.ts`), keyed by the inventory item id: the same key Medusa's fulfilment, return and reservation steps take, so do not prefix it. Receive, stock count apply and the core level routes (through the `holdStockLock` middleware) take it; a taken lock answers 409 "try again" after 3 s. Stock transfer takes it; a new stock write (purchase orders) must take it too. Details: `docs/architecture/modules-and-apis.md` §1.4.

**Stock transfer (issue 317, 24 Dec).** Each row of Stock by location has "Transfer" (roles with `stock.edit`; not for kits): from a location with units that can be sold, to any other location, a quantity and an optional note (`POST /admin/stock-transfers`, workflow `transfer-stock`). Both levels change or neither; never more than stocked minus reserved at the source; staff limited to a location can send out of their own location only, to any location (only the source is checked: lead's decision of 24 Dec on the issue, the owner may overrule); it runs under the shared stock lock (issue 1622, the paragraph above), 409 "try again" when the product is busy; one `stock.transfer` entry in the activity log with both locations and both levels. No transfer table: the activity log is the history. Details in `docs/architecture/modules-and-apis.md` §1.4.

**Categories in admin (issue 307, 12 Dec).** Everything on a category is edited on its Medusa page (Products → Categories → a category); the tree itself (nest, reorder by drag, hide) is Medusa's own.
- "Category page text": now also the home page tile switch (`featured`), the menu icon (a list of the shop's icons) and the menu group (the mega menu column a sub-category sits under). The import still fills an empty icon from `categories.csv`.
- "Filters": switch a filter on or off, move it up or down, and choose how it is drawn (`POST /admin/categories/:id/attributes`). Adding a new attribute to a category is still done by the import (`category-facets.csv`).
- "Brand pages for Google": the indexable filter landing pages (`/cctv-camera/dahua`). They are **kept in admin now**, in the table `filter_page`, not read from `clients/<id>/filter-pages.json` at build. That file is only the starting list: `import:catalogue` creates each pair once and never brings back one that staff deleted. The storefront reads `GET /store/filter-pages`; `GET /store/filter-pages/resolve` answers `noindex: true` for every filter combination that is not on the list. Arvex has no file, so it starts with none and adds them in admin.
- Redirects for these pages (issue 1126): a brand handle change (`POST /admin/brands/:id`) leaves one-hop 301s from `/brand/{old}` and from each landing page's old address; deleting a landing page redirects its address to the category page (staff can change it in Redirects); adding a page the shop shows, creating an active brand or switching a brand on removes an old redirect on that address. All inside the brand and filter-page workflows (`syncSlugRedirects`), audited `redirect.*`, undone with the change. Deleting a brand leaves no redirect.
- **After deploy:** `db:migrate` (new table), then `import:catalogue` once so TMEBD's four pages exist; until then the shop has no landing pages (their URLs are "not found" and leave the sitemap). Deploy the backend before the storefront.
- Known limits: renaming a brand's handle moves its landing pages but leaves no redirect from the old address; a deleted page's address is "not found" (add a redirect by hand if it had traffic).

**Admin content keys (one source of truth).** Validation lives in `packages/clients/src/content-rules.ts` and `content.ts`; the storefront readers import the same rules, and a contract test checks that whatever the admin accepts is shown.
- Category (widget "Category page text", `POST /admin/categories/:id/content`, audited `category.content.update`): `name_bn`, `icon`, `menu_group`, `featured`, the category description and `description_bn`, `note`/`note_bn`, `bottom_heading`/`bottom_text`, `faqs`, `seo_title`/`seo_description` (+ `_bn`), `og_image`. Also `price_list_answer`/`_bn` (PR 1085).
- Product SEO (`POST /admin/products/:id/seo`) and product notes (`POST /admin/products/:id/content`): `seo_*`, `og_image`, `pros`, `cons`, `best_for`, `in_box`, `summary_bn`, `compare_with` (existing handles only), `spec_pdf` (https .pdf only). Writers may edit product SEO (role matrix). Raw `seo_*` writes through core `POST /admin/products/:id` are refused.
- Product details (issue 297; widget "Model, warranty and key specs", `POST /admin/products/:id/details`, audited `product.details.update`): `model_number`, `mpn`, `warranty` (months; needs `catalogue.edit`, the rest `catalogue.edit_content`), `features`, `key_specs`, `needs_photo` and `featured` (issue 1118: the switch "Show first in Featured on the home page"; needs `catalogue.edit`, so not Writer or Content & SEO; the home page follows through the `listing` cache tag). The home row reads the switched-on products through `GET /store/featured-products` (ids, whatever the product's age), then fills up with the newest products. After staff upload a real photo they switch "No real photo yet" off (and "Hide from Google" if the import set it). The audit log shows `key_specs` as `spec_rows`, because it masks any key with the word "key".
- Products overview (Products → Products overview): tabs for no SEO text, no description, needs photo, hidden from Google, low or out of stock. It reads all products in memory; measure it on staging (#1076).

**Hero B/C (#138):** Admin → Settings → Theme & layout → "Home page hero" (a/b/c, default a; publish needs theme.edit + theme.publish, audited). Only the selected variant's client code ships. Hero C's Quick quote waits for the Package Builder (P2), so hero C shows hero A's content in the story layout. Figma's scene photos were not used (licence unknown); TMEBD can supply a showroom or installation photo. The old client.json `theme.hero` is removed (#1068).

**Owner decisions and rules, 6 Dec night:**
- **Models: mix by task** again (owner): opus for security and hard bugs, fable for features, sonnet for tests, QA and close-out, haiku for mechanical work. This replaces "Agents use Fable" below.
- **Agents may be started when the owner asks**; otherwise the lead reviews and fixes itself.
- **Process kills:** every agent brief says to stop only its own processes, by PID or its own ports. Never `pkill`/`killall` by pattern, `-P` or `-u`: at 17:13 an agent's `pkill -f "next start" -u $USER -P 1` killed 54 owner processes (Docker Desktop with the medbox and lioncinema containers, the demo, MCP servers). Don't restart Docker or other shared services without the owner's OK.
- **Closing issues:** only when every acceptance checkbox is verified (tick it in the issue). A milestone audit that closed 42 old sprint issues on "the main file exists" was reversed (40 reopened); S0–S8 percentages are honest again.
- **Amex mark:** moot for now: footer marks follow the real payment switches, and SSLCOMMERZ is off. Decide when it is switched on.
- Stale remote branches: all 29 deleted (merged or superseded); merged PR branches are now removed automatically, so the repo has only `main` plus open PR branches. Git history (incl. the old ERP export, commit 3829e06) is unchanged: keep, make private or purge is still the owner's call.

**Open questions for the owner:** outlet stock exact counts on the product page (#906); sign-in options (OTP needs an SMS gateway; social login; passkey; #920); keep the cart cross-sell row on phones; footer app badges (no app); a showroom photo for hero B.

**Local machine state (6 Dec night):** Docker Desktop running (technova Postgres, Redis and Meilisearch healthy; medbox and lioncinema up). The demo runs from `.claude/worktrees/demo` (built 4 Dec morning, so it does not show today's work): storefront :3200, backend and admin :9200, photos :9300. To stop it, kill those three PIDs (`lsof -ti tcp:3200`, etc.), never by pattern. Rebuild the demo from current main after launch work settles.

**In flight:** nothing of the lead's is running. Grok finished its first S1/S2 close-out batch (#1069–#1081 were split from it) and waits for the owner to send more. Antigravity has #906 (delivery card: real fees, Dhaka/outside zone switch, free-delivery line; no express or dates; outlet stock waits for the owner) but has not started: its worktree `feat-906-delivery-card` has no changes (likely its quota). After launch: #1075 (price list Figma polish), #1070 (flash deals, packages, blog pages), #1076 (products overview at 1,200 products), P4 admin issues.

## 0-pm. Update, 6 Dec 2026 (afternoon and evening)

**Merged 6 Dec (24 PRs):**
- Catalogue: #1006 (category SEO text, price table, FAQ; per-metre rows show "per metre"), #1034 (home fetches category rows 5 at a time until 5 tabs have cards).
- Search index: #1018 (CI runs the index-backed e2e: a second storefront on :3001 with the mock Meilisearch runs `facets card-actions quick-view`), #1024 (key specs, warranty, `variant_id`, `has_options`), #1030 (former price and `needs_photo`; prices are **Medusa's calculated prices** for the store's default region, never a hand-written price-list rule).
- Cards and product page: #1021 (Notify me / Call now; none for discontinued models), #1033 (focus ring on the title link only; phone radius follows the theme), #1023 (desktop sticky bar for out-of-stock and call-for-price), #1037 (phone photo viewer full screen with swipe; `Modal` has a `fullscreen` prop).
- Cart and checkout: #1019 (free delivery, see below), #1036 (drawer and phone-cart free-delivery strip), #1025 (cart row "Goes well with your cart": left column like Figma 198:6827, noindex excluded, one cached query per cart category, Suspense), #1031 (request form focus).
- Other: #1020 (consent decline clears `tn_recent`), #1027 (/bn prefetch loop: `experimental.optimisticRouting: false` in next.config, a Next.js 16.5 bug), #1032 (hero photo 160 px between lg and xl), #1022 (store locator `/stores` and showroom page, one showroom from business settings, no map), plus handover docs.

**Price list page (#167, merged in PR 1061):** `/price-list/{category handle}` and `/bn/…` for every category or sub-category with a priced product (404 otherwise), listed in `/sitemaps/price-lists.xml` and the Bangla sitemap. Table cheapest first, 20 rows a page, `?page=n` self-canonical; a chip (`?brand=` or `?attr_…=`) makes the page noindex. The page is rendered per request, so the month in the H1 is always the current Dhaka month. Quick answer = min / median / max of priced in-stock products, or the shop's own text in category metadata `price_list_answer` / `price_list_answer_bn` (plain text). The FAQ is the category's `faqs`. Left out as unbacked: the "Checked by …" line, a time of day on the stamp, price-band chips and "Best for …" picks (the picks are lowest prices only). Spec chips need the search index; brand chips work without it.

**After deploy, in this order:** `search:reindex` (the index document gained `discontinued`, `key_specs`, `warranty_months`, `variant_id`, `has_options`, `compare_at`, `needs_photo`; old documents render as before until then; time the first full reindex on staging), then enter the free-delivery amount in admin. Production must set `MEILISEARCH_HOST` and `MEILISEARCH_SEARCH_KEY` (deploy runbook). A sale that starts or ends by date reaches listing cards at the nightly reindex (03:00 Dhaka); product page and checkout are always current.

**Owner decisions, 6 Dec:**
- **One source of truth.** The owner rejected keeping a value in two places (free delivery was first stored as a setting *and* a price rule). Design so the shop's promise is derived from what checkout actually does. The same rule made #1030 use Medusa's own price calculation.
- Free delivery is optional and configurable; nothing is seeded for any client.
- ~~Agents use Fable~~ (superseded the same night: mix by task, see §0-night).
- **Figma fix, F-15 free-delivery strip:** background, text and bar were all `status/success`, so only the emoji showed. Figma now has a **"Free-delivery strip" component** (node 357:24037, beside F-15) with states **Progress** ("Just ৳1,800 more and delivery is FREE") and **Unlocked** ("🎉 You've unlocked FREE delivery!"); F-15 uses the Unlocked instance. Tints sit on separate layers with layer opacity, because a variable-bound paint's opacity is dropped inside instances.
- The lead (not Grok) fixed Grok's #1022 and #1025 after review, on the owner's request.

**Open questions for the owner:** keep the cart cross-sell row on phones (Figma M07 does not draw it; currently shown, 2 columns at 390)?

**Follow-ups:** #1038 (desktop photo viewer scrolls at 1440x900; arrow keys only on the photo row: lead agent working), #858 (native Bangla check now also covers the free-delivery line and three store-locator labels), #981 (real iPhone: also the full-screen viewer's safe area).

**In flight (6 Dec evening; superseded by §0-night):**
- Lead agent: #1038.
- Antigravity (briefs relayed by the owner): #852 part 1 (automatic 301 on slug change, one hop, lowercase). Ports 3195/9195.
- Grok: #952 (flaky e2e: address book, checkout double click, category mobile sheet; root causes, not timeouts). Ports 3110/9110.
- Grok has no Figma access by default: give it the Figma MCP (`https://mcp.figma.com/mcp`, or the desktop app's local server), a read-only REST token kept in an env var only (repo is public), or a reference pack exported by the lead.
- Merge helper: `merge-green.sh <PR…>` in the lead's scratchpad merges reviewed PRs as their checks turn green (stops on failure or conflict). Recreate it if gone.

## 0. Handover, 6 Dec 2026 (morning)

**What changed since 4 Dec:** the owner decided the storefront must **match Figma in full, including the deferred features** (4 Dec, epic #872, "Figma wins"; the 10 Dec date may move). **70 PRs merged 4–5 Dec.** Every storefront page now follows its Figma frame: home, header and mega menu, category and filters, search, product page, cart page, drawer and mobile, checkout (desktop, tablet, mobile), order confirmation, login/register/forgot, account dashboard, orders, order detail, addresses and profile, track order, help and FAQ, about and contact, policy pages, 404, toasts and footer.

**Open right now:**
- ~~PR #1006~~ merged 6 Dec (see §0-pm).
- **Figma issues not built**, mostly features that need backend work. Suggested: launch without them and add after.
  - Product page: #903 reviews and Q&A; #904 content cards; #905 bulk pricing and price alerts; #906 delivery card, outlet stock, desktop sticky bar; #907 Frequently Bought Together, video, 360°.
  - Cart and checkout: #912 cart extras; #915 checkout extras; #917 confirmation extras.
  - Account and sign-in: #920 OTP and social sign-in; #925 account extras; #926 returns.
  - Other pages: #886 footer newsletter; #932 store locator.
- **Follow-ups filed 5 Dec:** #1015 and #1016 merged 6 Dec; #998 (clear `tn_recent` when consent is withdrawn) is with Antigravity.
- **Free delivery (#964, built 6 Dec):** optional and off by default. Staff enter the amount under Admin → Settings → Business & legal → Delivery (empty = off; nothing is seeded for any client, so **TMEBD's ৳5,000 must be entered in admin after deploy**). The amount is **not a stored setting**: it lives only as a 0 price with an `item_total ≥ amount` rule on the home-delivery shipping options, so Medusa waives the fee itself. The Delivery tab and Medusa's shipping-option prices edit the same data. The Store API gives `delivery.free_over` only when every home-delivery fee is waived from one shared amount, else `null`. The home trust strip and the cart FREE row show it only then. Figma's drawer and phone-cart progress strip is #1028.
- **Before launch:** real-iPhone check (sticky-bar safe area, search panel on keyboard dismiss, #981); Bangla native-speaker check (#858).

**Owner decisions, 4–5 Dec (also in memory `project-full-figma-match.md`):**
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
- **Agents:** owner, 4 Dec night: 1–3 at a time when needed, Fable for review and features. Grok and Antigravity (the owner's external agents) work from briefs the owner relays. Give each one ports and fresh branches from main, and never let two agents push to one branch.
- **Merge script:** `chain2b.sh` (scratchpad; recreate it if gone). For each PR in turn it fast-forwards to the PR branch, merges `origin/main` (resolving only conflicts in `packages/tokens/src/css.ts` and `scales.ts` by keeping both sides), pushes, waits for all 6 checks, then merges with retries (GitHub TLS timeouts happen). Many PRs append to the same lines of `css.ts`, so always merge them one at a time.
- **Pre-push checklist:** run the root `pnpm lint`, not just the storefront one, because it also lints `packages/ui` and the e2e folder.
  - The token lint reads "#NNN" in strings, such as test names, as a hex colour. Write "issue NNN".
  - Unused e2e fixtures fail `@technova/e2e:lint`.
- **Local e2e:**
  - Under load (several dev servers), whole suites time out at about 30–40 s. Rerun with `--workers=2` or `3` before blaming code.
  - The account address-book tests and `category.spec.ts` mobile toolbar flake.
  - After rebuilding `@technova/tokens` while `next dev` runs, every route answers 500. Delete `.next/dev` and restart.
- **Browser checks** (chrome-devtools MCP) catch what tests miss: the stacked drawers, the mega menu semantics and the layout shifts were all found by the owner's eyes, not CI. Always look at a page before calling it done.
- **The owner's local view on :3100** was running Grok's branch `feat/889-category-below` in the main checkout. The lead's test server is :3150 and is restarted often, so reload stale tabs.

## 0b. Previous handover, 4 Dec 2026 (morning): launch code complete
**Launch:** TMEBD live on **10 Dec 2026**; feature freeze 8 Dec evening. **The launch code is complete**: no open launch-blocking bug. Launch milestone: 185 closed / 75 open, and the open ones are almost all hosting/launch ops (~44) and TMEBD/owner inputs (~18). Two full real-stack QA passes and a final pre-launch security review (#35) are done and their findings fixed. 141 PRs merged since 3 Dec.

**Working rules (owner):**
- **No new agents for now** (owner, 4 Dec: "no new agent please"); no agents were running at handover. Before that: up to 3 at once, models mixed by task (opus security, fable features, sonnet research/QA, haiku mechanical). See the memory files.
- Wait for CI with background `gh` scripts (they cost no tokens). Do small reviews and fixes yourself.
- **The GitHub repo is public** (owner, 4 Dec, for free Actions minutes, "until the full development complete"). Nothing secret, no client data, no cost prices in commits, issues or PRs. Make it private again when development is done.

**Lead process:**
- The lead (main session) is product owner and merges PRs via merge commit once checks pass and a review is done. Auth/payment PRs also get a `security-engineer` review.
- The `e2e` job is not required, but auto mode refuses to merge with any red check, so treat e2e as required in practice.
- Never force-push. If GitGuardian flags a fake test secret in history, replace the PR with a squashed `-vN` branch from `origin/main` and prove the tree is identical (done for #736 → #782).
- **CI:** `test:integration` runs with `--maxWorkers=1 --workerIdleMemoryLimit=1500MB` (#844; `--runInBand` ran out of heap). The "Connection Error: Connection ended unexpectedly" lines in its log are noise; a red run is a real failing test (see #865). `pnpm audit --prod --audit-level high` runs in CI (#861).
- **e2e runs the whole suite per client (issue 818, 12 Dec):** the `e2e` job is a `client` matrix (`tmebd`, `arvex`), one job each, side by side, about 13 minutes (timeout 30). A new client folder needs a line in the matrix. The tests read the client's own files through `e2e/tests/helpers.ts` (`clientPage()`, `clientFaq()`, `pageIndexable()`, `clientHome()`, `inCatalogue()`, `hasFilterPage()`); a test for something the client lacks skips with the reason. See `e2e/README.md`. This replaces the sequence of #1105 (one job, a second build, only the wording spec on :3002) and the "allowed to 404" and "only this spec runs for Arvex" notes below.
- **Wording sweep (#1105, 8 Dec):** `arvex-wording.spec.ts` fails if any page, in EN or `/bn`, on desktop or mobile, mentions installation, an installer or a site survey (Bangla ইনস্টল / স্থাপন / সাইট সার্ভে too), including closed menus, meta tags, aria-labels, alts and JSON-LD. Nothing is allow-listed: fix the wording or gate it on `features.installation` / `features.packageBuilder`. It skips for a client that installs. The mock footer text now says "delivers", not "installs". Arvex's help/FAQ/about/contact are allowed to 404 until #818. Only this spec runs for Arvex, because the rest of the suite still expects TMEBD's info pages and hero slides. Helpers: `clientInstalls()`, `ipCameraHome()`, `clientHasContent()` in `e2e/tests/helpers.ts`.
- **CI traps that failed PRs on 3 Dec:** (1) `packages/clients/test/no-client-names.test.ts` fails any file under apps/, packages/ or e2e/ that names a client (comments and `?? "<client>"` fallbacks too); (2) lint reads `#123` inside a string literal as a hex colour, so keep issue numbers in comments; (3) no literal passwords in tests: derive them.

**Built and merged, 3–4 Dec (see `gh pr list --state merged`):**
- **Shop:** catalogue with spec filters, search, brand pages and 4 curated indexable landing pages, product page (research copy, photos, Buy now, sticky bar, quick view, discontinued note), cart drawer and header count, checkout (COD, pay at showroom), accounts (phonepass), orders, tracking, guest order lookup (60-day window), invoice download, help/FAQ/contact, 8 info pages, full `/bn`, GA4 after consent, sitemaps, security headers, maintenance page (`MAINTENANCE=on`).
- **Admin:** 10 roles with RBAC + audit, stock tab (threshold, Notify me / Request switches), stock count CSV upload, discontinued flag, order queue with BD filters and bulk actions, invoice PDF (EN/BN), COD and showroom cash-received prompts, redirects, Theme & layout (palettes only), back-in-stock emails, menu hidden per role.
- **Switched off until the owner adds keys:** SSLCOMMERZ + bKash (`docs/runbooks/online-payments.md`; checklist #863), Pathao + Steadfast (`docs/runbooks/courier-api.md`), shopper dark mode.
- **Data:** research is complete: 1,227 of 1,228 products have a description, 1,216 features, 737 key specs, 468 at least one filter value (PRs #819, #867; 70 high / 427 medium / 305 low confidence; 7 review flags in the research worktree's `data/tmebd/enriched/PROGRESS.json`). ERP id 74 is an accounting line and is excluded (#868). About 20 best sellers (cables, adapters, memory cards) still lack key specs: TMEBD's product details would fix them. 1,168 products publish after the next import (183 unbranded accessories kept published, lead decision); 460 are indexable once they have photos. Per-metre cable rule, category icons, PoE switch specs.
- **Ops:** runbooks in `docs/runbooks/` (deploy, rollback, restore, re-import, reindex, secrets, emails, Cloudflare Access, maintenance, security scan, courier API, payments), error tracking (Sentry protocol, off until `SENTRY_DSN`), production compose fixed and checked in CI (#815).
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
- **Theme & Layout (4 Dec, pulled into launch):** Admin → Settings → Theme & layout (`theme.view`; publishing needs `theme.edit` + `theme.publish`: Owner, Developer). Stored as the `theme` key of `shop_settings`; a publish is audited and shows on the second request to each page: the theme has its own `theme` cache tag served stale while it refreshes, so no shopper waits for a render, and the shop host is purged at Cloudflare at once and again about 10 s later so the edge never keeps the old page (#1454, 19 Dec) (drafts, versions and rollback added by #354 on 18 Dec; admin-only storefront preview of the draft #358 and logo slots #357 after it). Switches: palette (the client's `theme.json` only), hero A/B/C, and (epic 855 PR 3, issues 361–363) desktop header v2 / V1 "Browse categories" (12:3164), home layout A Classic / B Editorial / C Deals-first (140:2277; C = a sale bar above the header on every page from the live campaign or flash deal and a public coupon, the flash deal first, then the first three hero slides as compact tiles instead of the hero), sign-in style C In-site / A Classic / B Modern split (A and B keep the site header and footer: owner, 19 Dec), heading font Inter / Poppins / Montserrat (A08 144:1531; it sets `--tn-font-display` for h1–h3; a palette's own `displayFont` in `theme.json` is not applied by itself); the flags `installation` and `shopper_dark_mode` (off); `wishlist` and `compare` (on, in `DEFAULT_ON_FLAGS`; off hides every entry point and closes their pages and the wishlist Store API, data kept: #1426, #1427); `reviews` and `qna` (on, in `DEFAULT_ON_FLAGS`; off drops the tabs, rating row and AggregateRating, and their Store API answers 404, rows kept: #1428, #1429), and `store_pickup` (#1434, on; a theme saved without it keeps pickup on: off hides the checkout's pickup card and "Pay at showroom", the product page's pickup line and the footer mark, and the Store API stops listing and refuses pickup and the showroom payment; orders already placed are unchanged). **#1431/#1432 closed as covered by #323** (lead, 19 Dec): "Request this product" and price alerts keep their single switch in Business & legal → Stock (`demand.product_requests`, `demand.notify_me`; price alerts follow Notify me). **#1433 `pc_builder` waits for the PC builder (#564)**: no flag until there is a feature to switch. **Bangla site** `bangla_site` (#1435, 19 Dec; on = today, default-on like `store_pickup`): off hides the language switch, hreflang and the /bn sitemap, emails link to English, and /bn answers a **302** (temporary, never 301) to the English page, except guide articles, which may be Bangla-only; it is a **long-term decision, not a quick test** (Google drops the Bangla pages and can take weeks to list them again), so the admin warns and asks to confirm. **No "Powered by" credit** (owner, 19 Dec: #1436 closed). **#1431/#1432 closed as covered by #323** (lead, 19 Dec): "Request this product" and price alerts keep their single switch in Business & legal → Stock (`demand.product_requests`, `demand.notify_me`; price alerts follow Notify me). **#1433 `pc_builder` waits for the PC builder (#564)**: no flag until there is a feature to switch. **Designed options only** (lead, 4 Dec). **Card style and corner radius are dropped from epic 855** (owner, 19 Dec); the schema refuses them. **Every page inlines the CSS of exactly one palette, the one in use, in one `<style>`; no stylesheet holds palette colours** (#359, 19 Dec: one render-blocking stylesheet instead of two, so the default-look HTML is about 1.5 KB gz bigger than before and no longer byte-identical; it is the same look). A heading font adds its rule to that `<style>`. Per-palette screenshot baselines run in the e2e job when the look can change (#364, `e2e/README.md` "Screenshot baselines"); since issue 855 (22 Dec) they are **not in git**: main records them after each push as the artifact `visual-baselines-<client>` (90 days; the Actions cache is full and evicts within the hour) and a PR downloads the newest and compares; an intended change of look gets the PR label `visual-change` (recorded, not compared, uploaded as an artifact). Square mark (#1423): a fourth logo slot (square, ≥ 512 px) drives the favicon, apple-touch and manifest icons (published theme only, `?v=` cache-busting; a preview does not change icons); the checkout header uses the uploaded logos; a draft preview that switches the Package Builder on opens it for the previewing browser only. **Icon colours after a palette publish (#1448):** `theme-color` changes on the next page; the manifest colours and the maskable icon background (and the disc of the other icons) are redrawn at once on the server, but icon URLs are versioned by the uploaded mark only, so browsers keep the old icons up to their 1-hour `max-age`, and an installed app keeps its icon until the phone re-reads the manifest. A preview never changes the manifest or icons. **Preview needs** the Cloudflare cache rule to skip requests with the `tn_theme_preview` cookie, or an edge-cached page shows the live look to the previewing admin (customers are never affected). Details: `docs/architecture/modules-and-apis.md` §1.9, `packages/tokens/README.md`.
- **Courier APIs pulled into launch (owner, 4 Dec), switched off by default:** Steadfast, Pathao, RedX and eCourier. Nothing changes until the owner saves a courier's keys under Settings → Integrations (mode `Off` switches it off again); manual booking stays as the fallback. Status is asked every 15 minutes; a callback only makes the store ask sooner. **Orders → Shipments** (#492, #856) lists every parcel, also those sent by hand; bulk booking and the price and area lookup show there while a courier is on. Keys, what each courier can do and the test checklist: `docs/runbooks/couriers-go-live.md`; day-to-day use: `docs/runbooks/courier-api.md`.

**Owner decisions, 4 Dec:** the 8 info/policy pages are final launch content (`status: approved`, indexable, in the sitemap; the owner edits them later). TMEBD **does not charge VAT**; **no refunds** at launch, returns case by case through the showroom (superseded 18 Dec: faulty on arrival replaced within 24 h with an unboxing video, refund only when not replaceable; TMEBD pages updated in issue 1560); manufacturer warranty through TMEBD. All researched product copy is approved: `copyApproved: true` in `clients/tmebd/import/import.json` drops the `unchecked_copy` noindex reason on the next `import:catalogue` (products stay noindex only while they have no photo).

**Next, in order:**
1. **Hosting** (owner arranges it). Then deploy with `docs/runbooks/deploy.md`: DNS cut-over, R2 upload of product photos (#65), **fresh catalogue import before staff edit prices or specs** (#67, the loader overwrites prices and attributes), `search:reindex`, stock count (#629, CSV upload in admin), email connector, GA4 id, Cloudflare Access, Cloudflare rate limit on search (#709).
2. **Go-live checklist #628** (it collects every live-only check from 3–4 Dec: Rich Results, Search Console, hreflang, staging static/ISR check, maintenance mode, keyboard audit, owner sign-off of `docs/sprints/sample-content-audit.md`, one Pathao sandbox booking, GET-body 405 through Cloudflare, ZAP baseline).
3. Before switching on online payments: #863. Before courier APIs: one sandbox booking.
4. Re-import so the new research reaches the shop (part of step 1).
5. #765 product-name normalisation together with the pre-launch re-import.

**Owner inputs still needed:**
- **Hosting** (owner handles; needed before 10 Dec).
- **Security review H1 (#35):** TMEBD's raw ERP export (12-month sales/revenue) is in the public repo's history (commit 3829e06). Owner accepted the exposure when making the repo public; options are keep (default), make private, or purge history.
- TMEBD: trade licence / TIN / BIN / DBID (#86), business mailbox and Cloudflare zone access (#85), Google account access (#538), distributor photo packs (#650), how electric/coax/telephone cable is sold (#840), native-speaker check of the Bangla (#858), stock count by 9 Dec.
- Delete stale remote branches: `chore/32-runbooks`, `feat/214-auth`, `feat/345-orders-admin`, `feat/342-order-queue` (old ones hold flagged test passwords).

**Local leftovers:** many `.claude/worktrees/*` (agent worktrees, `demo` = the owner's running demo on :3200/:9200 with photos on :9300, `qa5`, `qa4-real`, `research-all`). The shared Postgres container's init-script mount may point into an agent worktree; run `pnpm services:up` once from the main checkout when no tests are running. Agents share the scratchpad, so give temp files unique prefixes.

**Raw import inputs (4 Dec):** the git-ignored `data/tmebd/products_raw.tsv` and `data/tmebd/builder_attributes.csv` were copied into the main checkout on 4 Dec (git-ignored). The attribute sheet is research and cannot be rebuilt from the ERP: keep a backup. Corrections to the sheet are in git as `clients/tmebd/import/attribute-fixes.csv` and `attributesNotFor` in `import.json` (#775).

**Status at a glance:** `python3 tools/status/status.py`.

## 1. What this project is

A **white-label e-commerce platform** for computer and CCTV/security shops in Bangladesh. It has feature parity with Star Tech, Ryans and Tech Land, with an original design. One template is sold to many clients; each client changes only theme, logo, colours and presets.

| Client | Who | Address / contact | What they sell |
|---|---|---|---|
| **TMEBD = The Mihan Engineer’s** (first to launch) | CCTV/security retailer + installer | 583 Anamika Concorde, 1st floor, Shop 243–245 · 01832-298761 · tmebd.com | CCTV cameras, NVR/XVR, PoE, cable, access control, intercom, some IT |
| **Arvex Technologies** | Wholesaler/importer **and** retailer (retail first, dealer mode later) | 583 Anamika Concorde, 1st floor, Shop 202 · 01609-254301 · info@arvexit.com · arvexit.com (domain, owner 12 Dec) | Hard disks, CCTV accessories (imported: baluns, racks, PSUs, KVM), Wi-Fi cameras; same catalogue as TMEBD |

The visiting cards name **Ajharul Islam Miraj, CEO**, on both clients’ cards.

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
5. **Hosting:** not shared hosting. A VPS in Singapore (4 vCPU / 8 GB) + Cloudflare + R2 + backups. About US$45–75/month for TMEBD.
6. **Business rules:**
   - Delivery: no own delivery; courier APIs only (Pathao, Steadfast, RedX…).
   - Phone number: required and unique (one account per number). OTP comes later, when an SMS gateway exists.
   - Login: social login (Google/Facebook/Apple) is allowed but must add a phone number.
   - Payments: every gateway (bKash, Nagad, SSLCOMMERZ, COD) is configurable in admin. **EMI is an optional add-on.**
   - Out of stock: TMEBD **does not sell on order**. Zero stock means out of stock: Notify me, Request this product, similar items in stock. "Expected" shows only when a PO exists.
   - Installation pricing: TMEBD and Arvex both install (owner, 12 Dec 2026: Arvex installs too; `features.installation` is on for both). Installation is priced by **package-value bands** set in admin.
7. **Launch order** (superseded 3 Dec 2026: TMEBD goes live 10 Dec 2026, see the owner decisions below §2):
   - TMEBD store first: Sprint 0 starts 14 Dec 2026; soft launch 3 May 2027; **public launch 25 May 2027**.
   - Builders follow after launch: Phase 2 CCTV Package Builder → Phase 3 Security → Phase 4 Network/PC.
   - Arvex follows on the same code.
8. **Build approach:** backend and frontend together, in **vertical slices**, with the backend one sprint ahead. See `docs/WORKFLOW.md`.
9. **Admin (3 Dec 2026):** launch on **Medusa's ready-made admin** plus Medusa admin extensions for our own features. The custom B · Modern admin (Figma 142:2) is built **after launch** and replaces it screen by screen. **No multi-store switcher** (one installation per client).
10. **CMS (3 Dec 2026):** Payload runs inside the storefront Next.js app.

### Owner decisions, 3 Dec 2026 (supersede older notes where they differ)
**Owner handover (3 Dec 2026):** the owner delegated product ownership, all decisions and merging to the lead (main Claude session). The lead decides and records decisions here; the owner keeps final say on business matters.

**Launch: live public launch of TMEBD on 10 Dec 2026** (7 days from 3 Dec). Full process (issues, PRs, QA, review; the owner merges every PR), up to 5 agents in parallel.

| Topic | Decision |
|---|---|
| Launch scope | **Core shop** (catalogue, home, categories + filters, search, product page, stock states, Notify me + Request this product, cart, checkout, phone-login accounts, order emails, SEO basics) + **admin essentials** (Medusa admin, 10 default roles, business settings, Demand board, order handling) + **full Bangla `/bn` site**. Everything else is post-launch. |
| Payments | Launch with **Cash on Delivery + pay at showroom**. Online gateways (bKash, Nagad, SSLCOMMERZ) are configurable and **built after launch**; switched on per client in admin. |
| Couriers | **Manual booking** at launch: staff book on the courier portal and paste the tracking number. API integrations after launch. |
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
| Client inputs | Owner collects from TMEBD by **Day 2 (5 Dec)**: domain/DNS access, server account + card, legal details, policy texts; **stock count by Day 6 (9 Dec)**. |
| **No paid services** | Free and open-source software and free tiers only (Cloudflare free + Access ≤50 users, R2 free tier, GitHub free, Brevo/Resend free email tier, UptimeRobot free). No paid licences (e.g. no Medusa Enterprise: we build our own roles layer). Unavoidable usage costs belong to TMEBD's business (payment and courier fees, SMS later). |
| Hosting | **Decided later** (options: Oracle Cloud Always Free ARM, cheap VPS, planned VPS). Build must be host-independent: one Docker Compose production stack, multi-arch images (amd64 + arm64). Needed by ~7 Dec for a 10 Dec launch. |
| Cloudflare Access login | **One-time code by email** (free). Google sign-in optional later. |
| Secrets backup | Owner keeps an **encrypted offline copy** of the server boot secrets and the settings encryption key (own device + one printed/USB copy); used only if the server is lost. |
| Medusa licence | Build our own minimal RBAC + audit; never buy Enterprise. |
| Role matrix | 10 roles per `docs/architecture/data-model.md` §2.9 (branch docs/system-design). Accounts sees cost; **no refund feature at launch** (`refunds.create` Owner only; refund feature post-launch); Order manager no refunds; Writer edits product text + content; Content & SEO publishes directly. |
| `/bn` content | UI, menus, categories, policies in Bangla; **product names/specs/descriptions stay English** at launch. `/bn` product pages without a Bangla description show English with a notice and are `noindex` until translated. **Latin digits** in prices. |
| Delivery | **৳60 inside Dhaka, ৳120 outside**, store pickup free (editable in admin). |
| COD | **No limit**; staff phone the customer to confirm before shipping (no SMS/OTP at launch). |
| Analytics | **GA4 + Search Console** at launch (Google account in TMEBD's name), with a cookie consent banner. |
| Order alerts | Recipients set in admin settings before launch. |
| Merging | Owner merges PRs **whenever ready** (no fixed windows); bundled PRs per feature slice are fine. |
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
- Local MySQL (user `root`, no password): `tmebd_prod`, `arvex`. Same Yii ERP schema.
  - `prod_brands` holds **categories**; the brand is inside `model_name`.

### Code
- Monorepo on `main` (pnpm + Turborepo): see the root `README.md` for the folder map, first run and scripts.
- Built so far: see §0 (storefront, backend, admin extensions, tokens, catalogue import, CI). API contracts are in `docs/architecture/modules-and-apis.md` (store/admin routes, the search index §2.1, facets §1.3).
- The old `storefront/` prototype is in git history only (commit `3829e06`); its ERP import script is reference for the new import.
- `tools/figma_export_to_ai.py`: turns a Figma ⇧⌘E export folder into AI/PDF/SVG folders.

## 4. How to run things (gotchas)
- **Node:** use Homebrew Node: `export PATH=/opt/homebrew/bin:$PATH`. The nvm Node 14 in PATH is an x86 binary and fails ("Bad CPU type").
- **Figma API gotchas:**
  - A failed `use_figma` script rolls back everything.
  - **Clone across pages drops tint opacity and breaks prototype links; move with `appendChild` instead** (keeps IDs, opacity and links).
  - Load fonts via `getRangeAllFontNames`. Bangla text must use Hind Siliguri, as must the ৳ sign.
  - `setReactionsAsync` works with `DISSOLVE` transitions (SLIDE_IN silently failed).
- **Cached catalogue pages (#1274):** a page that reads `searchParams`, makes a `cache: "no-store"` fetch (incl. `getRedirectRules()` from `lib/redirects.ts`; use `getCachedRedirectRules()`) or has a dynamic segment without `generateStaticParams` is rendered per request and sent `no-store`. Product pages (proxy rewrites the clean `/{handle}` to `app/[locale]/%5Fp/`, using a 1-minute list of top-level category handles), All Brands (`?q=` goes to `%5Fq/brands`) and showrooms are ISR at the origin (`x-nextjs-cache`; All Brands and showrooms send `s-maxage=600`). **Listings (category, landing, brand page, price list) stay per request on purpose:** a filter/sort change is a client navigation that must stay within one route, or the sidebar, focus and scroll are lost (#1232; a twin route remounts the page). Catalogue documents (products and listings) get `Cache-Control: public, s-maxage=60` from `next.config.ts` headers (`edgeCacheRules`: edge only, same HTML for everyone, never on `RSC`/prefetch/`_rsc` requests; the proxy cannot do this because Next strips router headers before it runs), and the listings' clean index query is cached; the proxy sets `no-store` on any query the page reads, and its header wins over next.config's. Only known products (the in-memory catalogue list, `lib/product-handles.ts`) go to the product twin, so no 404 becomes an ISR entry (#1482: before, every made-up `/{slug}` was stored, ~200 KB each); an unknown path's product lookup is uncached, and a product lookup gives up after 5 s. Unknown paths the proxy can judge get a complete server-rendered 404 page (#1667, `missingRoute` in `lib/query-route.ts`); every `notFound()` inside a page is still Next's error shell (`__next_error__`; ADR 0006 lists which); a dynamic API before `notFound()` in an ISR route is a 500, not an uncached 404. Guides, authors and showrooms (#1484): only published slugs and existing listing pages go to their ISR routes; any other one goes to a per-request twin (`app/[locale]/%5Fq/{guides,author,stores}`), using the known slugs in `lib/known-slugs.ts` (set by `guideCatalogue()` and `loadShowroom()`, so they follow `cms:posts`/`settings`; a new article renders per request once, then is cached). While the product list is missing (cold start), every path renders per request, real products included (#1482 regression in v0.33.0: the earlier handle-shape fallback stored each cold-start 404 as an ISR entry, each rendered in 20–25 s while the list loaded), with a log line if still missing 5 min after start; a per-request render reads the list in memory only, for at most 0.5 s, never the walk fallback (the mega menu then has no counts), ISR renders still wait for it. **Next upgrade check:** `lib/nav-menus.ts` tells the two apart with Next's private `next/dist/server/app-render/work-unit-async-storage.external` (`type === "request"`); after a Next upgrade confirm the path and store types still exist (`e2e/tests/cold-start.spec.ts` fails if a 404 waits again); `findProduct` skips segments that cannot be handles once the list is loaded (with no list it looks everything up, so staff-typed or Unicode handles still work). Unknown-slug twins are sent `no-store`, not the guides' `s-maxage=600`. Dotted paths (#1486): the proxy matcher skips any path with a dot, so a `next.config.ts` `afterFiles` rewrite (`lib/dotted-paths.ts`) sends every dotted path no file or static route answers (`/wp-login.php`, `/.env`, `/en/guides/x.php`) to a per-request 404 (`app/[locale]/%5Fq/missing`); real files, `/_next`, and the dotted route handlers (`/feeds`, `/sitemaps`, `/brand-icon`, `/api`, `/cms`) are untouched. The 404 is sent `no-store`; the guide/author edge rules (`cmsEdgeCacheRules`) skip dotted paths, else their `public, s-maxage=600` would win (a `/brand/<file>` miss keeps the logo rule's day-long header). A new dynamic route handler serving dotted paths must be added to `DOTTED_ROUTE_PREFIXES` (`e2e/tests/dotted-paths.spec.ts`). A `listing`/`catalog` revalidation makes the proxy reload its category list; `search:reindex` ends with a `listing` revalidation. **Cloudflare (arvexit.com, 15 Dec):** rule "Shop pages (respect origin s-maxage)": Edge TTL follows the origin's Cache-Control (bypass without one), no `rsc`/`next-router-prefetch` requests, no 5xx stored, Browser TTL bypass; ADR 0006 §2 "As built". Ad tags (`utm_*`, `fbclid`, `gclid`) do not count as a query (`lib/query-route.ts`). A new top-level folder in `app/[locale]` must be added to `OWN_ROUTES` (a unit test fails otherwise). `e2e/tests/catalogue-cache.spec.ts` fails if these pages go `no-store` again.
- **Whole-catalogue list in memory (#1455, 19 Dec):** pages never call `listProductsForSitemap()` directly; they use `catalogProducts()` from `lib/data/catalog-memory.ts` (loaded by a timer from `instrumentation-node.ts`, reloaded after a `listing`/`catalog` revalidation and every 10 min). Reason: an ISR render waits for a stale `unstable_cache` entry, so the whole-catalogue walk made the first product page or 404 after each revalidation take 4–9 s live. `deploy.sh` warms `/`, `/bn`, one made-up 404 path (#1482: live, the first 404 after a deploy took ~20 s, later ones 0.5 s; cause not found locally), 10 categories and 20 products after the smoke test. **Owner, Cloudflare (#1447):** set Browser TTL to "Respect origin" in the "Shop pages" and "Shop icons" rules; "Bypass cache" appends `no-store` to cached GETs (ADR 0006, runbook `cache-purge.md`).
- **Mega menu columns on demand (#1455, 19 Dec, branch `perf/lighter-shell`):** the v2 desktop mega menu's link columns, except Top brands, are no longer in every page's HTML and RSC payload. Each panel keeps its trigger, its **Top brands** column (brand landing links stay crawlable sitewide, owner 20 Dec), its promo tile and its footer (summary and "Show all <category>" link) in the HTML. The columns come from `GET /api/mega-menu/<locale>` (ISR, same data, tags and 10-minute safety net as the layout, via `lib/nav-menus.ts`; allow-listed in Caddy's `@public_api`). `MegaMenuEscape` fetches them when the pointer or focus first reaches the bar, or when a desktop-wide page is idle, and opens a panel once they are in. Without JS, a panel shows its brand links and footer link. Sub-category links stay in the HTML through the phone menu. A published CMS menu has no generated brand column, so all its columns load on demand. Header V1 is unchanged.
- **Web research:** the session that ran the TMEBD research hit its web-search limit. About 850 TMEBD products are still unresearched.
- **Security:** never bypass site bot protection (no spoofed user agents, no browser extensions to scrape Hikvision). Never use TMEBD’s current website as a data source: it’s a dummy site.
- **Figma AI credits** are the user’s. Use them only for illustrations, never for product photos.

## 5. Open items / waiting on the client
- **TMEBD inputs for the launch** (owner collects): domain/DNS access and hosting account by 5 Dec; legal details (trade licence, TIN, BIN, DBID) and policy texts by 5 Dec; courier portal accounts by 6 Dec; staff list with roles by 7 Dec; **stock count by 9 Dec 12:00**. Full list: `docs/sprints/launch-plan.md` §6.
- **Hosting choice** (free-only rule): needed by ~7 Dec.
- **Post-launch accounts:** bKash, Nagad, SSLCOMMERZ and courier API keys (online payments and courier APIs come after launch).
- **Visiting cards:** placeholder contact details in Figma must be fixed before printing.
- **Values to confirm later:** installation band values, PSU specs. (Arvex baluns are sold per pair, #116.)
- **Research:** about 850 TMEBD products unresearched (`data/tmebd/RESEARCH_BRIEF.md`).
- Older questions in issue #1: most launch ones are answered in §2; the rest belong to post-launch work.

## 6. Next steps
See §0 "Next, in order". The day-by-day plan is in `docs/sprints/launch-plan.md` (milestone "Launch · 10 Dec 2026"). The lead runs `python3 tools/status/status.py` at the start of each session, dispatches **one agent at a time**, reviews and merges.

## 7. Session record: 3 Dec 2026
Everything done in this session, in order.

### Decisions (owner-approved)
| # | Decision |
|---|---|
| 1 | **Master design = Figma 283:1159** (TMEBD Real Site · Desktop) for every client |
| 2 | Old `storefront/` prototype **deleted**; start fresh (still in git history, commit `3829e06`) |
| 3 | **Admin at launch = Medusa's ready-made admin + Medusa admin extensions.** Custom B · Modern admin (142:2) comes **after launch** (milestone P4) |
| 4 | **One installation per client**: no multi-store switcher (admin-panel-spec §5.1 marked superseded) |
| 5 | **Payload CMS runs inside** the storefront Next.js app |
| 6 | Agents may commit and open PRs on **feature branches**; only the owner merges to `main` |
| 7 | **Default staff roles** ship ready-made (Owner, Manager, Order manager, Sales/Showroom, Warehouse/Stock, Accounts, Content & SEO, Writer, Support read-only, Developer/our support via break-glass); invite = pick a role; custom roles by duplicating |
| 8 | Work comes from **GitHub issues** (epics → sub-issues); milestones = slices S0–S8, then P2–P4 and Arvex rollout |
| 9 | **Design backup**: monthly `.fig` on a GitHub Release + JPG of every frame on branch `design-screens` (`WORKFLOW.md` §8) |

### Repo changes (all merged to `main` via PR #621 on 3 Dec 2026)
| Commit | What |
|---|---|
| `6162d2a` | Removed `storefront/`; added `docs/WORKFLOW.md`; decisions into HANDOFF, CLAUDE.md, admin-panel-spec |
| `add9546` | `tools/backlog/`: drafting brief, 4 area drafts, merge + GitHub creation scripts |
| `a1328b9` | Full admin-access epic; demand-module ownership note |
| `e79d2ec` | WORKFLOW §8 design backup routine |
| (this commit) | `docs/BACKLOG.md` index; HANDOFF session record; final tooling (`finalize.py`, `state_all.json`, `frames.json`, generators) |

New/changed files: `docs/WORKFLOW.md` (how we build: roles, slice loop, git, issues, definition of done, backup), `docs/BACKLOG.md` (every epic → issue number), `CLAUDE.md` (read HANDOFF then WORKFLOW; new rules), `tools/backlog/*`.

### GitHub backlog (repo `raihan-uddin/tech-ecommerce`, public)
- **620 issues = 93 epics + 527 sub-issues**, each sub-issue linked under its epic; 13 milestones with due dates; 22 labels (`type:*`, `area:*`, `priority:p0–p2`, `platform:mobile`, `client:*`, `phase:post-launch`). Verified: no duplicates, nothing unlinked.
- Areas: A Foundation/data/ops/access (15 epics), B Storefront (22), C Admin (33), D Integrations/CMS/SEO/Package Builder (22), plus #1 Owner decisions.
- Every issue: Summary · Figma links · Spec refs · Details · Acceptance criteria · Dependencies · Out of scope.
- Full index: `docs/BACKLOG.md`. Source of all issue text: `tools/backlog/merged.json`. Issue numbers: `tools/backlog/state_all.json`.
- How it was made: 4 drafting agents (one per area) from HANDOFF/WORKFLOW/specs/Figma → merged (placeholders mapped, `/bn` and robots duplicates removed) → `create_issues.py` (3 parallel workers).

### Design backups (done 3 Dec 2026)
| What | Where |
|---|---|
| Editable `.fig` (63 MB) | GitHub release `design-backup-2026-12` + owner's Mac `~/Downloads/FIgma/TechNova-design-backup-2026-12-03/1-figma-source/` |
| 16 page PDFs, high quality, sRGB (739 pages, 1.3 GB) | Release + `…/2-page-pdfs/` |
| Brand assets TMEBD + Arvex: logos, web logos, header options, visiting cards (print artwork + proof with guides), colour boards in SVG/PDF/PNG 4000 px/JPG (637 files) | Release `technova-brand-assets-2026-12-03.zip` + `…/3-brand-assets/` |
| JPG of every frame on all 16 pages (817) + `INDEX.md` | Owner's Mac only: `…/4-frame-images/` (kept out of git on purpose) |

⚠️ Both clients' visiting cards still show **placeholder contact details** (phone, email, website, address). Fix them in Figma before printing.

### Issue screenshots
Issues link to Figma frames (no embedded images, to keep design files out of GitHub/git). Epic ids (A-01…) in issue text are links to the issues (`tools/backlog/finalize.py --no-images`). A short-lived `design-screens` image branch was deleted on 3 Dec 2026 for repo size.

### Owner to-dos
- Collect the TMEBD launch inputs (§5) and choose hosting by ~7 Dec.
- Optional: set ECC `hook_profile` to `"minimal"` in `~/.claude/settings.json` for fewer approval prompts (Claude may not lower it itself).
- Optional: in GitHub → Settings → Billing, keep the Actions spending limit at $0 so CI can never charge.

### Gotchas learned
- Medusa v2 core RBAC and audit logs need a **paid Enterprise licence**; under the no-paid rule we build a minimal RBAC + audit ourselves. Staff log in by email; core has staff MFA (TOTP). Customer phone login is a custom `phonepass` provider.
- Most mobile frames (M13–M44) exist only on the generic page 47:19611, not on TMEBD mobile 283:1160.
- The Build Plan doc still lists the B · Modern shell, old repo folders and the prototype in Sprint 0; HANDOFF and WORKFLOW override it.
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
- **#749 (held):** merge `main` into it before marking it ready.
