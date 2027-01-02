# 1. Daily orders (প্রতিদিনের অর্ডার)

[এই পেজটি বাংলায় পড়ুন](bn/01-orders.md)

Where: **Orders → Order queue**. Orders show newest first. The status moves like this:

**New → Paid → Packed → Shipped → Delivered** (or **Cancelled**).

A cash on delivery (COD) order goes from **New** to **Packed**, **Shipped** and **Delivered** while the money is still open. That is normal. The cash is recorded last, after the delivery.

The list shows **✓ paid** when nothing is left to pay, also when an advance was recorded and a product was added later. **Paid ৳… too much** means that the customer paid more than the order's total now, for example because a product was taken off or came back. Nothing is refunded by itself: tell the Owner, who decides.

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

The order page has a box **Payments**. On a pay-at-showroom order it has Medusa's own button **Capture payment**. On a phone the button says only **Capture**. **Do not press it.** It marks the order as paid at once, also when nobody has brought any money. The goods are then handed over without payment. You cannot undo it here. Cash on delivery orders do not show this button any more.

**After an order was edited**, for example during the confirmation call, the same rule holds. Our own buttons then show the new total. On some older orders Medusa shows **Mark as paid** at the bottom of the box with the order's totals, where **Outstanding amount** is shown. It does the same as **Capture payment**. Do not press it before the parcel is delivered and the money is in the shop.

A product added later to an order that is already placed gets no coupon or promotion discount.

Record the money only like this:

- Cash on delivery: **Cash received**, after the delivery.
- Cash on delivery, and the customer pays before the delivery: **Record an advance**, see "The customer pays an advance" below.
- Paid at the showroom: **Payment received**, after the customer has paid at the counter.
- An older order without our box: **Mark as paid**, only as described in "No box after the delivery?" below.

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

There is no payment link to send to the customer: the shop's website has no page where a customer pays an order that staff made. The customer pays the way you agreed on the phone, for example cash on delivery or in the showroom, and you record it with the steps above.

An advance cannot be recorded on these orders: write it in the note.

## The customer pays an advance

Only for money that a customer pays **before** the delivery of a cash on delivery order. The parcel is not sent yet, and not booked with a courier from our admin.

**Never use it for cash that was collected at the delivery**, also not when the field is still on the page. Then somebody forgot to mark the parcel as sent: mark it as sent and delivered first, then press **Cash received**.

Owner, Manager or Accounts:

1. Make sure that the shop has the money.
2. Open the order and find **Advance payment** in the box **Order handling**.
3. Type the amount in **Advance received (৳)** and press **Record an advance**.
4. Compare the amount in the question, then press **Record an advance** again. This cannot be undone here.
5. The box now says how much is left to collect at the delivery. Was the parcel packed already? Print its label again: the old one still shows the full amount. Did you already book it on the courier's own website? Correct the amount there too, otherwise the courier collects the full amount.

**Typed the wrong amount?** Do not use a refund to undo it.

- **Too little:** record the missing part as a second advance.
- **Too much:** stop the parcel and tell the Owner at once. The order page and the label now show too little to collect. Write the right amount to collect in a note on the order, and tell it to the packers and the person who brings the parcel. If a courier brings it, book it on the courier's own website or app with the right amount, not from our admin. When the money is in the shop, press **Cash received** if the button is there, and write in a second note how much really came in.

**Is the parcel already sent, or booked from our admin?** Then an advance cannot be recorded any more. Call the courier or the person who delivers it: only the rest is to be collected. After the delivery, when the shop has all the money, the advance and the rest, press **Cash received**.

## The morning routine

1. Open **Order queue**.

   ![The Order queue with filters and a list of orders](img/01-order-queue-en.webp)

2. Look at every **New** order. Use the filters (payment method, delivery or pickup, district, dates) to focus.
3. **Call each COD customer** to confirm (COD has no limit, so the call is the safety check). Open the order, find the box **COD confirmation call**, choose the result, write a short note that only staff see, press **Save call**.

   ![The box COD confirmation call on an order](img/01-cod-call-en.webp)

