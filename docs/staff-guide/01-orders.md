# 1. Daily orders (প্রতিদিনের অর্ডার)

[এই পেজটি বাংলায় পড়ুন](bn/01-orders.md)

Where: **Orders → Order queue**. Orders show newest first. The status moves like this:

**New → Paid → Packed → Shipped → Delivered** (or **Cancelled**).

A cash on delivery (COD) order goes from **New** to **Packed**, **Shipped** and **Delivered** while the money is still open. That is normal. The cash is recorded last, after the delivery.

## Who does what

Your role decides which buttons work. If a button is missing or refused, ask a colleague with the right role.

| Job | Who can do it |
|---|---|
| Call the customer, write notes, cancel an unpaid order | Owner, Manager, Order manager, Sales / Showroom |
| Pack, enter the courier, mark as delivered or picked up | Owner, Manager, Order manager, Warehouse / Stock |
| Switch on **Ready for pickup at the showroom** | Owner, Manager, Order manager, Sales / Showroom |
| Print invoices and parcel labels | Everyone who sees orders |
| Record money (**Cash received**, **Payment received**) | Owner, Manager, Accounts |
| Refund | Owner |

## Never press "Capture payment" or "Mark as paid" too early

The order page has a box **Payments** with Medusa's own button **Capture payment**. On a phone the button says only **Capture**. **Do not press it on a cash on delivery order or a pay-at-showroom order.** It marks the order as paid at once, also when nobody has brought any money. Before the parcel is sent, the order page then says "Collect no cash", and the goods are handed over without payment. You cannot undo it here.

**After an order was edited**, for example during the confirmation call, Medusa shows **Mark as paid** instead. The button is at the bottom of the box with the order's totals, where **Outstanding amount** is shown. It does the same. Do not press it before the parcel is delivered and the money is in the shop.

Record the money only like this:

- Cash on delivery: **Cash received**, after the delivery.
- Paid at the showroom: **Payment received**, after the customer has paid at the counter.
- Edited order: **Mark as paid**, only as described in "No box after the delivery?" below.

**Pressed it by mistake?** Stop the parcel and tell the Owner at once. Has the parcel already left? The order page may say to tell the courier to collect nothing. Do not do that: the courier must still collect the full amount. The Owner then does this:

1. Write a note on the order: "Not paid yet. Collect ৳… in cash", with the full amount.
2. Tell the packers and the person who brings the parcel to collect the full amount. The order page and the label do not show it.
3. If a courier brings it, book it on the courier's own website or app and enter the full amount there. Do not book it from our admin: it would be sent with no cash to collect.
4. When the money is in the shop, write that in a second note. Press nothing: the order already counts as paid.

Do not use a refund to undo it. The order does not go back to "unpaid" after a refund.

**Orders you create yourself**, for example for a customer on the phone, now work like the ones from the website: see "Phone and showroom orders you make yourself" below. Only for the older ones, made before staff chose **How does the customer pay?**, our screens do not know how they are paid. The box **Cash on Delivery money** and the page **Orders → Cash on delivery** do not show those:

1. Write a note on the order: how the customer pays and how much must be collected.
2. Keep your own list of these orders until the money is in the shop.
3. Is **Mark as paid** on the order? Owner, Manager or Accounts press it only when the money is in the shop.
4. Is it not there? Write in a note how much money came in and tell the Owner.

## The morning routine

1. Open **Order queue**. `[screenshot]`
2. Look at every **New** order. Use the filters (payment method, delivery or pickup, district, dates) to focus.
3. **Call each COD customer** to confirm (COD has no limit, so the call is the safety check). Open the order, find the box **COD confirmation call**, choose the result, write a short note that only staff see, press **Save call**. `[screenshot]`
4. If the customer does not want the order, cancel it (see "Cancel" below).
5. Pack the confirmed orders. Tick them in the queue and press **Mark packed**, or open an order and create the fulfilment. Do this only when the products are really packed.
   **The order shows the box "Pack this order here"?** Its products are kept at another location, or at more than one. Do not use Medusa's own form. Each location packs its own products with the button **Pack from …** in that box.
