# Online payments: going live

**Status (24 Dec 2026):** the shops open with cash on delivery and pay at showroom only. The online gateways are built and **switched off**. A gateway is switched on per installation by entering its credentials in admin; no code change and no deploy.

This page is the checklist for the owner: what to get from each gateway, where to type it, and what to test in the gateway's sandbox before taking real money. How a payment works, the customer fee and the log lines are in [online-payments.md](online-payments.md).

## Rules for every gateway

- **No refund happens by itself.** A member of staff with the refund permission checks and approves each one in admin. "Send approved refunds through …" only decides who sends the money after that: On = the shop, through the gateway; Off (the default) = staff, from the merchant panel.
- **Off by default.** A method shows at checkout only when its card under Admin → Settings → Business & legal → **Integrations** has every required key saved **and** "Show at checkout" set to On. Until then the storefront does not list it and the server refuses to start a payment with it.
- **Who:** the Owner only (`integrations.keys.edit` and `staff.manage`). Each save is in the activity log with the field names only.
- **Keys** are stored encrypted in the database. They are never in git, never in an env file, never shown again after saving (the admin shows a mask) and never written to a log.
- **Mode** is a setting on the same card: **Sandbox** = the gateway's test system, no real money; **Live** = real payments. Sandbox and live keys are different keys: change both the keys and the mode.
- **One client at a time.** TMEBD and Arvex are separate installations with separate merchant accounts. Do the whole checklist on each.
- **Never test with a real customer's wallet, card or order.** Use the gateway's test wallet or test card in sandbox, and your own wallet or card for the one small live payment.

### Once per server (done by us)

| Variable             | Value                  | Used for                                      |
| -------------------- | ---------------------- | --------------------------------------------- |
| `STOREFRONT_URL`     | `https://<domain>`     | Where a gateway sends the shopper back to     |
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