4. If the customer does not want the order, cancel it (see "Cancel" below).
5. Pack the confirmed orders. Tick them in the queue and press **Mark packed**, or open an order and create the fulfilment. Do this only when the products are really packed.
   **The order shows the box "Pack this order here"?** Its products are kept at another location, or at more than one. Do not use Medusa's own form. Each location packs its own products with the button **Pack from …** in that box.
   **Look in the tab Parcel to send too.** It lists orders whose status does not show that products must still leave: the new product after a replacement, or the rest of an order that was packed in part. **... left to pack**: pack the products, tick the row and press **Mark packed**, or open the order. **Packed, not sent yet**: send the parcel as usual. A pickup order is not sent: it says **Products to pack**, then **Waiting for pickup**.
6. Print the invoices: tick the orders and press **Print invoices**. One file opens with an invoice per order, in English or Bangla as each order was placed. At most 50 orders at once.
   Print the parcel labels too: tick packed orders and press **Print labels (100 × 150 mm)** for label paper, or **Print labels (A4)** for normal paper. At most 50 orders at once. If the buttons are grey, one of the ticked orders is not packed yet, or already delivered. Untick it.
7. Book each parcel with the courier on the **courier's own website or app** (booking from the admin is switched off at launch). Then open the order, go to **Courier booking (manual)**, pick the courier, type the tracking number, and press **Mark as shipped**. The customer gets an email with the tracking details. Leave **Tracking link** empty: if the courier's link is saved, the shop makes it itself. If you type one, it must start with https:// and be on the website of a courier saved under **Settings → Business & legal → Couriers**.

   ![The box Courier booking (manual) with courier and tracking number](img/01-courier-en.webp)

   **Your own people bring the parcel?** Choose **Own delivery** instead of a courier. There is no tracking number to type. You can write who brings it; only staff see that name. Press **Mark as sent**. The customer reads that your own team brings the order.

   **What happened to the parcel?** Under **Parcel updates**, choose what happened: at the delivery branch, out for delivery, or a failed attempt. The customer sees it on the website, and gets an email when it goes out for delivery or an attempt fails. You can add a branch and a note. The customer sees the branch too, so write only its name. A note is for staff only, unless you tick **The customer sees this note**: then do not write a phone number, address or name. Then press **Save**. Wrong entry? Press **Remove** and enter it again. For a parcel booked from here with a courier, the status comes by itself and you can only add notes. Before the parcel is marked as sent, you can also only add notes.

## Where is a parcel?

Open **Orders → Shipments**. Every packed parcel is there, also the ones you booked by hand; showroom pickups are not. The numbers on the tabs count the parcels:

- **Waiting for a courier**: packed, not sent yet.
- **Booked**, **On the way**, **On hold**, **Failed attempt**, **Returned or cancelled**: what the courier reports. A parcel sent by hand, or brought by your own people (**Own delivery**), stays **On the way** until you mark the order delivered.
- **Delivered**.

Choose a courier or the days on which the parcels were packed to narrow the list. Press the order number to open the order. Tick parcels to print their labels. "Cash the couriers still have to collect" is the COD money of the parcels that have left with a courier; what your own people still have to collect is on its own line. Some parcels show **Check with the office** instead of an amount: our records do not say how much must be collected, for example because the order changed after the parcel left. Ask the office before the parcel leaves.

If the owner has connected a courier, tick the parcels that are ready and press **Book selected**. Each parcel shows its own result. When one has a **Problem**, it was not booked now: the reason is next to it, read it before you try again. **Not certain** means the courier has the parcel or may have it: look on the courier's website before you book it again. Leaving the page stops the parcels that were not started yet. **Courier price and areas** shows what the courier charges; it books nothing.

