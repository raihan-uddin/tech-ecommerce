# Order emails do not arrive

Source: `infra/email-dns.md`, `apps/backend/src/lib/email/order-emails.ts`, `apps/backend/src/jobs/retry-failed-emails.ts`, `apps/backend/README.md`.

**First: orders are safe.** Sending never blocks checkout. An order without an email is still in the admin. Staff confirm cash-on-delivery orders by phone anyway, so keep doing that while you look.

## How it works
- The **worker** (`medusa-worker`) sends order placed, order changed, staff new-order alert, shipped, out for delivery, delivered, failed delivery attempt, ready for pickup and cancelled emails through **Brevo** (free plan: 300 emails a day). Email is optional at checkout: an order without one sends only the staff emails.
- The Brevo API key, the sender and the **mode** are set in admin → Integrations → Transactional email, by the Owner. They are not in the env file.
- **Order changed**: one email per confirmed order edit, with what that edit changed, the new total and what is still to pay at the moment of sending. None when staff left "notify customer" off for the edit, or when no product, quantity, price or total changed. The amount to pay is left out when our records are not certain (the parcel says "Check") and for an order with an exchange: the email then asks the customer to contact the shop about the payment, and so does the email about such a parcel. "Mark as delivered" and "mark as shipped" follow the same switch.
- A failed email is tried again when it is **10 minutes, 30 minutes, 1 hour, 4 hours and 12 hours** old (6 tries in all; the job looks every 10 minutes). After that it stays failed.
- **Cut off while sending** (the worker stopped, or Brevo gave no clear answer): the job sends the email again 4 minutes later at the earliest, with the same idempotency key. Brevo sends one email per key and [remembers a key for 30 minutes](https://developers.brevo.com/docs/heterogenous-versions-batch-emails), so the customer gets it once. After 25 minutes nobody can tell any more: an **order email**, a **staff email** or a **stock or price alert** then takes its next step in the table below, so the customer **can get it twice**; a **review request** is not sent again.
- Only one worker runs the retry job at a time. If that worker dies, the lock ends by itself after 60 seconds.
- One run retries at most 100 emails and stops after 8 minutes: cut off emails first, then order and staff emails, then stock and price alerts, then review requests.
- An order email that is no longer true when its turn comes is skipped and marked as done (Brevo gets nothing). A back-in-stock email waits while the product is sold out again, and ends as failed after a day.
- A parcel status email (out for delivery, failed attempt) is lost if the server stops between saving the status and queueing the email. This is accepted.
- New product requests are told to staff every 30 minutes, in one email per order alert address. **If Brevo was down for more than 12 hours**, such an email is given up like any other and its requests are not told again: staff must then look at the Demand page themselves.
- The review request (one per delivered order, some days after delivery) is off until staff switch it on. It is queued by the hourly worker job `review-requests` (09:00 to 21:00 Asia/Dhaka, at most 20 a run and 50 in 24 hours, only orders delivered after it was switched on) and counts towards the same daily limit. Its switch and delay are in admin → Settings → Notifications → Review request.
- Price and stock alerts: at most 3 emails per address in 24 hours, the rest wait for the next run after that. Whoever stopped them (the link in the email, or the switch under account → Profile & Security) gets none. If the stop list cannot be read (`Could not read whether these addresses stopped these emails`), no alert is sent and the job tries again; order emails are not affected.
- A review request always ends with a "Stop review request emails" link, also with the shop's own text. Whoever stopped them is not asked again.
- SMS and push have no sender yet. Before one is added, an email that is queued again must not reach the SMS and push step a second time.
- Emails with a **link or code that expires** go straight to Brevo, are not stored and are **never** retried by this job: the person asks again, which makes a new link.

| Email | Tried again | Skipped when |
| --- | --- | --- |
| `order-placed` | up to 12 hours; once a parcel is on its way or the pickup is ready it is only the receipt, without "we'll call you" and how to pay | the order is cancelled |
| `staff-new-order`, `order-edited` | up to 12 hours | the order is cancelled |
| `order-shipped`, `order-out-for-delivery`, `order-delivery-failed` | up to 12 hours | the parcel is delivered, cancelled, returning or returned, what staff entered was withdrawn, or a later one of these three is true by now and switched on under Notifications (out for delivery again after a failed attempt counts as later; a parcel on hold does not) |
| `order-ready-for-pickup` | up to 12 hours | collected, cancelled, or no longer marked ready (marked ready again: it is sent then) |
| `order-delivered`, `order-canceled` | up to 12 hours | never |
| `staff-customer-cancel` | up to 12 hours | a request to cancel, once the order is cancelled |
| `staff-return-request` | up to 12 hours | staff confirmed or cancelled the customer's return request |
| `staff-contact-message`, `staff-builder-lead` | up to 12 hours | a colleague took it up or closed it (its status is no longer Open), or it was erased |
| `staff-product-requests` | up to 12 hours | none of these requests is open any more |
| `back-in-stock`, `price-drop` | up to 12 hours; the alert stays "sending" until then | waits while sold out; fails when the price is above the target again, or the alert was cancelled; skipped, and the alert ends as cancelled, when the address stopped these emails or is no longer the account's confirmed one (then a new alert waits for the account's address, and other alerts for that product and address go back to waiting) |
| `review-request` | up to 12 hours, only 09:00 to 21:00 | nothing is left to review, reviews are off, or the address stopped these emails |
| Customer password reset (link, 30 minutes) | never | |
| Staff password reset (link, 15 minutes) | never | |
| Confirm a changed email (link, 30 minutes) | never | |
| Confirm your email (link, 60 minutes) | never | |
| Security notices (email changed, Google sign-in connected) | never | |
| Staff invite (link, until the invite ends) | never | |
| Quotation | never | |

