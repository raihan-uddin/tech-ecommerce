# Privacy data map: what personal data we keep, where, for how long

Issue #36. Written from the code on `main` (14 Dec 2026). It says what each part of an installation stores about people, where it lives, how long it is kept, and how it is exported or erased. Each client is its own installation with its own database; **nothing is shared between TMEBD and Arvex**, and no customer data is imported from any ERP (the import carries products only). Where this page says "not verified" or "no limit", that is a gap, not a promise.

Everything below sits in the installation's own Postgres database (`medusa`; Payload's database holds only CMS content and CMS logins), unless a row says otherwise. The privacy page for each client is `clients/<id>/content/privacy.{en,bn}.md`; the customer-facing promise is deletion and a copy on request.

## 1. Customers (shoppers)

| Data                                                    | Where                                                                                                                      | Why                                      | Kept for                                      | Export / erase                                                                                    |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Name, phone, email (optional), company; `has_account`   | Medusa `customer` (one record per account, plus one guest record per checkout email)                                       | Account, delivery contact, order mail    | No time limit; kept while the account exists  | Export and erase: section 9. Erase empties the fields and sets `erased_at`; the row stays because orders point to it |
| Sign-in: phone or email login and password hash         | Medusa auth identity tables (our `auth-phonepass` provider, `apps/backend/src/modules/auth-phonepass`)                     | Customers sign in by phone and password  | While the account exists                      | Deleted by the erase                                                                              |
| Saved addresses (name, phone, street, city, district, postcode) | Medusa `customer_address`                                                                                          | Faster checkout                          | Until the customer deletes one or is erased   | Export lists; erase deletes                                                                       |
| Session                                                 | Cookie `tn_auth` (httpOnly Medusa JWT, 24 h, `lib/actions/auth.ts`), non-secret flag `tn_signed_in`                        | Keeps the shopper signed in              | 24 hours                                      | Expires by itself                                                                                 |

## 2. Orders and carts

