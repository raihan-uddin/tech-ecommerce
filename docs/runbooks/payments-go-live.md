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

_Not written yet: this section comes with the SSLCOMMERZ pull request._

## Nagad

Nagad online payment (merchant checkout), API version `v-0.2.0`, from the "Nagad Online Payment API Integration Guide" v3.3 (October 2021). Nagad gives the guide to merchants with the sandbox account and does not publish it; **ask Nagad for the current guide with the sandbox credentials and send it to us**, so the code is checked against the version Nagad supports today.

**Get from Nagad** (merchant onboarding; separate sets for sandbox and live):

| Admin field | What it is | Where it comes from |
|---|---|---|
| Merchant ID | The merchant's id for the API | Nagad's onboarding email / merchant portal |
| Merchant private key | **Our** RSA key (2048 bit). We make the key pair on the server, give Nagad the **public** half and paste the private half here. It never leaves the server and is never sent by email or chat | Made by us: `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out merchant-private.pem`, then `openssl pkey -in merchant-private.pem -pubout -out merchant-public.pem` (send only `merchant-public.pem` to Nagad; delete `merchant-private.pem` after pasting) |
| Nagad public key | Nagad's RSA public key for the merchant | Merchant portal → key management, or the onboarding email |
| Server public IP address | The server's public IPv4. Nagad registers it; calls from another address are refused | The VPS's address (`curl -4 ifconfig.me` on the server) |
| Request signature | Leave empty (= sha256). Set `sha1` only if Nagad's sandbox answers "Failed to verify signature" | See "Needs the real keys" |

The keys can be pasted with or without their `-----BEGIN…` / `-----END…` lines.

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
- [ ] Refund part of a test order in admin: the log says `REFUND NEEDED BY HAND`; send it from Nagad's merchant panel.

**Refunds are always by hand for Nagad:** the guide has no refund API. A refund in admin records it; send the money from the merchant panel.

**Needs the real keys** (nothing here has run against Nagad): every line above, and these points where the guide is unclear or silent, each with what to change if the sandbox disagrees:

| Point | Built as | If Nagad's sandbox refuses |
|---|---|---|
| Request signature | SHA256withRSA (what published merchant integrations use) | The guide's text says SHA1withRSA: set Request signature = `sha1` |
| Live API address | `https://api.mynagad.com/api/dfs` | Send us the address from the go-live email (a code change) |
| Sandbox API address | `http://sandbox.mynagad.com:10080/remote-payment-gateway-1.0/api/dfs` | Same |
| `X-KM-IP-V4` header | The "Server public IP address" field | Check the address Nagad registered |
| Order id | The last 20 characters of our payment reference (letters and digits; Nagad allows 5 to 20) | Tell us Nagad's rule |

## Notifications from the gateway

_Not written yet: this section comes with the payment notifications pull request._

## After switching on

- **Every working day**, Accounts compares yesterday's payments in each merchant panel with the paid orders in admin. A payment without an order: find the customer by the reference, then place the order by hand or refund. Search the backend log for `[payments]` for the reason.
- **Risky payments** (SSLCOMMERZ marks them): call the customer before shipping.
- **Refunds:** see the gateway's section. Unless a section says otherwise, a refund in admin is only recorded and the money is sent from the merchant panel.
