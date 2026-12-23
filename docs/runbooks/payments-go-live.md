# Online payments: going live

**Status (24 Dec 2026):** the shops open with cash on delivery and pay at showroom only. The online gateways are built and **switched off**. A gateway is switched on per installation by entering its credentials in admin; no code change and no deploy.

This page is the checklist for the owner: what to get from each gateway, where to type it, and what to test in the gateway's sandbox before taking real money. How a payment works, the customer fee and the log lines are in [online-payments.md](online-payments.md).

## Rules for every gateway

- **Off by default.** A method shows at checkout only when its card under Admin → Settings → Business & legal → **Integrations** has every required key saved **and** "Show at checkout" set to On. Until then the storefront does not list it and the server refuses to start a payment with it.
- **Who:** a role with `integrations.keys.edit` (Owner, Developer). Each save is in the activity log with the field names only.
- **Keys** are stored encrypted in the database. They are never in git, never in an env file, never shown again after saving (the admin shows a mask) and never written to a log.
- **Mode** is a setting on the same card: **Sandbox** = the gateway's test system, no real money; **Live** = real payments. Sandbox and live keys are different keys: change both the keys and the mode.
- **One client at a time.** TMEBD and Arvex are separate installations with separate merchant accounts. Do the whole checklist on each.
- **Never test with a real customer's wallet, card or order.** Use the gateway's test wallet or test card in sandbox, and your own wallet or card for the one small live payment.

### Once per server (done by us)

| Variable | Value | Used for |
|---|---|---|
| `STOREFRONT_URL` | `https://<domain>` | Where a gateway sends the shopper back to |
| `BACKEND_PUBLIC_URL` | `https://api.<domain>` | Where a gateway posts its server notification |

Both are in `infra/compose.prod.yaml`. Check them before the sandbox test: a wrong value sends the shopper back to the wrong site.

### Order of work

1. Get the **sandbox** credentials from the gateway (lists below).
2. Enter them, Mode = Sandbox, Show at checkout = On, save.
3. Run the gateway's **sandbox checklist** below on staging, on a phone and on a computer, in English and in বাংলা. Every line must pass.
4. Get the **live** credentials. Enter them, Mode = Live, save.
5. Place **one small real order** with your own wallet or card, see it paid in admin and in the merchant panel, then refund it.
6. Tell Accounts the gateway is on: the daily check in "After switching on" starts that day.

To stop taking a method at once: set "Show at checkout" to Off and save. A shopper who is already paying still gets their order.

## bKash

_Not written yet: this section comes with the bKash pull request._

## SSLCOMMERZ