Tokenised checkout without agreement, API v2 (`/v2/tokenized-checkout`, [developer.bka.sh/docs](https://developer.bka.sh/docs)). The shopper pays on bKash's page with wallet number, OTP and PIN.

**Get from bKash** (merchant onboarding, in the client's name; bKash sends a sandbox set first and a live set after its own test):

| Admin field | What it is            |
| ----------- | --------------------- |
| Username    | Merchant API username |
| Password    | Merchant API password |
| App key     | Application key       |
| App secret  | Application secret    |

bKash also sends a **test wallet number, OTP and PIN** for the sandbox, and asks for the site address: give `https://<domain>`. Ask bKash to confirm the **live address** in the go-live email: the code uses `https://tokenized.pay.bka.sh/v2/tokenized-checkout` (bKash's documents print only the sandbox address).

**Enter them:** Admin → Settings → Business & legal → Integrations → **bKash (tokenised checkout)**. Leave "Send approved refunds through bKash" Off until the refund lines of the checklist are done.

**Sandbox checklist** (Mode = Sandbox):

- [ ] bKash shows at checkout, with the name and fee set under Payments.
- [ ] Pay with the test wallet: back on the shop the order is placed and shows as paid in admin, for exactly the checkout total; the bKash transaction id (`trx_id`) is in the payment's data.
- [ ] Press Back or reload the return page after paying: still one order, one payment.
- [ ] Cancel on bKash's page: back at checkout with "Payment failed", cart kept; cash on delivery still works.
- [ ] Wrong PIN or OTP until bKash gives up: same as cancel.
- [ ] Pay, then close the browser before coming back: **no money is taken** (bKash takes it only when the shop confirms). The test wallet's balance is unchanged.
- [ ] Open `/checkout/payment/return?paymentID=x&status=success` by hand without paying: no order.
- [ ] Wait more than an hour between two payments: the second still works (the login to bKash is renewed).
- [ ] Backend log has no `[payments] bkash` error line, and none of the four keys appears anywhere in the log.
- [ ] **Refund by hand (default):** refund part of a test order in admin. The log says `REFUND NEEDED BY HAND`; send it from the merchant panel.
- [ ] **Refund through bKash:** set "Send approved refunds through bKash" to On. Refund part of a test order, then the rest: both reach the test wallet, and each refund in admin holds bKash's refund id (`metadata.gateway.refund_trx_id`, in the order's JSON). A third refund is refused in admin.
- [ ] **Unverified, confirm before switching refunds on:** ask bKash (or try in sandbox) what Refund Status answers for a payment that has no refund yet. The shop expects an empty list; if bKash answers with an error instead, no refund can be sent through bKash (the shop asks before every refund and sends nothing without an answer), and we must change the code. Also refund the same amount twice within 10 minutes: bKash should refuse the second (its duplicate window), and admin must say so.
- [ ] **Unverified, ask bKash and write the answers here:** (a) every word `refundTransactionStatus` can have in Refund Status. bKash's documents name only `Completed`. The shop treats `Failed`, `Declined`, `Cancelled` and `Canceled` as "no money moved" and every other word as "not finished": it then sends nothing and says so. (b) The code (`externalCode`) of a refund refused as a duplicate within 10 minutes; the documents name the rule, not the code. The shop does not depend on it: it never sends an unclear refund again.
- [ ] Refund with the connection to bKash cut after sending (we help with this), then refund the same amount again at once: admin says "it is not known whether the refund … was sent" both times, never "not sent". Once bKash lists the refund, refunding again records it and the wallet got the money once.
- [ ] Cancel a paid test order: refused until it is refunded in full, then it works. No refund shows in bKash's panel that nobody approved in admin.
- [ ] bKash's own acceptance test (it asks for a payment and a refund in sandbox before giving live keys) is passed.

**Refunds through bKash**, once On: a refund **that staff approve in admin** (Refund on the payment, amount, save) is sent by bKash's Refund API at once (full or partial, up to 10 per payment, within 60 days, never above what bKash calls the maximum refundable amount; the money comes out of the merchant wallet's collection balance). Refunds of one payment are sent one at a time. Nothing is ever refunded without that approval: when a paid cart could not become an order, staff find it in the Activity log (`payment.refund_needed`) and send the money from the merchant panel. An order that still holds money cannot be cancelled: refund first, then cancel. With the switch Off a refund in admin is recorded only, and staff send the money from the merchant panel.

What admin says when it does not go through, and what to do:

| Admin says                                                                                      | Log line                         | What it means                                                                                                                                                                              | What to do                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "The refund was not sent and is not recorded: bKash refused the refund (code …)"                | `REFUND NOT SENT`                | bKash answered no. Nothing was sent                                                                                                                                                        | Fix the cause (the code is in bKash's refund error table) and refund again                                                                                                                                                                                         |
| "The refund was not sent…: bKash already sent a refund of X BDT that the shop has no record of" | `REFUND NOT SENT`                | Somebody sent a refund from the merchant panel without recording it here                                                                                                                   | Refund exactly X in admin first: that records the panel's refund and sends nothing. Then do the new one. If admin answers that an earlier refund is unknown, answer that one first                                                                                 |
| "…it is not known whether the refund of X BDT was sent…"                                        | `REFUND OUTCOME UNKNOWN`         | The reason is in brackets: bKash did not answer, or our server stopped in the middle of the refund. **The money may have gone.** Nothing more is sent for this payment until that is clear | **Look in the merchant panel first.** If the refund is there, refund exactly X again in admin: the shop asks bKash, records that refund and sends nothing. If it is not there, or admin still says unknown, answer it on the order queue page, see below the table |
| "An earlier refund of X BDT on this payment has an unknown outcome…"                            | (audit `payment.refund_blocked`) | No other refund of this payment is sent until the unknown one is settled                                                                                                                   | Settle X first, as above                                                                                                                                                                                                                                           |
| "The gateway already sent an earlier refund of X BDT … but the shop could not record it"        | (audit `payment.refund_blocked`) | The money went, and our database failed right after. Admin shows no refund                                                                                                                 | Refund exactly X in admin: that only records it, nothing is sent                                                                                                                                                                                                   |
| "An earlier refund of this payment has not finished…"                                           | (code `refund_running`)          | A refund is still being sent, or the server stopped less than 10 minutes ago                                                                                                               | Reload the order in 10 minutes and check                                                                                                                                                                                                                           |
| "Confirm or cancel the open return or change first."                                            | (code `order_change_open`)       | An order edit, return, claim or exchange is open on the order. Nothing was sent                                                                                                            | Confirm or cancel it, then refund                                                                                                                                                                                                                                  |

The first five are in the audit log (`payment.refund_failed`, `payment.refund_unknown`, `payment.refund_blocked`; `payment.refund_recorded` = a refund sent earlier was recorded). If an unknown refund cannot be settled that way, look in the merchant panel and answer it at the top of **Orders → Order queue**: "It was sent" (with the panel's reference) records it, "I checked, it was not sent" (with a note) lets staff refund again. Neither sends anything, and staff need only the refund permission.

**Needs the real keys:** every line above. Nothing here has run against bKash's own sandbox.

## SSLCOMMERZ

Hosted checkout, API v4.00 ([developer.sslcommerz.com/docs](https://developer.sslcommerz.com/docs)): cards, mobile banking and net banking on SSLCOMMERZ's page.

**Get from SSLCOMMERZ:**

| Admin field    | What it is                                     | Where it comes from                                                                                                                   |
| -------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Store ID       | The store's API id                             | Sandbox: by email after "Create Sandbox Account" on developer.sslcommerz.com. Live: with the merchant agreement, in the client's name |
| Store password | The store's API password (not the panel login) | Same email                                                                                                                            |

**Set in SSLCOMMERZ's merchant panel** (sandbox panel and live panel):

- My Store → **IPN Settings**: `https://api.<domain>/hooks/payment/sslcommerz_default`, enabled. (The shop also sends this address with every payment.)
- For refunds through SSLCOMMERZ in live: ask SSLCOMMERZ to **enable the refund API** for the store and to **register the server's public IP**. Without both, refunds stay by hand.
- No discount or EMI campaign in the panel: a payment for another amount than the order's is refused by the shop.

**Enter them:** Admin → Settings → Business & legal → Integrations → **SSLCOMMERZ**. Leave "Send approved refunds through SSLCOMMERZ" Off until the refund lines of the checklist are done.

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
- [ ] **Refund through SSLCOMMERZ:** set "Send approved refunds through SSLCOMMERZ" to On; refund part of a test order, then the rest. Both show in the merchant panel's refund list **with the right amounts**, each with its own id (`R` and 24 characters); each refund keeps SSLCOMMERZ's reference. A third refund is refused in admin.
- [ ] **An answer that never arrives:** with the connection to SSLCOMMERZ cut after sending (we help with this), refund part of a test order: admin says "it is not known whether the refund … was sent". Refund the same amount again: admin says the same, and the merchant panel shows **one** refund. Then record it as described below.

**Refunds through SSLCOMMERZ**, once On: a refund **that staff approve in admin** (Refund on the payment, amount, save) is sent to SSLCOMMERZ as a request. Nothing is ever refunded without that approval. SSLCOMMERZ pays it out later (cards take working days), so "refunded" in admin means **requested and accepted**, not yet in the customer's account. Check the merchant panel's refund list for the final state. Refunds of one payment are sent one at a time, each with its own id. Before a refund is recorded the shop asks SSLCOMMERZ about it again and checks that it belongs to this payment; SSLCOMMERZ's answers do not carry the amount, so **the amount is not checked by the shop: check it in the merchant panel for the first refunds**.

What admin says when it does not go through, and what to do:

| Admin says                                                                                                               | Log line                         | What it means                                                                                                                                                                                            | What to do                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "The refund was not sent and is not recorded: SSLCOMMERZ refused the refund: …"                                          | `REFUND NOT SENT`                | SSLCOMMERZ answered no. Nothing was sent                                                                                                                                                                 | Fix the cause and refund again                                                                                                                                                                                        |
| "…it is not known whether the refund of X BDT was sent…"                                                                 | `REFUND OUTCOME UNKNOWN`         | SSLCOMMERZ did not answer, its answer could not be tied to this payment, or our server stopped in the middle of the refund. **The request may have been taken.** The shop never sends it again by itself | **Look in the merchant panel first.** If it is not there, send it from the panel. Then switch "Send approved refunds through SSLCOMMERZ" Off, refund exactly X in admin (it is only recorded), and switch it On again |
| "An earlier refund of X BDT on this payment has an unknown outcome…"                                                     | (audit `payment.refund_blocked`) | No other refund of this payment is sent until the unknown one is settled                                                                                                                                 | Settle X first, as above                                                                                                                                                                                              |
| "The gateway already sent an earlier refund…", "…has not finished", "Confirm or cancel the open return or change first." |                                  | The same as in the bKash section                                                                                                                                                                         | See the bKash section                                                                                                                                                                                                 |

The first three are in the audit log (`payment.refund_failed`, `payment.refund_unknown`, `payment.refund_blocked`).

**Needs the real keys:** every line above. In particular the IPN signature rule is taken from SSLCOMMERZ's own PHP library (its documents list the fields but not the rule), so the "close the browser" line is the one to watch.

## Nagad

Nagad online payment (merchant checkout), API version `v-0.2.0`, from the "Nagad Online Payment API Integration Guide" v3.3 (October 2021). Nagad gives the guide to merchants with the sandbox account and does not publish it; **ask Nagad for the current guide with the sandbox credentials and send it to us**, so the code is checked against the version Nagad supports today.

**Get from Nagad** (merchant onboarding; separate sets for sandbox and live):

| Admin field              | What it is                                                                                                                                                                                                                                                    | Where it comes from                                                                                                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Merchant ID              | The merchant's id for the API                                                                                                                                                                                                                                 | Nagad's onboarding email / merchant portal                                                                                                                                                                                                                                  |
| Merchant private key     | **Our** RSA key (2048 bit). We make the key pair on the server, give Nagad the **public** half and paste the private half here. It never leaves the server and is never sent by email or chat                                                                 | Made by us: `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out merchant-private.pem`, then `openssl pkey -in merchant-private.pem -pubout -out merchant-public.pem` (send only `merchant-public.pem` to Nagad; delete `merchant-private.pem` after pasting) |
| Nagad public key         | Nagad's RSA public key for the merchant                                                                                                                                                                                                                       | Merchant portal → key management, or the onboarding email                                                                                                                                                                                                                   |
| Server public IP address | The server's public IPv4, sent with every call as `X-KM-IP-V4`. **Guide differs, ask Nagad:** the guide (5.2.2) calls that header the client's IP address. The merchant server address registered in Nagad's portal is a separate setting; enter it there too | The VPS's address (`curl -4 ifconfig.me` on the server)                                                                                                                                                                                                                     |
| Request signature        | Leave empty (= sha256). Set `sha1` only if Nagad's sandbox answers "Failed to verify signature"                                                                                                                                                               | See "Needs the real keys"                                                                                                                                                                                                                                                   |

The keys can be pasted with or without their `-----BEGIN…` / `-----END…` lines. A key that cannot be read is refused when it is saved.

**The order id.** Nagad gets the last 20 of our reference's 26 characters. Log lines and the refund note on the order page show those 20, exactly as Nagad's merchant panel does (`order_id` in the payment's data; `ref` is our own longer one).

**Tell Nagad:** the callback address `https://<domain>/checkout/payment/return` (and `https://<domain>/bn/checkout/payment/return`), and the server's public IP.

**Enter them:** Admin → Settings → Business & legal → Integrations → **Nagad (online payment)**.

**Sandbox checklist** (Mode = Sandbox; Nagad gives a test wallet number, PIN and OTP with the sandbox account):

- [ ] "Nagad" shows at checkout; the footer shows the Nagad mark.
- [ ] Place an order with Nagad: the browser goes to Nagad's page showing exactly the checkout total. (Nagad's sandbox page is plain `http://sandbox.mynagad.com`; that is expected in sandbox only.)
- [ ] Pay with the test wallet: back on the shop the order is placed and paid in admin for exactly that total; the payment's data has Nagad's reference and **no wallet number**.
- [ ] Reload the return page, press Back: still one order, one payment.
- [ ] Cancel on Nagad's page; enter a wrong PIN until it fails; leave the page open until Nagad times out: each time back at checkout with "Payment failed", cart kept, cash on delivery still works.
- [ ] Pay, then close the browser before Nagad returns to the shop: **no order is placed** (Nagad has no server notification in this integration). Find the payment in Nagad's merchant panel and place the order by hand or refund it. This is the case the daily check below exists for.
- [ ] Open `/checkout/payment/return` by hand without paying: no order.
- [ ] Backend log has no `[payments] nagad` error line and no part of a key appears in the log.
- [ ] Change the cart (or choose cash on delivery) while Nagad's page is still open: the log says `PAYMENT PAGE LEFT OPEN` with Nagad's order id. Look that id up in the merchant panel later: if it was paid after all, refund it there.
- [ ] Refund part of a test order in admin: the order page says to send it from the Nagad merchant panel, with the order id to look for; the log says `REFUND NEEDED BY HAND`; send it from Nagad's merchant panel.

**Refunds are always by hand for Nagad:** the guide has no refund API. Staff send the money from the merchant panel and record the refund in admin; the order page says so.

**Never use sandbox mode on a live shop:** Nagad's sandbox is plain HTTP and takes no real money.

**Needs the real keys** (nothing here has run against Nagad): every line above, and these points where the guide is unclear or silent, each with what to change if the sandbox disagrees:

| Point                                          | Built as                                                                                   | If Nagad's sandbox refuses                                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Request signature                              | SHA256withRSA (what published merchant integrations use)                                   | The guide's text says SHA1withRSA: set Request signature = `sha1`                                                                |
| Live API address                               | `https://api.mynagad.com/api/dfs`                                                          | Send us the address from the go-live email (a code change)                                                                       |
| Sandbox API address                            | `http://sandbox.mynagad.com:10080/remote-payment-gateway-1.0/api/dfs`                      | Same                                                                                                                             |
| Sandbox port and path                          | Port 10080 with `/remote-payment-gateway-1.0/api/dfs` (the guide)                          | Ask whether port 30001 with `/api/dfs` is the current one (a code change)                                                        |
| `X-KM-IP-V4` header (guide differs, ask Nagad) | The server's public address from the "Server public IP address" field                      | Ask whether it must be the shopper's address (guide 5.2.2, a code change), and check the server address registered in the portal |
| `X-KM-Client-Type` header                      | Always `PC_WEB`                                                                            | Ask whether phones must be sent as `MOBILE_WEB` (a code change)                                                                  |
| Initialize address                             | `check-out/initialize`                                                                     | Ask whether it is `checkout/initialize` (a code change)                                                                          |
| Field names                                    | We send `datetime` inside the sealed data, and read `challenge` or `random`                | Ask whether it is `dateTime` (a code change)                                                                                     |
| Clock                                          | Bangladesh time from the server's clock, which must be kept right (NTP)                    | Error `16_0006_076`: check `timedatectl` on the server first                                                                     |
| Who makes the key pair                         | The client's server makes it; Nagad gets the public half                                   | Ask whether Nagad's portal makes it instead, and then paste the private key it shows                                             |
| Refund API                                     | None in the guide                                                                          | Ask whether one exists now; until then refunds stay by hand                                                                      |
| Order id                                       | The last 20 characters of our payment reference (letters and digits; Nagad allows 5 to 20) | Tell us Nagad's rule                                                                                                             |

## Notifications from the gateway

Only SSLCOMMERZ sends the server a notification (its IPN). bKash and Nagad do not in these integrations: their payments are confirmed when the shopper comes back.

What the server does with a notification, in this order:

1. **Rate limit** (60 per address and 5 per transaction in 15 minutes).
2. **Signature.** No valid signature for our store, or a `&` inside a signed value: dropped, at most one warning a minute in the log (with a count), nothing kept, the gateway is not asked.
3. **Kept once.** A signed notification is stored in the table `webhook_event` (source `payment:sslcommerz`): only the transaction ids, amount, currency, status, time and risk level, never a card, wallet, bank or name, and only fields SSLCOMMERZ signed. The same notification again does not make a second row: `deliveries` counts up and `updated_at` is the last time. Rows are deleted 90 days after the last time.
4. **Already an order, or not ours: stop.** If the payment has its order (the shopper came back first, or this is a repeat), or was refunded or cancelled, nothing more happens: the gateway is not asked again and the order is not touched. If the payment was taken but the server stopped before the order was made, the order is placed now (log line `was taken but has no order: placing it now`). If a payment is settled without an order in any other way, the log says so: look it up in the merchant panel. If the shop has no payment with that reference any more, the log says `for a payment the shop no longer has`: look it up in the merchant panel, it may be money without an order.
5. **Otherwise ask the gateway.** The notification's own status and amount are never used. The server asks the gateway about that transaction and accepts it only for the exact amount, as on the shopper's return. If the gateway cannot be reached, nothing changes; the same notification arriving again, or the shopper coming back, is tried again.

**To see what a gateway sent** for a payment (by us, read-only, on the server): `select created_at, updated_at, deliveries, outcome, payload from webhook_event where source = 'payment:sslcommerz' and reference = '<reference>';` The reference is the payment's `ref` in admin (the gateway's transaction id on its side). `outcome`: `updated` = it led to a confirmed payment; `unchanged` = already paid, or the gateway said not paid; `ignored` = a failed, cancelled or expired attempt; `unmatched` = the shop has no such payment; `failed` = the gateway could not confirm it then; empty = the order could not be tried yet.

**Checklist** (part of the SSLCOMMERZ sandbox test): after the "close the browser" payment there is one row for that reference; if SSLCOMMERZ's panel can send an IPN again, do it: the row's `deliveries` goes up while the order and its one payment stay as they are.

## After switching on

- **Every working day**, Accounts compares yesterday's payments in each merchant panel with the paid orders in admin. A payment without an order: find the customer by the reference, then place the order by hand or refund. Search the backend log for `[payments]` for the reason.
- **Risky payments** (SSLCOMMERZ marks them): call the customer before shipping.
- **Refunds:** see the gateway's section. Unless a section says otherwise, a refund in admin is only recorded and the money is sent from the merchant panel.