**The parcel came back, or it is lost?** Do **not** press **Mark as delivered**: the customer would get an email, and the order would ask for the cash. Is the parcel still with the courier? Then wait until it is back in the shop, or until the courier says that it is lost.

1. Open the order. Under **Courier booking (manual)** press **The parcel came back or is lost**.
2. Choose what happened. Products that can be sold again go back into stock. Damaged or lost products do not: write the reason. Only the Owner and the Manager can choose **It is lost**.
3. Call the customer.
4. Pack the order again, or cancel it. Did the customer already pay something? Then the Owner refunds it first; only after that can the order be cancelled.

Are there too few products left? The order says how many are short. Add stock first. Or ask the customer if fewer are fine, and lower the quantity on the order. Until then it cannot be packed. Was it the only product? Then cancel the order.

**A parcel that you marked as lost turns up after all?** Do not send a second one. Is one already on its way? Ask the courier to stop it, and tell the Owner before you record anything. Do the same if the order is already cancelled: tell the Owner first.

- **The parcel is back in the shop:** count the products that can be sold again. In **Inventory → Stock by location**, raise the number by that many. Then pack the order again, or cancel it if the customer no longer wants it.
- **The customer got the parcel:**
  1. Call the customer and say that the usual emails about the parcel will come again.
  2. In **Inventory → Stock by location**, raise the number by the products in the parcel. Pack the order again right away: that takes them out of stock again.
  3. Press **Mark as shipped** with the same courier and tracking number, then **Mark as delivered**.
  4. Ask the courier for the cash. Record it only when it is in the shop.
  5. Does the order page ask for no cash, or for less than the courier collected? Record nothing and tell the Owner. The order's total went down earlier, so the old amount was taken off when you marked the parcel as lost. The Owner finds it in **Settings → Activity log**: the line `payment.cash_due_changed` of this order, under **Details**.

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

**The total went up after the parcel left?** The button first shows the amount that was to be collected then. Record that amount. Is a parcel still to come for an added product? Then the box says that the rest comes with that parcel, and the button is back after that delivery. No other parcel to come? Then a second button asks for the rest. Press it when the customer has paid the rest too.

**Does the order page say in red that no parcel on its way collects an amount?** Then nobody brings this money by itself, for example because the parcel was sent out without this amount to collect. Did the customer pay it all the same? Ask the courier or the person who delivered it. If not, call the customer and arrange how to pay it. Press **Cash received** only when this money is in the shop, also when the button already shows the amount. Not sure? Record nothing and ask the Owner.

**The total went down after the parcel left?** This happens when products came back and you have received them. The box asks what the customer paid:

1. Wait until the shop has the money. A courier often pays days later.
2. Ask the courier or the person who delivered it how much the customer paid.
3. The customer paid the full first amount: press **Paid ৳…: the Owner refunds ৳…**, then **Cash received**. The Owner must then refund the difference. This does not happen by itself.
4. The customer paid only the new amount: press **Paid only ৳…: no refund**, then **Cash received**.
5. The customer paid another amount, or nothing at all: press nothing and tell the Owner. The order stays on the page **Orders → Cash on delivery** until the Owner has decided.

**All products came back and the customer paid nothing at all?** Then only the delivery charge is still open. The Owner can give it up in the same box: write in the note why (no customer names, phone numbers or addresses: the reason stays in the activity log), press **Paid nothing, give up ৳…**, then **Give up ৳…**. The order's total goes down by that amount. The invoice and the customer's order page show it as **Adjustment**. Nothing is refunded and the customer gets no email. This cannot be undone here.

If nothing is to be paid any more, not even the delivery charge, the second button says **Paid nothing: no refund**. Press it only when you are sure that the customer paid nothing, not even to the courier. Then press **Confirm**. This cannot be undone here.

After **Paid only ৳…: no refund**, **Paid nothing: no refund** or **Paid nothing, give up ৳…** the order stays in the list **Customer paid less than was to be collected** on the page **Orders → Cash on delivery**, with the email of the person who recorded it. For a delivery charge that was given up, the amount and the note are there too.