| Data                                                                                                  | Where                                                                                                  | Kept for                                                  | Export / erase                                                                                                         |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Order: email, delivery and billing address (name, phone, company, street, postcode, city, district), items, prices, payments, notes | Medusa `order*` tables                                                                 | No limit: accounts, tax, refunds and warranty need them   | Export includes them. Erase removes the email and the personal address fields; order number, date, items, amounts, city, district and country stay |
| Shipments: the delivery address copied onto each shipment, tracking number, courier                   | Medusa fulfilment tables                                                                               | No limit                                                  | Address emptied by the erase; tracking stays                                                                           |
| Payment references (bKash, SSLCOMMERZ; may include the payer's number or email)                       | Medusa payment rows, and at the gateway                                                                | No limit; needed to reconcile and refund                  | **Not erased** (the gateway keeps its own copy under its own rules)                                                    |
| Carts: email and addresses entered at checkout                                                        | Medusa `cart*` tables                                                                                  | No limit stated; carts are not pruned (not verified)      | Erase removes email and addresses, keeps lines                                                                         |
| Cart and order pointers                                                                               | Cookies `tn_cart` (httpOnly cart id), `tn_order` (httpOnly last order id for the confirmation), `tn_pay` | Lifetimes not verified here (see section 10)              | Browser cookies, no server copy beyond the cart and order rows                                                         |

## 3. Demand: alerts and requests

All three hold contact details, are returned only by admin routes with `demand.view`, and never by a store route (`apps/backend/src/modules/demand/models/demand.ts`).

| Data                                                                         | Where             | Kept for                                           | Export / erase                                                                                           |
| ---------------------------------------------------------------------------- | ----------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Stock alert ("notify me"): email, phone (optional), customer id, locale, status | `stock_alert`     | No limit; rows stay after sending (`notified`)     | Erase sets email and phone to `erased@erased.invalid` and cancels waiting alerts, so the Demand board still counts |
| Price alert: email, target amount, customer id                               | `price_alert`     | Same                                               | Same                                                                                                     |
| Product request ("request this product"): name, phone, email, note, staff call notes | `product_request` | No limit                                           | Erase removes name, phone, email, note and staff notes; keeps product, quantity, date, status            |

Guest sign-ups are matched to a person by email and phone when exporting or erasing, because anyone can type an email (security review L5).

## 4. Reviews and questions

`reviews` module (`apps/backend/src/modules/reviews/models/review.ts`): `customer_id`, `author_name` (first name and last initial, public), title, text, staff reply; questions with answers. Shown only after moderation. Kept without limit. Erase removes the public name; the text and rating stay as product content. Export includes them.

## 5. Wishlist and compare

The wishlist (per-item price alerts included) is in open PRs #1191 and #1208 and is **not on `main` yet**. When it merges, add its table, its retention and its erase step here and in `apps/backend/src/lib/personal-data.ts`. Comparison is not stored per person.

## 6. Email and other messages we send

| Data                                                                       | Where                                                              | Kept for                  | Notes                                                              |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------- | ------------------------------------------------------------------ |
| Sent-email records (recipient address, template, order or alert id, status) | Medusa notification records                                        | No limit                  | Erase replaces the recipient address                               |
| Message content and recipient sent to the provider                         | Brevo (our `notification-brevo` module)                            | Brevo's own rules         | Not erased by us: delete the contact in Brevo by hand              |
| Contact form messages                                                      | Not stored in the shop; they go to the shop's inbox                | Inbox rules               | Delete from the inbox by hand                                      |
| Public forms (contact, alerts, requests, order lookup, register, reset, reviews, questions) | Cloudflare Turnstile, when its keys are set (#1179)                | Cloudflare's rules        | Off until the keys are set                                         |

## 7. Staff (admin users)

| Data                                                                                                                                          | Where                                                                  | Kept for                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Staff name, email, role, invite and role links                                                                                                | Medusa `user` and our `staff-rbac` and `staff-invite` tables           | While the person is staff; offboarding removes access, rows stay for the audit trail                        |
| Activity log: staff email, role, action, entity id, before and after (field names only for customer and order changes), **IP address and browser** of the staff member (`modules/audit-log/models/audit-entry.ts`, `lib/audit/actor.ts`) | `audit_entry` (append-only; a trigger refuses changes)                 | Kept for ever by design; a copy is backed up as encrypted JSON lines to a locked bucket prefix              |
| Admin and CMS access                                                                                                                          | Cloudflare Access (staff emails, one-time PIN or login)                | Cloudflare's rules                                                                                          |

The log holds no customer name, phone, email or address: customer and order changes are recorded as field names, never values (`docs/runbooks/personal-data-requests.md` section 4).

## 8. Browsers, analytics, logs and backups

| What                       | Where                                                                                                                                                              | Rule                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GA4 analytics**          | Google, loaded by the storefront only after the visitor accepts. The choice is `tn_consent` in the browser's localStorage (`lib/consent.ts`), so cached pages are identical for everyone (ADR 0006) | Without a choice nothing but the banner runs. GA4 is on only when the client's analytics settings hold a measurement id and the host is the production domain. Google keeps the data under its own retention setting (set in GA4, not by us)       |
| Recently viewed            | Cookie `tn_recent`: up to 5 product ids, 30 days, only after consent (`lib/recently-viewed.ts`); "clear history" expires it                                         | Browser only                                                                                                                                                                                                                                      |
| Preferences                | localStorage: delivery zone (`tn_delivery_zone`), appearance (`tn_appearance`), recent searches (`tn_recent_searches`)                                              | Browser only; the delivery zone is never sent to the server                                                                                                                                                                                       |
| **404 log** | Table `not_found_hit` (apps/backend `modules/not-found-log`): one row per missing path and UTC day with a count, the last time, and the referring site's **host** only. Written when the 404 page loads (`POST /api/not-found`, internal `POST /store/not-found`) | The path without its query string, never an IP, cookie or visitor id; at most 3000 different paths a day; rows older than **90 days** are deleted nightly (`jobs/prune-not-found-log.ts`). Staff can hide a path (`redirect.not_found.dismiss`, audited) |
| **Error tracking**         | A Sentry-compatible service when `SENTRY_DSN` is set (`lib/error-tracking.ts`, both apps)                                                                           | Events are built from an allow-list: error type, scrubbed message (emails and phone-like numbers removed), stack, release. No bodies, headers, cookies, query strings, users or IPs are read                                                       |
| **Server logs**            | Docker `json-file`, 10 MB x 5 files per container (`infra/compose.prod.yaml`); the log watcher (`infra/scripts/log-alerts.sh`) emails the owner on audit alerts     | Rotates by size. Request logs may hold visitor IPs (not verified); Cloudflare also sees every visitor's IP in front of the shop                                                                                                                   |
| **Backups**                | Encrypted (age) nightly Postgres dumps in R2: daily 7 days, weekly 28 days, monthly 180 days, plus a pre-deploy dump per release (`infra/scripts/backup.sh`). Retention is done by R2 lifecycle rules, which the owner still has to set (#27) | **A backup keeps erased data until it expires.** If a backup older than an erase is ever restored, erase that customer again                                                                                                                      |
| **Private bucket**         | R2 private bucket (exports and private files, no public URL)                                                                                                        | Not public; checked by the deploy smoke test                                                                                                                                                                                                      |

## 9. Export and erase: the path

Done by the **Owner** only, on the customer's page in admin (Customers, open the customer, card **Personal data**). The server refuses every other role. Each run is audited as `customer.data_export` and `customer.erase`, without personal data in the entry.

- **Export** (`GET /admin/customers/:id/personal-data`): JSON with the customer, logins, addresses, orders, reviews, questions, stock and price alerts and product requests, found by account and by email and phone.
- **Erase** (`POST /admin/customers/:id/erase`): one database transaction, refused while an order is open, safe to repeat. Code: `apps/backend/src/lib/personal-data.ts`; test: `personal-data.spec.ts`.
- Steps, identity check and the table of what is kept and why: [runbooks/personal-data-requests.md](runbooks/personal-data-requests.md). Staff version: [staff-guide/08-customers-privacy.md](staff-guide/08-customers-privacy.md).

**What an erase does not reach:** the audit log (it holds no customer details), payment-gateway copies, backups until they expire, delivered emails and Brevo's own records, Google Analytics data, and any contact-form mail in the inbox.

## 10. Gaps to decide

1. No retention limit exists for customers, carts, alerts or sent-email records: they stay until an erase request. Decide whether inactive guest carts and old `notified` alerts should be pruned.
2. R2 lifecycle rules for backups are not set yet (#27). Until they are, backups do not expire.
3. Cookie lifetimes for `tn_cart`, `tn_order` and `tn_pay` are not verified here.
4. Whether request logs keep visitor IPs, and for how long, is not verified.
5. The wishlist (#1191, #1208) must be added to this map and to the erase when it merges.
6. Each client's privacy page must match this map (inputs for the content owner: sections 1 to 8).
