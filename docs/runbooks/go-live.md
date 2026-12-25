# Go live: opening a shop to the public (single server)

Issues #104 (cut-over) and #628 (pre-launch lock). The same steps for every client. Replace the variables:

| Variable | What | Example |
|---|---|---|
| `{DOMAIN}` | the shop's own domain | `example.com` |
| `{PROJECT}` | the installation, folder `/srv/{PROJECT}` | `<client>-prod` |
| `{CLIENT}` | the client's name | |

Source: `docs/HANDOFF.md` (12 Dec decisions), `infra/README.md`, and the runbooks linked below. **Status:** first written on 12 Dec 2026, before the first server existed. Deploy, rollback, reindex and Cloudflare Access have since been run on the first live installation ([README.md](README.md)); the other steps are a best reading of the scripts and docs. Fix this runbook in the same sitting when a step turns out different. Helper `dc` and the rules that apply to every runbook: [README.md](README.md).

## How the single server works

- **One installation** on one server, folder `/srv/{PROJECT}`. There is no separate staging server (owner decision, 12 Dec, #628). The same server is used for UAT before launch.
- **Before launch** the whole shop is behind **Cloudflare Access**: only listed testers can open it. The admin (`admin.{DOMAIN}`, with the content admin at `/cms`) is always behind Access.
- **Go-live** = take the Access lock off the shop hostnames. Nothing is redeployed and no DNS record changes; the tunnel and the records are the same before and after.
- **Rollback of the lock** = put the lock back. Five minutes.

## Roles on the day

| Role | Person | Does |
|---|---|---|
| Go-live lead | Lead developer | Runs the steps, decides go or stop |
| Owner | {CLIENT} owner | Gives the go, holds the Cloudflare and vault logins |
| Tester | {CLIENT} staff | Runs the smoke orders and the check list |
| Scribe | Anyone | Writes the time of each step in the launch log (a comment on the client's go-live issue) |

Production changes need the **owner's approval** (README rule). Ask for it at the start of the day and again right before step 6.

---

## Step 0. Two days before

Do these at least two days before the go-live day. Tick them in the issue.

- [ ] **UAT signed off:** no open Critical or High bug ([../uat/README.md](../uat/README.md)). Script `03-prelaunch-lock.md` part A passed and part C (put the lock back) was tried once.
- [ ] **Release chosen and deployed:** the tag was cut **after** the catalogue import fix (#113) and the Compose fixes; `deploy.sh` ran on this server and ended with `✔ vX.Y.Z is live on {PROJECT}` ([deploy.md](deploy.md)). The host clone is on that tag (`git -C ~/tech-ecommerce fetch -q --tags origin && git -C ~/tech-ecommerce checkout -q vX.Y.Z`).
- [ ] **GHCR images are Private** (GitHub → Packages). The host's `read:packages` token works.
- [ ] **Backups work and a restore was tried** once ([restore.md](restore.md)): a backup only counts once restored. The `age` private key is in the owner's vault, not on the server.
- [ ] **Cloudflare:** zone for `{DOMAIN}` active; tunnel running (`dc ps cloudflared` healthy); public hostnames `{DOMAIN}`, `www`, `api`, `admin`, `cms` all point to `http://caddy:8080`; SSL mode Full (strict); the two **media response-header rules** are set (`infra/README.md` §5); the one rate limiting rule is set (§5b: 50 requests in 10 seconds per IP → Block for 10 seconds, on `(http.request.uri.path wildcard "/search") or (http.request.uri.path wildcard "/bn/search") or (http.request.uri.path wildcard "/store/*") or (http.request.uri.path wildcard "/auth/*")`). HSTS stays off in Cloudflare (Caddy sets it).
- [ ] **Cloudflare Access:** an application for `admin.{DOMAIN}` (it also covers the content admin at `/cms`) with named staff emails; an application for the **shop hostnames** (`{DOMAIN}`, `www.{DOMAIN}`, and `api.{DOMAIN}` if the shop's own pages need it) with the testers' emails. Keep the shop application **separate** from the admin application so unlocking the shop never touches the admin. If you want the origin to re-check tokens, see the end of [cloudflare-access.md](cloudflare-access.md).
- [ ] **The first day in the admin is done:** every line of [new-client.md § 4](new-client.md#4-the-first-day-in-the-admin), among them the order alert addresses, the Bangla address, the return days and the promises on the home page. The delivery **charges** are in Settings → **Locations & Shipping**; the free-delivery amount, VAT and the low-stock limit are in Settings → Business & legal. The contact email is the one the owner confirmed.
- [ ] **Email:** Brevo key and sender saved under Integrations → Transactional email, mode **live**; the domain is authenticated (SPF, DKIM, DMARC pass on a test mail: [order-emails.md](order-emails.md), `infra/email-dns.md`). A placed test order sends its email.
- [ ] **Payments:** a shop without live gateway keys opens with **cash on delivery and showroom pickup only**. Check Settings → Integrations: online gateways are **off** unless the owner has live keys. If one is on, do step 7's real-money orders.
- [ ] **Couriers** booked by hand (API keys off).
- [ ] **Turnstile on (#1179):** `TURNSTILE_SITE_KEY` (storefront) and `TURNSTILE_SECRET_KEY` (medusa-server) are set. The public forms take files (the contact form accepts one 5 MB file, #851) and are only rate-limited per IP without it (contact: 40 posts and 5 with a file per hour). Check: the contact page shows the Cloudflare check.
- [ ] **Catalogue and copy:** all products have {CLIENT}'s own approved descriptions (owner's rule, HANDOFF 12 Dec); bulk prices and flash deals the owner wants are entered; Featured products switched on.
- [ ] **Stock** counted by {CLIENT} staff and uploaded (Inventory → Stock count). A shop never gets another shop's stock ([../uat/02-admin.md](../uat/02-admin.md) A2).
- [ ] **Search** reindexed ([search-reindex.md](search-reindex.md)) and the category filters (for example Resolution) show.
- [ ] **Monitoring:** `SENTRY_DSN` set (error test seen in the dashboard), `HEARTBEAT_URL` and the log-alert email (`ALERT_*`) set, an uptime check on `https://{DOMAIN}/` is created but **paused** until step 8, and one on `https://api.{DOMAIN}/health`.
- [ ] **What does `{DOMAIN}` serve today?** Open it in a browser and with `dig {DOMAIN}`. If an old site or parked page is there, write down its current DNS records. **Keep every mail record** (MX, SPF, DKIM, DMARC, mail CNAMEs) untouched through the whole cut-over.
- [ ] **Placeholder pages decision:** the info pages with `status: placeholder` are served but are `noindex` and out of the sitemap until their files are set to `approved` (HANDOFF §0-dec12). The owner decides whether to approve them before launch (that needs a rebuild and a new release) or after.
- [ ] **Owner checks** the go-live check list below once, together with the lead.

## Step 1. Freeze (go-live day morning)

1. Say in the team channel: **freeze**. No deploys, no catalogue changes except by the go-live lead.
2. Open `https://{DOMAIN}` as a tester (through Access). Check the home page, one category, one product, one search.
3. `dc ps`: every service healthy. `df -h` and `free -h`: room on the disk and memory.
4. Open the launch log.

## Step 2. Final data refresh ("final import")

Only if the catalogue or its prices changed since the last load. **Read the one rule** in [catalogue-reimport.md](catalogue-reimport.md): a re-import writes the file's prices over the shop's. Once staff have started editing prices or specs in the admin, **do not re-import**.

A client with `catalogueFrom` in its `import.json` sells another client's catalogue: its file is built locally, without the other client's cost and stock ([catalogue-first-import.md](catalogue-first-import.md)). If a refresh is needed:

1. On the laptop, build the merged file (`catalogue-first-import.md`, "Build the file").
2. Copy it to `/srv/{PROJECT}/import/`.
3. **Take a manual backup first:** `~/tech-ecommerce/infra/scripts/backup.sh /srv/{PROJECT} manual`.
4. Dry run, read the report (creates, updates, price changes), then load inside the backend container exactly as in [catalogue-first-import.md](catalogue-first-import.md).
5. Rebuild search: [search-reindex.md](search-reindex.md).
6. After a catalogue import, run once `medusa exec ./src/scripts/price-history-baseline.ts` inside the backend container (the same way the first-import runbook runs the load; locally it is `pnpm --filter @technova/backend price-history:baseline`), so each variant's price history starts from the new price.
7. Spot-check ten products against the owner's price list, including one with a bulk price and one call-for-price product.

Note: the loader writes product names and descriptions only when it **creates** a product. A re-import will **not** replace the approved descriptions already in the shop, and how new copy is loaded later is an open decision (see [Gaps](#gaps-found-while-writing-this-open-for-the-lead)). Do not rely on a re-import to load copy.

If nothing changed: write "no refresh needed" in the log and go on.

## Step 3. Remove the UAT test data

UAT left test orders, customers, alerts, reviews and questions in the shop. They must be gone before the shop is public: customers must not see test reviews, and real orders must start at a clean number.

**There is no wipe script yet** (Gap, #628). Choose with the owner before launch day, in this order of preference:

1. **Clean baseline restore (recommended).** Right after the catalogue and stock were loaded and **before UAT began**, take a manual backup named in the log as the "clean baseline" (`backup.sh /srv/{PROJECT} manual`). On launch day restore it with [restore.md](restore.md), then redo whatever staff entered in the admin since (stock count, settings, prices, copy). Only workable if few changes were made after the baseline; otherwise use option 2.
2. **Remove the test rows by hand in the admin:** cancel and archive test orders, delete test customers, reject test reviews and questions, clear test alerts and requests in Demand. Order numbers do not reset. Ask the lead developer for any row the admin cannot delete. Never run SQL on the production database without the owner's go-ahead and a fresh backup.
3. **Accept the test orders** (owner's decision): cancel them so they do not count, and note that order numbers start higher than 1.

After the wipe, compare counts with the numbers noted before: **products, prices and stock unchanged** (#628 criterion). Write both counts in the log.

## Step 4. Final checks while still locked

Run the smoke checks (step 5) through Access first, as a tester, from a phone and a laptop. Fix anything now: after step 6, mistakes are public.

## Step 5. The smoke test (run it twice: once locked, once after unlock)

Do every line. `{SHOP}` = `https://{DOMAIN}`.

**From the server** (`deploy.sh` already ran these when it deployed; run again by hand if something was touched):

- [ ] `dc ps`: every service is `healthy`.
- [ ] `curl -s https://api.{DOMAIN}/health` answers 200 (when locked, through the tester's browser or an Access service token).
- [ ] `https://api.{DOMAIN}/app` and `https://api.{DOMAIN}/admin/users` answer 404.
- [ ] `https://{DOMAIN}/admin` answers 404; the admin is only at `admin.{DOMAIN}`.
- [ ] `https://admin.{DOMAIN}/app` without Access: Cloudflare's login (never the admin).

**By hand in the browser (tester, phone and laptop):**

- [ ] Home page, EN and `/bn`: logo, contact details, hero, products, footer.
- [ ] A category with filters, a brand page, search (a name, a model).
- [ ] A product: price, stock badge, specs, bulk price table (if any), photos load from `media.{DOMAIN}`.
- [ ] Cart, a valid coupon, **checkout with cash on delivery** to the end. The order shows in the admin Order queue. The confirmation email arrives (and the shop's alert email).
- [ ] The same order again **without an email address** (the box is optional). It shows in the Order queue and the shop's alert email arrives. Releases without #2135 send no alert for such an order: then the staff must watch the Order queue all day.
- [ ] **Showroom pickup** order to the end.
- [ ] Order tracking page finds the order.
- [ ] Sign up with a phone number, sign in, see the order.
- [ ] Admin: sign in through Access, open Order queue, mark one order packed and shipped with a fake tracking number, mark delivered, then cancel the test order.
- [ ] Info pages open (About, Delivery, Terms, Privacy, Contact, Warranty). They show {CLIENT}'s name and details, not another company's.
- [ ] If online payment is on: **real small orders** (a few taka each) by bKash and card, then refund each by hand at the payment company ([online-payments.md](online-payments.md)). Skip if no gateway is on.

**Search engine view (after unlock only):**

- [ ] `curl -s https://{DOMAIN}/robots.txt` shows `Allow: /` and both sitemaps, and not `Disallow: /`.
- [ ] `curl -sI https://{DOMAIN}/` has no `X-Robots-Tag: noindex`.
- [ ] `https://{DOMAIN}/sitemap.xml` and `/sitemaps/bn.xml` list pages on `{DOMAIN}`.
- [ ] Home, category and product pages have no `noindex` in their source; the placeholder info pages do (expected).

## Step 6. Go live: take the lock off the shop

**Ask the owner for the go.** Note the time.

1. Cloudflare dashboard (owner's account, or ours with delegated access) → Zero Trust → Access → Applications.
2. Find the application that covers the **shop hostnames** (`{DOMAIN}`, `www.{DOMAIN}`, and `api.{DOMAIN}` if it was locked). **Change its policy to allow everyone** or **disable/delete the application**. Write down which, for the rollback. (Menu names are unverified: the dashboard may differ.)
3. **Do not touch** the application for `admin.{DOMAIN}`.
4. Wait about a minute. In a private window on mobile data, open `https://{DOMAIN}`: the shop opens without a code. Open `https://admin.{DOMAIN}`: still Access.
5. Run the "after unlock" half of the smoke test (step 5), and script `../uat/03-prelaunch-lock.md` part B.
6. If anything in Critical territory shows (checkout fails, wrong prices, errors): go to **Rollback** now.

**What the storefront does about robots and noindex.** There is no "pre-launch" switch in the code. `robots.txt` and the `X-Robots-Tag: noindex` header follow the **host name**: a host that is `{DOMAIN}` or `www.{DOMAIN}` (client.json `domains`) counts as production, so it always serves `Allow: /` and no noindex header; any other host (for example a `staging.{DOMAIN}` name or `localhost`) is treated as staging and gets `Disallow: /` and `noindex`. So while `{DOMAIN}` is locked, search engines are kept out by **Access alone** (they get the login page, not the pages), not by robots.txt. This means:

- There is **nothing to switch** in the storefront on go-live: removing the lock is the whole job. There is no robots or noindex to remove.
- The #628 check "robots.txt disallows all before unlock" **cannot be shown**: an anonymous request is redirected to Access and never reaches robots.txt. See Gaps.
- Placeholder info pages stay `noindex` and out of the sitemap by their own `status: placeholder` flag until approved.
- Product pages with `Hide from Google` or without a real photo stay out of the sitemap by their own rules.

## Step 7. DNS, tunnel and Cloudflare checks

No DNS record is changed at go-live; the lock was the only gate. Check, in the Cloudflare dashboard and from a terminal:

- [ ] DNS records for `{DOMAIN}`, `www`, `api`, `admin`, `cms` are **CNAME to the tunnel** (`<tunnel-id>.cfargotunnel.com`), **proxied** (orange cloud). The record `media` points to the R2 custom domain.
- [ ] No old A or AAAA record for `{DOMAIN}` still points to an old server.
- [ ] Mail records (MX, SPF, DKIM, DMARC) unchanged. Send a test mail to and from the shop's mailbox.
- [ ] `dig +short {DOMAIN}` returns Cloudflare addresses, not the old host's.
- [ ] Tunnel: `dc logs --since 10m cloudflared` shows no errors; the tunnel shows Healthy in Zero Trust.
- [ ] SSL mode **Full (strict)**; "Always use HTTPS" on; `http://{DOMAIN}` redirects to https.
- [ ] `https://www.{DOMAIN}` opens the shop. (Caddy serves both names and sets no redirect between them. The shop's canonical tag names the main address.)
- [ ] Cache rules: the shop's HTML may be cached; **cart, checkout, account and admin must not be**. Check `curl -sI https://{DOMAIN}/cart` and `/account` show `no-store` or `DYNAMIC`, never `HIT`.
- [ ] If an old site existed at `{DOMAIN}`: its old addresses that still matter are listed in **Redirects**, or are accepted as lost. Decide with the owner.
- [ ] If the TTL on any record the old site used was lowered before the switch (48 hours earlier, as the original plan says), raise it back after launch. Records proxied by Cloudflare do not need this.

## Step 8. Switch on the watching

- [ ] Resume the uptime check on `https://{DOMAIN}/`.
- [ ] Add `{DOMAIN}` in **Google Search Console** (verified owner) and submit `https://{DOMAIN}/sitemap.xml` and `https://{DOMAIN}/sitemaps/bn.xml`. Add the domain in Bing Webmaster if the owner uses it.
- [ ] **GA4:** the measurement id is in Settings → Integrations; GA4 only loads on the production domain **after the visitor accepts cookies**: open the shop, accept, and see the visit in GA4's Realtime. Check the browser console for blocked scripts once. Then set up the AI answers channel and explorations: [ga4-ai-channel.md](ga4-ai-channel.md).
- [ ] Google Business Profile: website link points to `https://{DOMAIN}`.
- [ ] Tell the owner and staff in writing: **the shop is live**. From now on all stock, price and content changes are made in the admin.
- [ ] Update `docs/HANDOFF.md` and close the client's go-live issue (only when every acceptance box is true).

---

## Rollback

Decide by what is wrong. Always tell the owner first.

### A. The shop must be hidden again (the quick one, 5 minutes)

Use for: a Critical bug, a wrong price shown, or checkout broken for customers.

1. Re-enable the Access application (or restore its old policy) for the shop hostnames. Take the time.
2. Check in a private window: the Access login shows. Check `curl -sI https://{DOMAIN}/` redirects to Access.
3. Write what happened in the launch log. Fix, retest (UAT script 03 part A and the smoke test), unlock again.
4. Orders placed while public are kept. Open the Order queue and **phone each customer** about their order.

If you only need to stop the checkout for a short time and not hide the shop, use [maintenance.md](maintenance.md) (`MAINTENANCE=on`): shoppers see a "back soon" page and the admin keeps working.

### B. A release is bad

Roll the code back with [rollback.md](rollback.md): `deploy.sh` with `previous-release`. Check if the database must be restored first (the owner decides; a restore loses orders since the backup).

### C. The data is wrong (a bad import)

Put the lock back (A), restore the pre-import manual backup ([restore.md](restore.md)), and note the orders lost between the backup and the restore so they can be entered again by hand.

### D. DNS or tunnel trouble

The records do not change at go-live, so this is not expected. If the tunnel is down: `dc ps cloudflared`, `dc logs --since 10m cloudflared`, restart it with `dc up -d cloudflared`; otherwise [incident.md](incident.md).

**There is no "DNS back to the old site" rollback** while the records already point to the tunnel: the lock is the switch. Does the client still have an old site on `{DOMAIN}`? Then its records change when the zone is set up. Decide with the owner **before** that day whether you can go back to the old site, and keep the old records written down (step 0).

---

## Hypercare: the first day (and the first week)

Someone from our side and one from {CLIENT} are on call from go-live until the shop has run a full day. Check at these times and write one line in the log each time.

**First hour (every 15 minutes)**

- [ ] `dc ps`: all healthy. `dc logs --since 15m medusa-server medusa-worker storefront caddy | grep -i error`: nothing new.
- [ ] Sentry: no new issue.
- [ ] The uptime check is green.
- [ ] Place one more COD order from a phone on mobile data. It arrives in the Order queue and the emails arrive.

**Every 2 hours on day 1**

- [ ] New orders arrive and have the right totals, delivery fee and address. A real customer's order: phone them the same day.
- [ ] Emails: the shop's alert email arrives for each order; customers did not report a missing confirmation ([order-emails.md](order-emails.md)).
- [ ] Memory and disk: `free -h`, `df -h`, `docker stats --no-stream`. Free memory stays comfortable on the 2-OCPU host.
- [ ] Search finds new and popular products ([search-reindex.md](search-reindex.md) if stale).
- [ ] The Demand page and Reviews page: look at new Notify me, requests, reviews and questions.
- [ ] Cloudflare: Security → Events for strange traffic; the rate limiting rule did not block real shoppers on `/search` or staff at sign-in (`infra/README.md` §5b).
- [ ] Search Console: the sitemap was read; no big error counts (check again on days 3 and 7).

**End of day 1**

- [ ] The nightly backup runs at 02:00 Dhaka time. Next morning check the new dump in R2 and the `HEARTBEAT_URL` ping.
- [ ] Count: orders, any failed or abandoned checkouts, any error spike.
- [ ] Write the day's summary in the go-live issue: what broke, what was fixed, what is open.
- [ ] Decide with the owner: keep the freeze (fixes only) for the first 2 days.

**Week one**

- [ ] Day 2: review the Activity log and the log-alert emails for permission denials.
- [ ] Day 3 and 7: Search Console coverage, GA4 events, Lighthouse on home and a product.
- [ ] Day 7: restore drill result noted; account register review ([../templates/account-register.md](../templates/account-register.md)); rotate any secret that was shared during the launch ([rotate-secrets.md](rotate-secrets.md)).
- [ ] Update HANDOFF with anything the next session needs.

## Go-live check list (one page, for the owner)

Tick every line before saying "go".

- [ ] UAT signed off, no Critical or High bug open
- [ ] Release live on the server, `deploy.log` ends with "is live"
- [ ] Backup made today; a restore has been tried once
- [ ] First day in the admin done ([new-client.md § 4](new-client.md#4-the-first-day-in-the-admin)); Bangla address filled in; email in **live** mode
- [ ] Order alerts arrive at an address that somebody reads all day
- [ ] Every promise on the home page and in the footer confirmed by the owner
- [ ] Stock counted and uploaded; prices checked by the owner
- [ ] UAT test data removed; product, price and stock counts unchanged
- [ ] Mail records safe; test mail works both ways
- [ ] Admin and content admin still behind Access
- [ ] Smoke test passed while locked (all lines)
- [ ] Rollback A understood by the person who would do it
- [ ] Owner's "go" given and logged with the time

## Gaps found while writing this (open for the lead)

1. **No pre-launch flag.** `robots.txt` and the noindex header depend only on the host name. A production host behind Access serves `Allow: /` and no noindex; only Access keeps crawlers out. #628's "robots.txt disallows all before unlock" cannot be demonstrated and is not needed while Access is on. If the owner wants a belt-and-braces switch, it needs a small change to `apps/storefront/src/app/robots.ts` and `proxy.ts` (for example an env flag); we did not invent it here.
2. **No UAT-data wipe script** (#628 criterion 3). Step 3 gives three manual options. A script that removes test orders, customers, alerts, reviews and questions while keeping products, prices and stock, with a before/after count, is still to be written.
3. **A client's own product copy** is loaded only when a product is created; there is no copy refresh in the loader (HANDOFF §0-dec12-plan). Decide whether copy is loaded before the first import or the loader gets a refresh.
4. **Personal data requests** are done by the Owner on the customer page ([personal-data-requests.md](personal-data-requests.md)); nothing left to build here.
5. **R2 on a new installation:** the product file import and the backups are first tried on the client's own buckets in step 0 and on the first day ([new-client.md § 4](new-client.md#4-the-first-day-in-the-admin)).
6. **Dashboard names** for Cloudflare Access and the tunnel are from the design docs, not a live session: verify and correct this runbook after the first use.