6. Print the invoices: tick the orders and press **Print invoices**. One file opens with an invoice per order, in English or Bangla as each order was placed. At most 50 orders at once.
   Print the parcel labels too: tick packed orders and press **Print labels (100 × 150 mm)** for label paper, or **Print labels (A4)** for normal paper. At most 50 orders at once. If the buttons are grey, one of the ticked orders is not packed yet, or already delivered. Untick it.
7. Book each parcel with the courier on the **courier's own website or app** (booking from the admin is switched off at launch). Then open the order, go to **Courier booking (manual)**, pick the courier, type the tracking number, and press **Mark as shipped**. The customer gets an email with the tracking details. `[screenshot]`
   **Your own people bring the parcel?** Choose **Own delivery** instead of a courier. There is no tracking number to type. You can write who brings it; only staff see that name. Press **Mark as sent**. The customer reads that your own team brings the order.

## Where is a parcel?

Open **Orders → Shipments**. Every packed parcel is there, also the ones you booked by hand; showroom pickups are not. The numbers on the tabs count the parcels:

- **Waiting for a courier**: packed, not sent yet.
- **Booked**, **On the way**, **On hold**, **Failed attempt**, **Returned or cancelled**: what the courier reports. A parcel sent by hand, or brought by your own people (**Own delivery**), stays **On the way** until you mark the order delivered.
- **Delivered**.

Choose a courier or the days on which the parcels were packed to narrow the list. Press the order number to open the order. Tick parcels to print their labels. "Cash the couriers still have to collect" is the COD money of the parcels that have left with a courier; what your own people still have to collect is on its own line. Some parcels show **Check with the office** instead of an amount: our records do not say how much must be collected, for example because the order changed after it was packed. Ask the office before the parcel leaves.

If the owner has connected a courier, tick the parcels that are ready and press **Book selected**. Each parcel shows its own result. When one has a **Problem**, it was not booked now: the reason is next to it, read it before you try again. **Not certain** means the courier has the parcel or may have it: look on the courier's website before you book it again. Leaving the page stops the parcels that were not started yet. **Courier price and areas** shows what the courier charges; it books nothing.

## When the parcel is delivered

First mark the order as delivered, then record the cash. The box for the cash appears only after the delivery.

1. Open the order.
2. In the box of the parcel press **Mark as delivered**, then **Continue**. This cannot be undone.
3. Cash on delivery: wait until the courier, your own people or the customer has brought the money to the shop.
4. Count the money.
5. Open the order again and find the box **Cash on Delivery money**. It says **Not recorded yet**.
6. Compare the amount on the button **Cash received** with the money you counted.
7. Press **Cash received**, then **Cash received** again to confirm. The order is now paid. This **cannot be undone here**.

With several parcels the box can appear before the money is here. Press only when you have counted it.

**No box after the delivery?** The order was probably edited. Owner, Manager or Accounts:

1. Count the money.
2. Compare it with **Outstanding amount** on the order. If the amounts differ, stop and ask the Owner.
3. Press **Mark as paid**.
4. Compare the amount in the question, then press **Confirm**. This cannot be undone here.

If your role cannot record payments, the box says so. Tell the Manager or Accounts that the money is there.