**More of that money comes in later?** Owner, Manager or Accounts:

1. Wait until the shop has the money, and count it.
2. Open **Orders → Cash on delivery** and find the order in that list.
3. Press **Record later money** and write the amount. The page shows how much is missing.
4. Press **Record later money** again. This cannot be undone here.

The list then shows both amounts. Did more come in than is missing? Record nothing and ask the Owner. Nothing is refunded by itself: if the customer has now paid too much, tell the Owner, who decides.

**No box after the delivery?** It is probably an older order that was edited. Owner, Manager or Accounts:

1. Count the money.
2. Compare it with **Outstanding amount** on the order. If the amounts differ, stop and ask the Owner.
3. Press **Mark as paid**.
4. Compare the amount in the question, then press **Confirm**. This cannot be undone here.

No **Mark as paid** either? Press nothing. Write in a note on the order how much money came in and tell the Owner.

If your role cannot record payments, the box says so. Tell the Manager or Accounts that the money is there.

- **Cash of several orders at once** (Owner, Manager, Accounts): open **Orders → Cash on delivery**. It lists delivered orders whose cash is not recorded, oldest first. Choose the courier or your own person who brought the money (**Own delivery** and the name), tick the orders, type the cash you have in hand, compare it with the total, and press **Cash received**. If the two differ, the page asks why: write a short reason. The cash in hand, the difference and the reason are then in **Settings → Activity log**. No customer names, phone numbers or addresses: the reason stays in the activity log. Orders marked **Check** cannot be ticked: our records do not say how much was collected. Ask the courier or the person who delivered it, count the money, then open the order. If the box **Cash on Delivery money** is there, compare the amount and press the button that fits what the customer paid. If no button fits, press nothing and ask the Owner. If the box is not there, follow "No box after the delivery?" above. **Check** on this page and **Check with the office** on the Shipments page and the parcel label both mean that no certain amount is known there; once a parcel is delivered, this page is the one to look at.
  - If a courier takes its own charge off before it pays you, the counted cash is lower although the customers paid in full. If the difference is exactly the charge on the courier's statement, write that as the reason and confirm: the orders are recorded in full, and you keep the statement for your accounts. If it is any other amount, do not confirm; ask the courier first.
  - Ticked the wrong order? Tell the Owner. Do not use a refund to undo it: the order never comes back to this list, so its real cash could not be recorded here later.

## Phone and showroom orders you make yourself

Where: **Orders → Draft Orders**. Your role needs *Create phone and showroom orders*.

1. Create the draft: the customer, the products and the address. Add a **shipping option**: home delivery, or **Store pickup**. Only an order without products to deliver, such as an installation, can do without.
2. In the box **How does the customer pay?** choose **Cash on delivery** (home delivery) or **Pay at showroom** (store pickup). It is saved at once, and you can change it until you convert the draft.

   ![The box How does the customer pay? with Cash on delivery chosen](img/01-phone-order-pay-en.webp)

3. Look at the total. A promotion with **Automatic** also lowers these orders, even a price that you agreed by hand or a line that you typed yourself, such as an installation. Is the total not what you agreed? Do not convert the draft. Ask the Owner first. Look at the discount again after every change to the draft. If a promotion has reached its limit in the meantime, its discount is gone, and no message tells you.
4. Press **Convert to order**. Without a choice, or with one that does not fit the shipping option, the shop refuses and says what to change. No money is recorded now.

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

1. Mark the parcel as sent, then choose **Out for delivery** under **Parcel updates** and press **Save**. The customer gets an email.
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

## An order that was added to an account

A customer who once ordered without signing in can find that order in their account later. The shop adds it by itself when the confirmed email **and** the mobile number of the account are the same as on the order. The order page then says that the order was placed without signing in, and on which day it was added.

**The customer says that the order is not theirs?** Owner, Manager, Order manager or Sales / Showroom:

