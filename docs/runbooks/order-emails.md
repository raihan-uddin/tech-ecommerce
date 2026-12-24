# Order emails do not arrive

Source: `infra/email-dns.md`, `apps/backend/src/lib/email/order-emails.ts`, `apps/backend/src/jobs/retry-failed-emails.ts`, `apps/backend/README.md`.

**First: orders are safe.** Sending never blocks checkout. An order without an email is still in the admin. Staff confirm cash-on-delivery orders by phone anyway, so keep doing that while you look.

## How it works
- The **worker** (`medusa-worker`) sends order placed, staff new-order alert, shipped, out for delivery, delivered, failed delivery attempt, ready for pickup and cancelled emails through **Brevo** (free plan: 300 emails a day).
- The Brevo API key, the sender and the **mode** are set in admin → Integrations → Transactional email, by the Owner. They are not in the env file.
- A failed email is retried every 10 minutes, at most 6 times, for one day. After that it stays failed. An email that was sent is never sent twice.
- A parcel status email (out for delivery, failed attempt) is lost if the server stops between saving the status and queueing the email. This is accepted.
- Password-reset emails go straight to Brevo and are **not** retried: the customer asks for a new link.
- The review request (one per delivered order, some days after delivery) is off until staff switch it on. It is queued by the hourly worker job `review-requests` (09:00 to 21:00 Asia/Dhaka, at most 20 a run and 50 in 24 hours, only orders delivered after it was switched on) and counts towards the same daily limit. Its switch and delay are in admin → Settings → Notifications → Review request.
- Price and stock alerts: at most 3 emails per address in 24 hours, the rest wait for the next run after that. Whoever stopped them (the link in the email, or the switch under account → Profile & Security) gets none. If the stop list cannot be read (`Could not read whether these addresses stopped these emails`), no alert is sent and the job tries again; order emails are not affected.

## Checks, in order
1. **Is it one customer or everyone?** One: ask them to look in spam, and check the address on the order. Everyone: go on.
2. **Is the worker running?** (helper `dc`: [README.md](README.md))
   ```sh
   dc ps medusa-worker
   dc logs --since 2h medusa-worker | grep '\[email\]'
   ```
   `[email] … not sent yet, will retry: <reason>` gives Brevo's error code. `[email] retried N failed email(s)` shows the retry job is alive.
3. **Mode.** In admin → Integrations → Transactional email, production must be **live**. In **sandbox**, Brevo accepts every email and delivers none, with no error. Staging stays in sandbox.
4. **Key and sender.** Was the key deleted or replaced at Brevo? Is the sender address still verified? Paste a new key if in doubt ([rotate-secrets.md](rotate-secrets.md)).
5. **Brevo dashboard** (client's account): transactional logs show each email as delivered, bounced or blocked; check the daily limit (300) has not been reached and the account is not suspended.
6. **DNS.** Brevo → Domains must show the shop domain as authenticated. Send a test order to a Gmail inbox and open *Show original*: SPF, DKIM and DMARC must all say PASS (`infra/email-dns.md` §2–§3). A second SPF record on the domain breaks every sender.
7. **Staff alerts only missing?** The addresses come from the `order_alerts` setting in admin.
8. **Links in the email point to the wrong place?** They are built from `STOREFRONT_URL` in the backend's environment, which Compose sets to `https://<DOMAIN>`: check `DOMAIN` in the env file. (`STOREFRONT_INTERNAL_URL` is a different thing: the Docker-network address the backend calls for cache revalidation.)

## The unsubscribe button of mail apps (issue 1738)
Review request and alert emails will carry a one-click unsubscribe address: `https://<DOMAIN>/api/email-opt-out?token=…` (RFC 8058). The mail provider's own server POSTs to it, without a browser. In Cloudflare, on the shop's domain:
- **No challenge on that exact path:** no managed challenge, JavaScript check, Bot Fight Mode block, login (Access) or redirect. If a rule of ours covers the whole site, leave out `/api/email-opt-out` in it. Bot Fight Mode cannot be skipped for one path: if it challenges these requests, it has to be off. A provider that gets a challenge shows the customer that unsubscribing failed, and may mark the next emails as spam.
- **No query strings in a log export** (Logpush or another copy of the request logs): the token in the address can stop these emails for that person. Caddy's own logs already leave the query string out.

Check from any computer: `curl -i -X POST 'https://<DOMAIN>/api/email-opt-out?token=x'` must answer **400** with an empty body. A 403, a 503 page or HTML is Cloudflare.

## After it is fixed
- Emails that failed in the last day and have attempts left go out by themselves within 10 minutes.
- Emails past 6 attempts or older than a day are **not** sent again and there is no resend button. List the orders placed during the outage in the admin and have staff call or message those customers.
- If the cause was the daily limit, the owner decides whether the client needs a bigger plan (a cost for the client's business, HANDOFF §2).

## Unverified
- Links in a real order email on staging (the public and internal storefront addresses were split in #814; not yet seen on a host).
- Where failed emails can be listed in the admin UI. The data is in Medusa's notification records (`/admin/notifications`, needs customer and order view rights).
- Brevo's dashboard labels.