## Checks, in order
0. **How many?** Admin → Settings → System status shows how many emails wait for their next try, and how many of the last 7 days were not sent and will not be tried again. Staff invites and staff password resets that did not go out count as not sent, also while email is not set up. Emails of customers whose data was erased are not counted.
1. **Is it one customer or everyone?** One: ask them to look in spam, and check the address on the order. Everyone: go on.
2. **Is the worker running?** (helper `dc`: [README.md](README.md))
   ```sh
   dc ps medusa-worker
   dc logs --since 2h medusa-worker | grep '\[email\]'
   ```
   `[email] <template> <row id> not sent yet, will retry: <reason>` gives Brevo's error code (for a new email the row id is in the reason). `[email] retried N failed email(s)` shows the retry job is alive.
3. **Mode.** In admin → Integrations → Transactional email, production must be **live**. In **sandbox**, Brevo accepts every email and delivers none, with no error. Staging stays in sandbox.
4. **Key and sender.** Was the key deleted or replaced at Brevo? Is the sender address still verified? Paste a new key if in doubt ([rotate-secrets.md](rotate-secrets.md)).
5. **Brevo dashboard** (client's account): transactional logs show each email as delivered, bounced or blocked; check the daily limit (300) has not been reached and the account is not suspended.
6. **DNS.** Brevo → Domains must show the shop domain as authenticated. Send a test order to a Gmail inbox and open *Show original*: SPF, DKIM and DMARC must all say PASS (`infra/email-dns.md` §2–§3). A second SPF record on the domain breaks every sender.
7. **Staff alerts only missing?** The addresses come from the `order_alerts` setting in admin.
8. **Links in the email point to the wrong place?** They are built from `STOREFRONT_URL` in the backend's environment, which Compose sets to `https://<DOMAIN>`: check `DOMAIN` in the env file. (`STOREFRONT_INTERNAL_URL` is a different thing: the Docker-network address the backend calls for cache revalidation.)

## The unsubscribe button of mail apps (issue 1738)
Review request and alert emails carry a one-click unsubscribe address: `https://<DOMAIN>/api/email-opt-out?token=…` (RFC 8058). The mail provider's own server POSTs to it, without a browser. In Cloudflare, on the shop's domain:
- **No challenge on that exact path:** no managed challenge, JavaScript check, Bot Fight Mode block, login (Access) or redirect. If a rule of ours covers the whole site, leave out `/api/email-opt-out` in it. Bot Fight Mode cannot be skipped for one path: if it challenges these requests, it has to be off. A provider that gets a challenge shows the customer that unsubscribing failed, and may mark the next emails as spam.
- **No query strings in a log export** (Logpush or another copy of the request logs): the token in the address can stop these emails for that person. Caddy's own logs already leave the query string out.

Check from any computer: `curl -i -X POST 'https://<DOMAIN>/api/email-opt-out?token=x'` must answer **400** with an empty body. A 403, a 503 page or HTML is Cloudflare.

## After it is fixed
- Emails that failed in the last day and have tries left go out by themselves, each at its next step: at most 8 hours after the fix (the gap between 4 and 12 hours).
- Emails past their last try (12 hours) or older than a day are **not** sent again and there is no resend button. List the orders placed during the outage in the admin and have staff call or message those customers.
- **Daily limit:** an email that fails more than 12 hours before the limit resets is lost, because its last try comes too early.
- If the cause was the daily limit, the owner decides whether the client needs a bigger plan (a cost for the client's business, HANDOFF §2).

## Unverified
- Links in a real order email on staging (the public and internal storefront addresses were split in #814; not yet seen on a host).
- Where failed emails can be listed one by one in the admin UI (System status shows only how many). The data is in Medusa's notification records (`/admin/notifications`, needs customer and order view rights).
- Brevo's dashboard labels.
- **Owner, before relying on it: Brevo's idempotency key.** So far it has only been tested against our stand-in for Brevo. Brevo's document describes it for batch sends, with an example for one recipient. Check it once with the shop's own key and your own address: send the same request twice within a few minutes, with the same UUID as `idempotencyKey` in the body's `headers`. The second answer must be the error `duplicate_parameter`, and one email must arrive.