1. Open the order and press **Move back to guest**.
2. Read the question and press **Move back to guest** again.

The customer no longer sees the order in their account. It is not added to an account by itself again. **Settings → Activity log** keeps who moved it and when.

- **It is refused** while the order has an open change, or while a return that the customer asked for from the account is still going on. Finish that first. For a return with received products, press **Mark our work as finished** when everything is done. A declined or cancelled return does not stop you.
- **A review stays.** If the customer wrote a review while the order was in the account, it stays after the move.
- **Erasing the account no longer erases this order.** It belongs to the guest record again. If its data must go too, the Owner opens the customer of the order and erases that record as well ([chapter 8](08-customers-privacy.md)).

## Refunds and returns

There is **no automatic refund**. The policy (owner, 18 Dec 2026) is the one on the public Returns and warranty page. Do not approve a claim that page refuses.

**Replacement.** An order placed online that arrives with a manufacturing fault is replaced, if all of this is true:

- The customer tells us **within 24 hours of delivery**. Count from the order's **Delivered** date: it is the delivered entry in the Activity list on the order page.
- They send an **unboxing video**: one take, from receiving the parcel to the product out of the box, with the sealed parcel, its label with the order number, the opening and the product clearly visible. Without it, a claim that an item was faulty, wrong, damaged or missing is not accepted.
- The product is **unscratched**, with its **box intact**, all accessories and the invoice. Otherwise it is not replaced.
- Our technicians check it at the showroom and confirm the fault. It is replaced with the same product.

**What the replacement parcel collects.** Once an exchange or a claim is accepted, the old product counts as given back, also while it is still on its way. So the customer pays only the difference between the two products:

- **Same price:** collect nothing.
- **New product cheaper:** collect nothing. The Owner decides about the difference.
- **New product dearer:** collect only the difference, plus the delivery charge if you added one for this parcel.

**Exchange accepted after packing, but before the first parcel was sent or booked from our admin?** With cash on delivery, the courier then collects the money for the new product, the other products of the order and delivery with the first parcel, but not for the old product. The replacement parcel collects nothing. Tell the customer the amount after **Cash to collect** on the order page, not the total of the order: that still contains the old product until it is back. Was the order already paid? Then only the difference is collected, plus the delivery charge if you added one for the exchange, or nothing. Did you already print the label of the first parcel? Print it again. Was the first parcel already booked from our admin, and did the amount change? Then the labels of both parcels say **Check with the office**: ask the Owner before one leaves. If the amount is the same, the first label stays right and the replacement says **Collect no cash**.

**Print the labels of packed parcels again after an exchange, a claim or an edit of the order.** A label that is already printed keeps the old amount. Right after the update of the shop that brought this text, do it once for every replacement parcel that was packed before the update, is not sent yet, and whose label says **Collect no cash**: the label could be wrong. Use the new label. Did you already book such a parcel on the courier's own website or app? Correct the amount there too.

**The label of the replacement parcel says "Check with the office"?** Then the shop cannot work out the amount by itself. This happens when the first parcel brought cash that is not recorded yet. Do not send the parcel yet:

1. Is the cash of the first parcel recorded? If not, and the money is in the shop, record it now with **Cash received** (see "When the parcel is delivered" above). The money is not in the shop yet? Wait until it is.
2. Load the order page again. Does it now show an amount, or **Collect no cash**? Then print the label again and send the parcel as usual.
3. Does it still say **check with the office**? Work out the difference yourself, and write it in a note on the order.
   Was money of this order given back to the customer? Then ask the Owner how much to collect.
4. Look on the courier's own website or app first: is this parcel booked there already? Then do not book it again, but correct the amount there. If not, book it there with that amount, not from our admin. Your own people bring it? Tell them the amount.
5. The button **Cash received** asks for the difference only after the replacement parcel is delivered. Press it when the money is in the shop.