Hosted checkout, API v4.00 ([developer.sslcommerz.com/docs](https://developer.sslcommerz.com/docs)): cards, mobile banking and net banking on SSLCOMMERZ's page.

**Get from SSLCOMMERZ:**

| Admin field | What it is | Where it comes from |
|---|---|---|
| Store ID | The store's API id | Sandbox: by email after "Create Sandbox Account" on developer.sslcommerz.com. Live: with the merchant agreement, in the client's name |
| Store password | The store's API password (not the panel login) | Same email |

**Set in SSLCOMMERZ's merchant panel** (sandbox panel and live panel):

- My Store → **IPN Settings**: `https://api.<domain>/hooks/payment/sslcommerz_default`, enabled. (The shop also sends this address with every payment.)
- For refunds through SSLCOMMERZ in live: ask SSLCOMMERZ to **enable the refund API** for the store and to **register the server's public IP**. Without both, refunds stay by hand.
- No discount or EMI campaign in the panel: a payment for another amount than the order's is refused by the shop.

**Enter them:** Admin → Settings → Business & legal → Integrations → **SSLCOMMERZ**. Leave "Send refunds through SSLCOMMERZ" Off until the refund lines of the checklist are done.

**Sandbox checklist** (Mode = Sandbox; test cards are on SSLCOMMERZ's developer page):

- [ ] "Card, mobile banking or net banking" shows at checkout; the footer shows the card marks.
- [ ] Pay with a test card: back on the shop the order is placed and paid in admin for exactly the checkout total; the payment's data has `bank_tran_id` and `val_id` and **no card number**.
- [ ] Reload the return page, press Back: still one order, one payment.
- [ ] Pay, then **close the browser on SSLCOMMERZ's success page before it returns**: within a minute the order appears anyway (the IPN placed it). If it does not, look in the backend log for `payment notification without a valid signature was dropped`: stop and tell us, the signature rule needs checking with SSLCOMMERZ.
- [ ] Fail a payment (test card for failure), cancel one, and leave one page open until it expires: each time back at checkout with "Payment failed", cart kept, cash on delivery still works.
- [ ] Under Admin → Payments, SSLCOMMERZ has a minimum of ৳10 and a maximum of at most ৳500,000 (SSLCOMMERZ's own limits per payment).
- [ ] Open `/checkout/payment/return` by hand without paying: no order.
- [ ] Backend log has no `[payments] sslcommerz` error line and the store password appears nowhere in the log.
- [ ] **Refund by hand (default):** refund part of a test order in admin: the log says `REFUND NEEDED BY HAND`.
- [ ] **Refund through SSLCOMMERZ:** set "Send refunds through SSLCOMMERZ" to On; refund part of a test order, then the rest. Both show in the merchant panel's refund list with ids ending `R1` and `R2`; the payment's data lists SSLCOMMERZ's refund references. A third refund is refused in admin.

**Refunds through SSLCOMMERZ**, once On: a refund in admin asks SSLCOMMERZ to send it; SSLCOMMERZ pays it out later (cards take working days), so "refunded" in admin means **requested and accepted**, not yet in the customer's account. Check the merchant panel's refund list for the final state. If SSLCOMMERZ refuses or does not answer, the refund is **not recorded** and admin shows why (`REFUND NOT SENT` in the log); trying again sends the same refund id, so it cannot pay twice.

**Needs the real keys:** every line above. In particular the IPN signature rule is taken from SSLCOMMERZ's own PHP library (its documents list the fields but not the rule), so the "close the browser" line is the one to watch.

## Nagad

_Not written yet: this section comes with the Nagad pull request._

## Notifications from the gateway

Only SSLCOMMERZ sends the server a notification (its IPN). bKash and Nagad do not in these integrations: their payments are confirmed when the shopper comes back.

What the server does with a notification, in this order:

1. **Rate limit** (60 per address and 5 per transaction in 15 minutes).
2. **Signature.** No valid signature for our store: dropped, one warning in the log, nothing kept, the gateway is not asked.
3. **Kept once.** A signed notification is stored in the table `payment_event` as sent, without the card or wallet number and the signature. The same notification again does not make a second row: `deliveries` counts up and `updated_at` is the last time. Rows are deleted after 90 days.
4. **Already paid, or not ours: stop.** If the payment is already confirmed (the shopper came back first, or this is a repeat), nothing more happens: the gateway is not asked again and the order is not touched. If the shop has no payment with that reference any more, the log says `for a payment the shop no longer has`: look it up in the merchant panel, it may be money without an order.
5. **Otherwise ask the gateway.** The notification's own status and amount are never used. The server asks the gateway about that transaction and accepts it only for the exact amount, as on the shopper's return. If the gateway cannot be reached, nothing changes; the same notification arriving again, or the shopper coming back, is tried again.

**To see what a gateway sent** for a payment (by us, read-only, on the server): `select created_at, updated_at, deliveries, payload from payment_event where reference = '<reference>';` The reference is the payment's `ref` in admin (the gateway's transaction id on its side).

**Checklist** (part of the SSLCOMMERZ sandbox test): after the "close the browser" payment there is one row for that reference; if SSLCOMMERZ's panel can send an IPN again, do it: the row's `deliveries` goes up while the order and its one payment stay as they are.

## After switching on

- **Every working day**, Accounts compares yesterday's payments in each merchant panel with the paid orders in admin. A payment without an order: find the customer by the reference, then place the order by hand or refund. Search the backend log for `[payments]` for the reason.
- **Risky payments** (SSLCOMMERZ marks them): call the customer before shipping.
- **Refunds:** see the gateway's section. Unless a section says otherwise, a refund in admin is only recorded and the money is sent from the merchant panel.
