# User acceptance testing (UAT): plan

Issue #100. Scripts for the shop's own staff to prove the shop works before it opens. The same plan is used for every client; only the variables below change.

**Status:** plan and scripts written, no session held yet. The "Result" columns are empty on purpose: copy the script files for each session (see "Recording results").

## Variables

Replace these in your head or with find-and-replace before a session. Never write real customer data into a script.

| Variable | Arvex | TMEBD |
|---|---|---|
| `{CLIENT}` | Arvex | TMEBD |
| `{SHOP}` (storefront address) | `https://arvexit.com` | the client's domain |
| `{ADMIN}` (admin address) | `https://admin.arvexit.com` | `https://admin.<domain>` |
| `{CMS}` (content admin) | `https://admin.arvexit.com/cms` | `https://admin.<domain>/cms` |

While the shop is locked (before launch), every address asks for a Cloudflare Access code first. See script 03.

## Who tests

| Role | Who | What they do |
|---|---|---|
| **Test lead** | One person from the shop (the owner or manager) | Hands out scripts, collects results, decides sign-off with us |
| **Shopper testers** | Two or more shop staff who do not run the admin | Scripts S1 to S9 on their own phones and laptops |
| **Admin testers** | The people who will run the shop day to day (orders, stock, products) | Scripts A1 to A12 with their own admin login |
| **Our side** | The lead developer and a QA engineer | Fix bugs, redeploy, answer questions, run the automatic tests |

Use two real phones if you can: one Android and one iPhone. Use the phone's own browser (Chrome on Android, Safari on iPhone).

## When

1. **Before the session:** the shop is deployed and locked (script 03 part A passes), the catalogue is loaded, every tester has an Access email entry and their own admin login with the right role.
2. **Session 1 (shoppers and admin, about half a day).** Everyone runs their scripts. Bugs go into the bug log the same day.
3. **Fix window (1 to 2 days).** We fix and redeploy daily. Testers re-run only the failed scripts.
4. **Session 2 (re-test, about 2 hours).** Re-run failed scripts and a quick full pass of S1, S5 and A1.
5. **Sign-off meeting (30 minutes).** Go through the bug log together.
6. **Before the shop opens:** all UAT test orders and test customers are removed (see the cut-over runbook, `docs/runbooks/go-live-arvex.md`).

Dates are set by the owner. If the dates slip, the sign-off rule below does not.

## How to run a script

1. Open the script. Read the whole thing once.
2. Do each step in order. Do not skip steps. Do not "fix" a thing you think is wrong; write it down.
3. For each step compare what you see with **Expected**. Mark **Pass** or **Fail** in the Result column. Add the bug number if it failed.
4. If a step fails and blocks the rest, mark the rest **Blocked** and move to the next script.
5. Sign and date the bottom of the script.

Use only **test data**: your own test phone number and a test email you control, an address like "Test Street, Dhaka". Sandbox payments only. Real customer details never go into a test.

## How to log a bug

Use the bug log sheet in [bug-log-template.md](bug-log-template.md) (copy it to a shared spreadsheet) or open a GitHub issue if you have access. One bug per row. Always write:

1. **Script and step number** (for example "S4 step 7").
2. **What you did**, in short steps.
3. **What you expected** and **what happened**.
4. **Device and browser** (for example "Samsung A54, Chrome") and **language** (English or বাংলা).
5. **A screenshot** or screen recording. Cover other people's details.
6. **Severity** from the table below. If unsure, pick the higher one; the test lead can lower it.

### Severity

| Severity | Meaning | Examples | Rule |
|---|---|---|---|
| **Critical** | The shop cannot sell, or money or data is at risk | Checkout fails; wrong price charged; order not saved; a customer sees another person's data; admin open to the public | Fix before sign-off |
| **High** | A main task fails or gives a wrong result, with no easy workaround | Search finds nothing for a product that exists; stock count applies wrong numbers; order email never arrives; Bangla page shows a broken layout | Fix before sign-off |
| **Medium** | A task works but with an obvious problem or a workaround | A filter is slow; a label is cut off on a small phone; wrong wording in one place | Fix before launch if time allows, else listed for after launch with the owner's OK |
| **Low** | Cosmetic or rare | A small spacing difference; a typo in a rarely used page | After launch |

## Sign-off rule

The shop may open when **all** of these are true:

1. **No open Critical or High bug.** Every one is fixed and re-tested by the person who found it, or moved down in severity by the test lead with a written reason.
2. Every script was run to the end at least once by a shop tester, and every step is Pass, or Fail with a Medium/Low bug logged.
3. The cut-over safety scripts (script 03) all pass.
4. The test lead and the owner sign the sign-off sheet at the bottom of this page.

Medium and Low bugs that remain are written into a "after launch" list the owner approves.

## Recording results

Copy the script files into `docs/uat/runs/<date>-<tester>/` on a private copy (or into a shared document) and fill the Result column. Do not commit filled-in runs that contain real names or phone numbers: the repository is public. Keep the filled sheets in the shop's private shared folder.

## The scripts

| File | Contents |
|---|---|
| [01-storefront.md](01-storefront.md) | S1 browse and search, S2 product page, S3 cart and coupon, S4 checkout (COD and showroom pickup), S5 order confirmation and tracking, S6 account, S7 Bangla, S8 phone, S9 desktop |
| [02-admin.md](02-admin.md) | A1 orders, A2 stock count, A3 product edit, A4 categories and filter pages, A5 flash deals, A6 coupons, A7 reviews, A8 customers, A9 personal data, A10 redirects, A11 roles and activity log, A12 price alerts and demand |
| [03-prelaunch-lock.md](03-prelaunch-lock.md) | The Cloudflare Access lock before launch and after unlock |
| [bug-log-template.md](bug-log-template.md) | The bug log |

## Known limits on the day

These are known and are not UAT bugs. Do not log them, but do note if they matter to you:

- Online payment (bKash, card) is switched off unless the client has set up a gateway; check the checkout and skip the online-payment steps if no gateway is on.
- Couriers are booked by hand at launch: staff book on the courier's site and paste the tracking number.
- Wishlist, Compare and some Figma extras are not built yet (see `docs/HANDOFF.md`).
- Returns follow the 18 Dec policy (faulty on arrival: replaced within 24 h of delivery with an unboxing video; refund only when it cannot be replaced); there is no refund button flow at launch.

## Sign-off sheet

| | Name | Date | Signature |
|---|---|---|---|
| Test lead ({CLIENT}) | | | |
| Owner ({CLIENT}) | | | |
| Lead developer | | | |

Open Critical bugs: ____   Open High bugs: ____   (both must be 0)