**Did the customer pay the difference already?** Is the replacement parcel not sent yet, and not booked from our admin? Then record the money with **Record an advance**. Did you already book it on the courier's own website or app? Correct the amount there too, otherwise the courier collects the money again. Is it already booked from our admin, or on its way? Then call the courier or the person who delivers it, so that the money is not collected again. Press **Cash received** after the delivery.

Example: the customer paid ৳5,080 for the first parcel: ৳5,000 for the camera and ৳80 for delivery. The new camera costs ৳7,000. First record the ৳5,080. Then collect ৳2,000 with the replacement parcel (৳7,000 less ৳5,000). The ৳80 was for the first delivery and is not taken off.

Not sure about the amount? Ask the Owner before the parcel leaves.

**Collection.** A wrong item is collected at no cost. If the customer asks us to collect a faulty product, the delivery charge applies (inside or outside Dhaka, as at checkout).

**Refund.** Only when a faulty product cannot be replaced, within 3 to 10 working days. **The Owner approves it** (the `refunds.create` permission). The customer is paid back by the method the Owner chooses, recorded in the order's notes. The payment service's refund fee is deducted for online payments only.

**A refund ended with an error, or you are not sure that it was saved?** Do not press **Refund** again yet.

1. Open **Settings → Activity log** and choose **Payments and refunds** under **What changed**, or ask the Owner if you cannot open that page.
2. Look for a line with exactly `payment.refund` at that time, and press **Details** to compare the amount. Is it there? Then the refund is recorded: do not press again. Lines such as `payment.refund_failed` do not count. (Lines from before version 0.36.0 show the amount of the payment, not of the refund.)
3. Is it not there? Reload the order. Then:
   - **The customer paid in cash:** press **Refund** with the same amount. That only records the refund. Do not give the cash back a second time.
   - **The customer paid online, and you have not given the money back another way:** press **Refund** with the same amount.
   - **The customer paid online, and you already gave the money back another way** (from the merchant panel, or in cash): **do not press Refund yet, it can send the money a second time.** First make sure that “Send approved refunds through …” is Off for this gateway (Settings → Business & legal → Integrations) and saved. Then press **Refund** with the same amount: that only records it.

   If one of these messages comes, no new refund was made:
   - **No new refund was made. An earlier refund … has been added now.** Your first try is on the order now. Make sure the customer really got this money, and only once.
   - **Another refund of this payment was just made.** Reload the order and check it.
   - **Nothing was refunded now. An earlier refund has not finished.** Wait 10 minutes and begin again with step 1.

The order page can also list a refund that has not finished. So trust the activity log, not the order page.

**Not covered.**

- A product that works but is no longer wanted, or does not suit the customer's setup, is not taken back.
- A showroom purchase is checked at the counter before the customer leaves; later problems go to the manufacturer's warranty.
- Software and software licences are not returned once bought.

Record the claim, the check result and the replacement or refund in the order's notes. If the shop turns on online payments later, `docs/runbooks/online-payments.md` explains refunds (done by hand at the payment company).

### A return request from the website

Customers with an account can ask for a return on their order page. This works only when a number is set in **Settings → Business & legal → Replacement period (days)**, and only for that many days after the delivery. The shop gets an email.

**The policy above decides, not the request.** All staff who can see orders can read the request. Only the Owner can accept, refuse or receive it.