- **The total went up after the parcel left:** the button shows the amount that was to be collected then. Record it first. A second button then asks for the rest, when the customer has paid it.
- **The total went down after the parcel left** (an edit or a return): press the button for what the customer really paid, the full first amount or only the new one. The courier often pays days later: wait until the shop has the money. After the full amount the Owner must refund the difference to the customer; this does not happen by itself. If it was another amount, record nothing and tell the Owner. When nothing is to be paid any more, the second button says **Paid nothing**: ask the courier or the person who delivered it first. Such an order stays visible under **Customer paid nothing** on the page **Orders → Cash on delivery**, with who recorded it.
- **Cash of several orders at once** (Owner, Manager, Accounts): open **Orders → Cash on delivery**. It lists delivered orders whose cash is not recorded, oldest first. Choose the courier or your own person who brought the money (**Own delivery** and the name), tick the orders, type the cash you have in hand, compare it with the total, and press **Cash received**. Orders marked **Check** cannot be ticked: our records do not say how much was collected. Ask the courier or the person who delivered it, count the money, then open the order. If the box **Cash on Delivery money** is there, compare the amount on the button and press **Cash received**. If the amounts differ, press nothing and ask the Owner. If the box is not there, follow "No box after the delivery?" above. **Check** on this page and **Check with the office** on the Shipments page and the parcel label both mean that no certain amount is known there; once a parcel is delivered, this page is the one to look at.
  - If a courier takes its own charge off before it pays you, the counted cash is lower although the customers paid in full. If the difference is exactly the charge on the courier's statement, confirm: the orders are recorded in full, and you keep the statement for your accounts. If it is any other amount, do not confirm; ask the courier first.
  - Ticked the wrong order? Tell the Owner. Do not use a refund to undo it: the order never comes back to this list, so its real cash could not be recorded here later.

## Phone and showroom orders you make yourself

Where: **Orders → Draft Orders**. Your role needs *Create phone and showroom orders*.

1. Create the draft: the customer, the products and the address. Add a **shipping option**: home delivery, or **Store pickup**. Only an order without products to deliver, such as an installation, can do without.
2. In the box **How does the customer pay?** choose **Cash on delivery** (home delivery) or **Pay at showroom** (store pickup). It is saved at once, and you can change it until the next step. `[screenshot]`
3. Press **Convert to order**. Without a choice, or with one that does not fit the shipping option, the shop refuses and says what to change. No money is recorded now.

From here on it is the same as an order from the website: pack it, send it, and record the money when it is in the shop's hands. After the conversion the way of paying cannot be changed.

- **The customer pays something in advance** (bKash by hand, bank), **home delivery**: choose **Cash on delivery** and convert the draft. When the money is in the shop, and before you send or book the parcel, record it as described in "The customer pays an advance". The courier then collects only the rest. Never use it for cash that was taken at the delivery.
- **In advance, with Store pickup:** an advance cannot be recorded there. Write the amount in a note on the order and take only the rest at the counter. When the shop has all the money, record it once with **Payment received**.
- **Store pickup switched off** in Theme & layout is only for customers on the website. You can still choose **Pay at showroom** for somebody who is in the showroom.
- A draft holds no stock, and no money can be recorded on it.

## Showroom pickup orders

1. Pack the order and put it at the counter.
2. Open the order and switch on **Ready for pickup at the showroom**. The customer gets an email.
3. The customer comes to collect it. If the order is not paid yet, take the payment at the counter.
4. Hand over the products. Owner, Manager, Order manager or Warehouse / Stock: press **Mark as picked up**, then **Continue**.
5. For an unpaid order the box **Showroom payment** appears. Owner, Manager or Accounts: compare the amount and press **Payment received**, then confirm. This cannot be undone here.

Sales / Showroom can do steps 2 and 3, but not press the buttons in steps 4 and 5. Call a colleague with the right role while the customer is still there. If the box does not appear for an unpaid order, see "No box after the delivery?" above.

## Tell the customer when it comes

The box **Delivery timeline** on the order page is what the customer sees on **Track order**.

1. Your own people leave with the parcel: switch on **Out for delivery**. The customer gets an email. Pack the order first: without a parcel no email is sent.
2. You know the day: choose the **Estimated delivery date** and press **Save**.

Once the order is delivered or cancelled, the box cannot be changed any more.

## Cancel

You can cancel an order while nothing is packed or paid.

1. Open the order.
2. Press the three dots next to the order number, then **Cancel**.
3. Read the question and press **Continue**. This cannot be undone.

The stock goes back on sale and the customer gets an email. For orders already shipped, talk to the Owner: returns follow the policy in "Refunds and returns" below.

**The customer cancels on the website.** Customers can do this themselves until the order is packed. The shop gets an email, and the order page says **Cancelled by the customer**, with the reason if they wrote one. Do not pack it.

**The customer paid online and asks to cancel.** The order is not cancelled by itself. The order page says **Customer asks to cancel**.

