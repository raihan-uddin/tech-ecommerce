# Online payments: SSLCOMMERZ and bKash

**Status:** built and **switched off** (#491). Until a gateway is switched on, checkout offers cash on delivery and pay at showroom only, exactly as before.

## Switch a gateway off or change its keys

- **Off:** set the switch to off and save. Payments already started are still confirmed.
- **A new key** can be saved over the old one at any time (for example when a key leaked). It must belong to the same merchant account.
- **Removing a key, emptying the store ID or username, or swapping sandbox and live** needs the gateway switched off and saved first.
- **Those three are also refused for 24 hours after the last unfinished payment.** The message says from when it is possible. Check the merchant panel first: a payment from a changed cart, or a very late one, is not seen by this rule.

## Switch a gateway on

Who: the Owner only. Every save is in the activity log, with field names only, never the keys.

1. Get the merchant account from the gateway, in the client's name. Start with the **sandbox** keys.
2. Admin → Settings → Business & legal → **Integrations** → the gateway's card.
3. Fill in the keys, set **Mode** to Sandbox, set **Show at checkout** to On, and save.
4. Place a test order on the storefront and pay with the gateway's test account. Check that the order shows as paid in admin.
5. Replace the keys with the **live** keys, set Mode to Live, and save. Place one small real order.

To switch it off: set **Show at checkout** to Off and save. The method disappears from checkout at once. A shopper who is already paying still gets their order.

The footer's "We accept" marks follow the same switch: bKash adds the bKash mark; SSLCOMMERZ adds Visa, Mastercard and Amex and the line "Card payments secured by SSLCOMMERZ". With both off the footer shows cash on delivery and pay at showroom only. There is no separate list to keep up to date.

| Gateway | Keys to enter |
|---|---|
| SSLCOMMERZ | Store ID, Store password |
| bKash (tokenised checkout) | Username, Password, App key, App secret |
| Nagad (online payment) | Merchant ID, Merchant private key, Nagad public key, Server public IP address |

Keys are stored encrypted in the database. They are never in git or in an env file.

### Server settings (once, by us)

| Variable | Value | Used for |
|---|---|---|
| `STOREFRONT_URL` | `https://<domain>` | Where the gateway sends the shopper back to |
| `BACKEND_PUBLIC_URL` | `https://api.<domain>` | Where SSLCOMMERZ posts its notification (IPN): `/hooks/payment/sslcommerz_default` |

Both are set in `infra/compose.prod.yaml`. If bKash asks for the site's address during onboarding, give it `https://<domain>`.

## Customer fee for online payment

Who: a role with `settings.edit` (Owner, or our support when the Owner added it to the support access). Each save is in the activity log.

1. Admin → Settings → Business & legal → **Payments**.
2. On SSLCOMMERZ or bKash, fill in **Fee to the customer (%)**: 0 to 10, up to 2 decimals (for example 1.5). Empty or 0 = no fee. Cash on delivery and pay at showroom never carry a fee.
3. Save. Checkout shows it at once.

How it is charged: fee = items + delivery × percent, rounded **up** to whole taka. A ৳10,000 order with ৳60 delivery at 2 % pays ৳202 fee, ৳10,262 in all. Free delivery and each method's minimum and maximum are decided on the order **before** the fee, so the fee never makes delivery free or hides a method.

The shopper sees a "Payment fee (2%)" line in the checkout summary as soon as they choose that method; the gateway is asked for exactly the total shown. The order confirmation, the account order page, the invoice and the order emails show the same line. In admin the order has an item called **Payment fee** (no product): the "Order handling" box explains it. **Leave it out when you fulfil the order**; Medusa then shows the order as "partially" fulfilled or delivered, which is expected. A refund of the fee, like every refund at launch, is sent by hand from the merchant panel; the box shows the gateway and the order id to look for there.

## How a payment works

1. The shopper picks the gateway at checkout and places the order. The server adds the method's fee (if any) to the cart, opens a payment for the **cart total it calculated itself** and sends the shopper to the gateway's page.
   Before that the stock of the whole cart is checked. Too little: no payment is started, and the shopper is asked to look at the cart. If the cart has an open payment from before, the gateway is asked about it first (only asked: nothing is confirmed or taken). Paid: no second payment is started, and completing the cart places the order, also without the stock (below). Only a gateway that refuses an order without stock (Nagad) gives staff the activity entry `payment.refund_needed`, once.
2. The shopper pays there and is sent back to `/checkout/payment/return` (SSLCOMMERZ posts to `/checkout/payment/callback`, which forwards there).
3. The server asks the gateway, server to server, about **that cart's own payment**. Only when the gateway says it is paid, for the same amount in BDT, is the order created and marked paid.
   A payment the gateway called failed before is asked about once more when the shopper opens this page again: they may have tried again on the gateway's page. Paid: the order is placed. No answer: the payment is open again (point 5), and the page says that we could not find out yet and that they should not pay again.
   If the gateway says the payment failed or was cancelled, no order is placed: the shopper is back at checkout with a "Payment failed" card, the cart kept, and their contact details, address, delivery choice and the refused method filled in again. "Retry Payment" places the order with the method chosen in the payment step (the terms box must be ticked again); "Change Payment Method" goes to that step.
4. If the shopper closes the browser after paying, SSLCOMMERZ's notification does step 3 a few seconds later. bKash only takes the money in step 3, so there is nothing to recover.
5. Until the payment is paid, refused or cancelled, **the cart cannot be changed**: products, coupon, address, delivery and payment method are locked, for guests and customers. Cart and checkout say so and offer "I have not paid yet: continue to payment", "Cancel payment and change the cart" and "I have paid: check my payment". The gateway is asked before the page offers the link to pay, and when "Place Order" is pressed again. Already paid: the order is placed. No clear answer: there is no link, the page says that we could not find out, and the activity log has it as under "No answer" below. Cancelling asks the gateway first:
   - Not paid: the payment is closed, the cart can be changed again, and the activity log keeps gateway, reference, amount and cart (`payment.cancelled_by_shopper`). A bKash payment that was approved but not confirmed is closed without taking money.
   - Already paid: the order is placed, and the page says so with the shop's phone number. Staff decide about a cancellation or refund.
   - No answer: nothing changes. The shopper can try again, or start a new cart; the old one is kept with its payment. The activity log keeps gateway, reference, amount and cart once (`payment.unanswered`): look the reference up in the merchant panel. A bKash payment that bKash no longer knows is treated the same way, unless it is over 24 hours old, belongs to the account and mode in use now, and the shop never confirmed it: then it expired unpaid and can be cancelled. The same goes for a bKash payment whose confirmation may have been sent, also when the server stopped before it heard the answer. When the shop confirmed a bKash payment and got no clear answer, it stays open too, and the shop only asks from then on: it never confirms the same payment twice. It ends at the next check that says "Completed" (then it becomes the order), or, if bKash still says "Initiated", 24 hours after it was started. The shopper can go on with a new cart at once.

A coupon is checked when the payment starts. From then on its discount belongs to that payment for 24 hours (`lib/payments/kept-discount.ts`): if it is paid, the order is placed at that price, also when the coupon has ended meanwhile. Another payment method, a changed cart, a new try or a cancelled payment: the coupon is checked again by today's rules.

A coupon with a limit (for everybody or per customer): when a payment starts, the uses so far and the payments of other carts that are open with the coupon count together. When none is left, the coupon comes off the cart and the customer sees the new total before paying. A started payment that nobody finishes holds its use for 30 minutes; with a limit per signed-in customer, that customer's own payment holds it for 24 hours. If it is paid later, the order still gets the price shown. The log line `coupon CODE refused for a cart: it is not used up …` tells staff that open payments had the last uses. With a coupon that has a limit, 10 online payments per internet address and hour can be started; after that checkout asks to wait, or to order without the coupon.

Nothing in the return address or in the notification is trusted. They only tell the server to go and ask. SSLCOMMERZ's notification must also carry its signature for our store; one without it is dropped (log line `payment notification without a valid signature was dropped`, at most once a minute with a count). A signed one is kept once in `webhook_event` for 90 days, and one for a payment that is already confirmed stops there: `docs/runbooks/payments-go-live.md`.

## When something goes wrong

Search the backend log for `[payments]`.

| Log line | Meaning | What to do |
|---|---|---|
| `could not start a payment` | The gateway did not answer or refused the keys | Check the keys and the mode. The shopper was not charged. |
| `payment check failed` | The gateway did not answer when we asked | Nothing. The shopper can press **Check again**; SSLCOMMERZ's notification also retries. |
| `PAID WITH A DIFFERENT AMOUNT OR CURRENCY` | The gateway reports a payment that does not match the order | No order was placed. Look up the reference in the merchant panel and refund or call the customer. |
| `REFUND NEEDED BY HAND` | The shop holds money that has to go back, and sent nothing. Either staff recorded a refund in admin (with "Send approved refunds through …" off), or nobody has refunded it yet: a paid order could not be created, the products were sold out before an order paid with Nagad was placed, or money arrived while the shopper was cancelling the payment, or with another amount | Look up the reference in the merchant panel and send the money back from there, once. For a payment without an order you can also place the order by hand instead, after calling the customer: the shop no longer makes one by itself. Until you close the entry on the order queue page, the shopper cannot start another payment for that cart, cash on delivery included, unless they had cancelled the payment themselves or chosen another method. The second kind is also in Admin → Settings → Activity log → **Payments and refunds** as `payment.refund_needed`, with the amount, gateway and reference. |
| `PAYMENT PAGE LEFT OPEN` | A shopper cancelled the payment while Nagad's page could still be paid | Look the reference up in Nagad's merchant panel an hour later. If it was paid, refund it there |
| `REFUND NOT SENT` | A refund staff approved was refused by the gateway's API (only with "Send approved refunds through …" on) | Nothing was sent and nothing is recorded. Admin shows the gateway's reason; fix it and refund again. |
| `REFUND OUTCOME UNKNOWN` | The gateway did not answer a refund request: the money may or may not have gone | Nothing is recorded and no other refund of that payment is sent. Look in the merchant panel, then answer it at the top of **Orders → Order queue** (see below). |
| `a paid session was cancelled, reference X: check the merchant panel` | The shop could not read its own database while undoing a payment, so it cannot say whether the payment has an order | Look for the order, and in the merchant panel. Send the money back only if there is no order and the panel shows no refund. |
| `session closed without an order, reference X: check the merchant panel` | A started payment was dropped while the gateway did not answer, so we do not know whether it was paid | Look up the reference in the merchant panel. Refund it if it was paid. |
| `cart renewed while a payment could not be checked, reference X: check the merchant panel` | An hour after a payment was started and never finished, somebody else used the same browser and got a new cart. The gateway did not answer | Look up the reference in the merchant panel. If it was paid and there is no order, refund it or call the customer. |
| `not settled, Redis was lost, checked again on the next try, reference X` | The same moment as in the line above, but Redis was away, so nothing could be placed. The shopper was told to try again | Nothing, if an order with this payment follows. If none does, look up the reference in the merchant panel. |
| `old cart not placed as an order, reference X, failed: <step> (<kind of error>)` | Why an old cart with a started payment did not become an order. `undo of <step>` means that something of the attempt may be left: stock held, or an order without a payment | Follow the line about the same reference above or below, if there is one. With `undo of`: look for an unpaid order of this customer, and at the stock held for the products. |
| `PAID, BUT THE ORDER COULD NOT BE PLACED, reference X` | The gateway says this payment was received, but no order could be placed (the delivery option is gone, for example). The browser it was found in was told that the payment is safe and that we will call. | Call the customer, then place the order by hand or send the money back from the merchant panel. |
| `cart <id>: paid at gateway? completion failed: <message>` (storefront log) | The shopper came back from the gateway and the order could not be placed for a reason other than "not paid yet" (out of stock, changed cart, server error). They were told the payment is safe and that we will contact them | Find the cart's payment in the merchant panel. If it was paid, call the customer: place the order by hand or refund. |
| The same line with `is not enabled in the cart's region` | The gateway was taken out of the region while somebody was paying. Since issue 2174 the admin refuses that; it can only be from before | Settings → Regions: add the gateway to the region again. The customer opens the page they came back to once more (**Check again**), and the order is placed. |
| `too little stock for a cart with an open payment that could not be checked, reference X` or `… and a check failed (…), reference X` | A shopper with a started payment ordered again. The products are sold out, and the gateway did not answer, or the shop could not finish the check | Look up the reference in the merchant panel. If it was paid, call the customer: place the order by hand or refund. |
| Activity log entry `order.paid_without_stock`, and an email to the order-alert addresses | The stock ran out while the shopper was paying. The order was placed, because the money was already taken. The customer reads that we check the stock and contact them. The product's free stock is below zero until the pieces come in, so nobody else can buy them. The entry has the gateway, its reference, the amount, the order number, the products and how many are short. The order is marked "Products missing" in the order queue, is left out when several orders are packed at once, and cannot be packed with a piece another order has reserved | Get the missing pieces, or call the customer. A refund is a staff decision; nothing is refunded automatically. Then choose "Solved" on the order (who and when: `order.stock_short_solved`); the customer no longer reads that we check the stock. Packing the missing products does the same. If the other order can wait, "Use reserved pieces" lets this one be packed (`order.use_reserved_pieces`); the order that goes without is then marked "Products missing". |
| `bkash: payment check failed: not confirmed at bKash, its note could not be saved` | The shop writes down that it is about to confirm a bKash payment. It could not, so it did not confirm: no money was taken. The shopper was told to try again | Nothing for one line. Several: the database is overloaded or down (docs/runbooks/incident.md). |
| `coupon had ended, price kept because the payment had started (CODE)` | The coupon ended, or reached its limit, while the customer was on the payment page. They paid the price shown, so the order was placed with the discount. Also in the activity log as `payment.discount_kept` | Nothing. The use is counted, so a limited coupon can show more uses than its limit. |
| `the use of a coupon is not counted yet` | The order is placed and right, but the coupon's count is behind | Nothing: a job tries again every 10 minutes. Call us if it keeps coming. |
| `RISKY PAYMENT, check before shipping, reference X` | SSLCOMMERZ flagged the payment (`risk_level` 1). The order was placed | Call the customer before shipping. |

**Money in the merchant panel without an order** can still happen when a shopper pays and then never returns while the notification also fails. The list described below shows what the shop knows about. Compare the merchant panel with the orders once a day while volumes are low, and refund from the panel.

**No refund happens by itself.** Staff with the refund permission check and approve each one: open the order, press **Refund** on the payment, enter the amount and save. Cancelling an order, a paid cart that could not become an order, a customer's cancel request, the pickup hold job and a gateway's notification never refund anything.

**Cancelling an order that was paid online.** Admin refuses to cancel while the order still holds money ("First refund the payment on the order … then cancel the order"). With "Send approved refunds through …" off: send the money from the merchant panel, record the refund in admin, then cancel. With it on: refund in admin, see it done, then cancel. If a refund shows in admin and the cancel is still refused, the server stopped while sending it: look in the merchant panel and call us. The same goes for cash that was collected: give it back, record the refund on the order's payment, then cancel. Cash on delivery orders with nothing collected cancel as always.

**An order that is already cancelled** cannot be refunded on its page. Send the money from the merchant panel and record it in the list below.

**Online money that waits for staff** is listed at the top of **Orders → Order queue**, only while there is any. No money is ever sent from this list.

- **Paid, no order: refund needed.** The shop took the money and could not place the order. A payment appears 15 minutes after it was taken, because a late notification may still place the order; it then leaves the list by itself. If a later order has the same phone or email, its number is shown as a hint. Call the customer, send the money from the merchant panel, enter the amount and the panel's refund reference, and press **Record: I have sent this refund**.
- **Cancelled order: refund needed.** The order is cancelled and an online payment of it is not refunded in full. Send the money from the merchant panel and record it as above.
- **Was this refund sent?** The gateway did not confirm a refund, so no other refund of that payment is sent or recorded, of any amount, until staff answer here; this is the only place to close it. Look in the merchant panel. **Record: it was sent**: enter the panel's refund reference, and it is recorded. If bKash can be asked and does not list that reference with that amount, admin says so first; check it for a typing mistake, and record it only when you are sure. **Record: it was not sent**: only if it is not there, also not as pending; write a note, and the payment can then be refunded again. If the first refund goes through after all, the customer gets the money twice. Until it is answered, the gateway's keys cannot be removed and its sandbox/live mode cannot be changed; saving a new key stays possible.
- **Refund sent, but not recorded.** The gateway confirmed a refund and the shop could not save it. Do not send it again, or the customer gets the money twice. Press **Record: it was sent**: it is recorded with the gateway's own reference, and nothing is sent. No other refund of that payment is possible before. If the server stopped at that moment, the entry can take 10 minutes to appear.
- **Paid online: needs your attention.** A paid order is short of stock, or the shop could not save a payment. Deal with it, write what you did (with the refund reference if money went back) and press **Done, remove from the list**. That only saves the note. A paid order that is short of stock also leaves the list when somebody chooses **Solved** on the order or packs the missing products; **Done** does not take its "Products missing" mark off. **Solved** needs only the right to edit orders (`orders.edit`), so staff without a right to payments can clear such an entry too. Once the shop has asked staff to refund a payment, no order can be placed with it any more: if the customer still wants the goods, make a new order by hand and write its number in the note.
- **The gateway gave no clear answer** (in the same part). Every 5 minutes the shop asks about payments that were started and never finished, for up to 72 hours. When nobody can say then whether one was paid, it is listed here. Look it up in the merchant panel, write a note and choose: **It was not paid**, **I will send the money back** or **I will place the order by hand**. Choose first and act afterwards: from then on the shop makes no order from this payment. After the last two it stays in the list as "Still to do" until you press **Done, remove from the list**. If the shopper comes back and the payment becomes an order, the entry says so. If the shop did receive the money but cannot tell whether it is for the order that is there, the entry names that order: check that it was paid in no other way, then press **Count it for this order**. The gateway is asked once more, and no cash is collected.
- **Paid online, but the order does not count it.** The shopper paid, that checkout failed, and they ordered the same cart with cash on delivery: they would pay twice. Until staff decide, the order page and the parcel label warn, and the courier cannot be booked from admin (shipping by hand only warns). Either **Count it for this order**: no cash is then collected for it, and anything above what is due stays in the list to be refunded. Or refund it as above: the cash stays due. Once a parcel is booked, sent or handed over, only a refund is possible. If it was delivered without collecting cash, do not refund it: tell the Owner. The Owner presses the same button, asks the courier (or who delivered it) first, and confirms that **no cash was collected**: the order is then paid online and leaves the list of cash to collect. That is refused while a parcel may still collect cash, or when cash was recorded after the delivery: then send back only what the cash and this payment together are more than the order costs. An advance from before the delivery stays, and the online payment covers the rest. When cash of the order was given back, the payment cannot be counted either: should the customer get the online payment back, send it from the merchant panel and record it here; if not, tell support. Was only a part of the cash recorded after the delivery, beside an online payment of the full amount? The rest then stays open in the list of cash to collect: tell support. When a cancelled parcel may still be at the courier, nobody but the Owner can count the payment: the Owner checks the courier portal and confirms that the parcel is cancelled there and no cash was taken. The answers are in the activity log. It cannot be undone.

The addresses for order alerts get one email about payments the shop could not match with an order (at most one every 5 minutes, up to 10 payments each).

**Before you change a gateway's merchant account or go back to an older version of the shop.** Wait 72 hours after the last payment before you change the account: the new one does not know the old one's payments. Payments started while an older version without this check runs with a gateway on are never checked: switch the gateways off first.

Seeing the list needs "see orders", counting needs "mark as paid" (after a delivery: the Owner only), settling an attention entry too (a payment the shop could not save also needs the refund permission), recording a refund or answering about one needs the refund permission. Each step is in the Activity log.

**The same refund twice.** A second refund of a payment made at the same moment (a double click, two staff members), or of the same amount within a minute, is refused: "Another refund of this payment was just made". This holds for every payment method, cash included. Reload the order and check before trying again; a real second refund of the same amount is possible a minute later.

**A refund that ended with an error.** Look in Settings → Activity log, "Payments and refunds", before anybody presses Refund again: a line `payment.refund` at that time means that the refund is recorded, whatever the order page says. Without that line, press Refund again: "An earlier refund of … was missing on the order and has been added now" means that the first one was finished and no new one was made; "An earlier refund has not finished" means: wait 10 minutes and look again. The steps for staff are in `docs/staff-guide/01-orders.md`; `half-cancelled-orders.md` finds such orders.

**Limits on requests** (per 15 minutes): 30 gateway payments started per address and 5 per cart; 300 SSLCOMMERZ notifications per address and 5 per transaction. A shopper over the limit sees "could not reach the payment provider" and can still pay cash on delivery. A refused bKash login is not retried for 10 minutes; saving corrected keys retries at once.

## Limits at launch

- **Refunds: staff approve every one.** A refund in admin only records it; send the money from the gateway's merchant panel. (A refund is given only when a faulty product cannot be replaced, the owner's 18 Dec policy.) A gateway whose card under Integrations has a "Send approved refunds through …" switch can send the refunds staff approve in admin once that is on; it is off by default: `docs/runbooks/payments-go-live.md`.
- Order, names (EN and বাংলা), minimum and maximum order, districts and the customer fee per method are set under Admin → Settings → Business & legal → Payments (#494). No saved cards yet. SSLCOMMERZ itself accepts ৳10 to ৳500,000 per payment, so a maximum above that has no effect.
- Do not set up discount campaigns inside the SSLCOMMERZ panel: a payment for a different amount is refused.
- SSLCOMMERZ marks some payments as risky (`risk_level` 1 in the payment's data in admin). Call the customer before shipping those.
- bKash is built from bKash's API documents (v2) and tested against a mock. Test it with the client's sandbox keys before going live; bKash did not publish the live address in its documents, so confirm it in the go-live email (`tokenized.pay.bka.sh` is used).
- Nagad is built from Nagad's merchant integration guide (v3.3) and tested against a mock. Nagad does not publish the guide, so more of it needs confirming in Nagad's sandbox than for the other two: `docs/runbooks/payments-go-live.md`. Nagad has no refund API in the guide: Nagad refunds are always sent from the merchant panel.
