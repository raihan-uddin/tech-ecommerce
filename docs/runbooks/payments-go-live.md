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
- [ ] **Refund through SSLCOMMERZ:** set "Send refunds through SSLCOMMERZ" to On; refund part of a test order, then the rest. Both show in the merchant panel's refund list **with the right amounts**, each with its own id (`R` and 24 characters); the payment's data lists SSLCOMMERZ's refund references. A third refund is refused in admin.
- [ ] **Unverified: confirm in the sandbox before switching refunds on.** That sending the same refund id twice does not pay twice. With SSLCOMMERZ's help, send one refund request twice with the same `refund_trans_id` (the documents say the second answer is "processing: the refund has been initiated already" but do not say the id is what decides it). The merchant panel must show **one** refund. If it shows two, leave refunds by hand and tell us.

**Refunds through SSLCOMMERZ**, once On: a refund in admin asks SSLCOMMERZ to send it; SSLCOMMERZ pays it out later (cards take working days), so "refunded" in admin means **requested and accepted**, not yet in the customer's account. Check the merchant panel's refund list for the final state. Refunds of one payment are sent one at a time, each with its own id. Before a refund is recorded the shop asks SSLCOMMERZ about it again and checks that it belongs to this payment; SSLCOMMERZ's answers do not carry the amount, so **the amount is not checked by the shop: check it in the merchant panel for the first refunds**.

What admin says when it does not go through, and what to do:

| Admin says | Log line | What it means | What to do |
|---|---|---|---|
| "The refund was not sent and is not recorded: SSLCOMMERZ refused the refund: …" | `REFUND NOT SENT` | SSLCOMMERZ answered no. Nothing was sent | Fix the cause and refund again |
| "…it is not known whether the refund of X BDT was sent…" | `REFUND OUTCOME UNKNOWN` | SSLCOMMERZ did not answer, or its answer could not be tied to this payment. **The request may have been taken** | **Look in the merchant panel first.** Then refund exactly X again in admin: the shop sends the same refund id, which SSLCOMMERZ is expected to recognise as the same request |
| "An earlier refund of X BDT on this payment has an unknown outcome…" | (audit `payment.refund_blocked`) | No other refund of this payment is sent until the unknown one is settled | Refund exactly X first, as above |

Each of these is in the audit log (`payment.refund_failed`, `payment.refund_unknown`, `payment.refund_blocked`). If an unknown refund cannot be settled, switch "Send refunds through SSLCOMMERZ" Off and finish it by hand from the merchant panel.

**Needs the real keys:** every line above. In particular the IPN signature rule is taken from SSLCOMMERZ's own PHP library (its documents list the fields but not the rule), so the "close the browser" line is the one to watch.

## Nagad

_Not written yet: this section comes with the Nagad pull request._

## Notifications from the gateway

_Not written yet: this section comes with the payment notifications pull request._

## After switching on

- **Every working day**, Accounts compares yesterday's payments in each merchant panel with the paid orders in admin. A payment without an order: find the customer by the reference, then place the order by hand or refund. Search the backend log for `[payments]` for the reason.
- **Risky payments** (SSLCOMMERZ marks them): call the customer before shipping.
- **Refunds:** see the gateway's section. Unless a section says otherwise, a refund in admin is only recorded and the money is sent from the merchant panel.