1. Do not pack the order.
2. Call the customer.
3. Tell the Owner. The Owner refunds the payment first and then cancels the order.

## Refunds and returns

There is **no automatic refund**. The policy (owner, 18 Dec 2026) is the one on the public Returns and warranty page. Do not approve a claim that page refuses.

**Replacement.** An order placed online that arrives with a manufacturing fault is replaced, if all of this is true:

- The customer tells us **within 24 hours of delivery**. Count from the order's **Delivered** date: it is the delivered entry in the Activity list on the order page.
- They send an **unboxing video**: one take, from receiving the parcel to the product out of the box, with the sealed parcel, its label with the order number, the opening and the product clearly visible. Without it, a claim that an item was faulty, wrong, damaged or missing is not accepted.
- The product is **unscratched**, with its **box intact**, all accessories and the invoice. Otherwise it is not replaced.
- Our technicians check it at the showroom and confirm the fault. It is replaced with the same product.

**Collection.** A wrong item is collected at no cost. If the customer asks us to collect a faulty product, the delivery charge applies (inside or outside Dhaka, as at checkout).

**Refund.** Only when a faulty product cannot be replaced, within 3 to 10 working days. **The Owner approves it** (the `refunds.create` permission). The customer is paid back by the method the Owner chooses, recorded in the order's notes. The payment service's refund fee is deducted for online payments only.

**Not covered.**

- A product that works but is no longer wanted, or does not suit the customer's setup, is not taken back.
- A showroom purchase is checked at the counter before the customer leaves; later problems go to the manufacturer's warranty.
- Software and software licences are not returned once bought.

Record the claim, the check result and the replacement or refund in the order's notes. If the shop turns on online payments later, `docs/runbooks/online-payments.md` explains refunds (done by hand at the payment company).

### A return request from the website

Customers with an account can ask for a return on their order page. This works only when a number is set in **Settings → Business & legal → Replacement period (days)**, and only for that many days after the delivery. The shop gets an email.

**The policy above decides, not the request.** All staff who can see orders can read the request. Only the Owner can accept, refuse or receive it.

1. Open the order. At the top it says **Return initiated**.
2. Check the claim: the time, the video, the box. Call the customer. Write the result in a note.
3. Is the cash of this order recorded? If not, look where the money is. It is in the shop: record it first with **Cash received** (showroom orders: **Payment received**). It is not in the shop yet: wait with accepting until it is. If you accept the return first, the full amount can no longer be recorded.
4. **Refuse:** press **Cancel Return**. Call the customer and say why.
5. **Accept:** press **Continue**. A window opens. **Do not close it with the cross, the Esc key or Cancel Return, and do not go back: that deletes the request, and it counts as refused.** Not sure yet? Close the whole browser tab. The request then stays. Check the products, the reason and the location. Press **Confirm Return**, then **Continue**.
6. Does the order still say **Return initiated** after that? Load the page again, press **Continue** and look into the window. No products in it: this is an empty second return. Close the window with the cross. That removes it, and the accepted return stays. Products in it: this is a real request. Do step 5 again.
7. The product is back in the shop: press **Receive items**. The number you enter goes back on sale at once. A faulty product must not be sold again: leave only the good ones in the first box, press the button with the broken heart, and type the faulty number there. Then press **Save**.
8. Replace the product, or refund it as the policy says.

After two refused requests the customer can no longer ask on the website for this order and is told to call the shop.

## Online payment orders

Only if the owner has switched on a payment company. Those orders arrive already paid. A customer who failed to pay returns to checkout and **no order is created**. If a customer says they paid but have no order, ask the lead developer: do not create a second order.

## Order emails

The customer gets an email when the order is placed, shipped, out for delivery, ready for pickup, delivered and cancelled. An order that the customer picks up gets no "delivered" email. The shop gets an email about a new order, a cancellation by the customer and a return request, at the address set in Settings → Business & legal → Order alerts. If emails stop, tell the lead developer (`docs/runbooks/order-emails.md`). The orders themselves are safe.

## Export

Press **Export CSV** to download the list (only some roles can). The file holds customer names and addresses: keep it private and delete it when you finish.