1. You find the order in **Order queue**, tab **Returns**. Some roles see only the last 31 days: for an older order, choose earlier dates. Open the order. At the top it says **Return initiated**.
2. Check the claim: the time, the video, the box. Call the customer. Write the result in a note.
3. Is the cash of this order recorded? If not, look where the money is. It is in the shop: record it first with **Cash received** (showroom orders: **Payment received**). It is not in the shop yet: wait with accepting until it is.
4. **Refuse:** find the card **Returns: what the customer reads**. Write why, in the language of the customer. Write no names, phone numbers or addresses: other people can read the message too. Do not promise a refund. Press **Decline this request** and confirm. This cannot be undone, but you can still change the message. The customer gets no email about it: call them.
5. **Accept:** press **Continue**. A window opens. **Do not close it with the cross, the Esc key or Cancel Return, and do not go back: that deletes the request, and it counts as refused.** Not sure yet? Close the whole browser tab. The request then stays. Check the products, the reason and the location. Press **Confirm Return**, then **Continue**.
6. Does the order still say **Return initiated** after that? Load the page again, press **Continue** and look into the window. No products in it: this is an empty second return. Close the window with the cross. That removes it, and the accepted return stays. Products in it: this is a real request. Do step 5 again.
7. The product is back in the shop: press **Receive items**. The number you enter goes back on sale at once. A faulty product must not be sold again: leave only the good ones in the first box, press the button with the broken heart, and type the faulty number there. Then press **Save**. The order is no longer in the tab **Returns** now. Finish step 8 first.
8. Replace the product, or refund it as the policy says.
9. Is everything done? Press **Mark our work as finished** in the card **Returns: what the customer reads**. The customer then reads on the order page that our work on this return is finished. This button pays nothing back: if a refund was approved, make it first.

After two refused requests the customer can no longer ask on the website for this order and is told to call the shop.

### The old product of an exchange or claim does not come back

Only the Owner can do this. Be sure that the product will never come: you cannot undo it.

1. Open the order and find the returns card.
2. Choose the reason and press **The old product will not come back**. The order no longer has the status “Return”. It now says that the customer still has to pay for the old product. Is the parcel with the old product marked as sent back to us? Then first ask the courier. Only if it is lost, choose **It was lost on the way** and write what the courier said.
3. Must the customer pay? Call them and agree how: nothing is collected by itself.
4. Does the customer not have to pay? Choose the reason and press **The customer does not pay for it**.

Does the product arrive later after all? Make a new return.

## Online payment orders

Only if the owner has switched on a payment company. Those orders arrive already paid. A customer who failed to pay returns to checkout and **no order is created**. If a customer says they paid but have no order, ask the lead developer: do not create a second order.

## Order emails

The customer gets an email when the order is placed, shipped, out for delivery, ready for pickup, delivered and cancelled. An order that the customer picks up gets no "delivered" email. The shop gets an email about a new order, a cancellation by the customer and a return request, at the address set in Settings → Business & legal → Order alerts. If emails stop, tell the lead developer (`docs/runbooks/order-emails.md`). The orders themselves are safe.

**You edited an order?** The customer gets an email only if you switch on **Send notification** before you confirm the edit. It says what changed and the new total. No email address on the order? Then no email is sent: call the customer.

## Export

Owner, Manager and Accounts can download orders as a file. There are two:

- **Orders → Order queue → Export CSV**: for the daily work. It has the phone numbers, products, courier and tracking numbers, and whether the order is paid. It holds the orders of the filters you chose, at most the newest 1,000.
- **Orders → Export**: for the accounts. It has the subtotal, delivery, discount, tax and total of each order. The filters of the list apply here too: remove them if you need all orders. There is no limit to the number of orders.
  1. Press **Export**, check the filters in the window and press **Export** again.
  2. The file is ready after a moment. Open the bell at the top and download it there. Only you get this notice. You can download the file for 7 days. Then the shop deletes it from the server, but not the copy on your computer or phone.
  3. Does the notice say that the file could not be made? Wait a few minutes and try again. Does it fail again? Tell the Owner.
  - **Date** is when the order was placed, in Bangladesh time.
  - In **Payment Status**, `captured` means paid in full and `partially_captured` means that a part is paid.
  - **Paid too much** is how much more than the order's total the customer paid, in taka. If it is not 0, do not ask the customer for money, and tell the Owner.

Both files hold customers' names and addresses, and their phone numbers or emails. Do not send them to anybody who does not need them for the work, and delete them from your computer or phone when you finish.
