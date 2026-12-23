# 1. Daily orders (প্রতিদিনের অর্ডার)

Where: **Orders → Order queue**. Orders show newest first. The status moves like this:

**New → Paid → Packed → Shipped → Delivered** (or **Cancelled**).

A cash on delivery (COD) order stays "New" until you record the cash. It can be packed, shipped and delivered first. That is normal.

## The morning routine

1. Open **Order queue**. `[screenshot]`
2. Look at every **New** order. Use the filters (payment method, delivery or pickup, district, dates) to focus.
3. **Call each COD customer** to confirm (COD has no limit, so the call is the safety check). Open the order, find the box **COD confirmation call**, choose the result, write a short note that only staff see, press **Save call**. `[screenshot]`
4. If the customer does not want the order, cancel it (see "Cancel" below).
5. Pack the confirmed orders. Tick them in the queue and press **Mark packed**, or open an order and create the fulfilment. Do this only when the products are really packed.
6. Print the invoices: tick the orders and press **Print invoices**. One file opens with an invoice per order, in English or Bangla as each order was placed.
7. Book each parcel with the courier on the **courier's own website or app** (booking from the admin is switched off at launch). Then open the order, go to **Courier booking (manual)**, pick the courier, type the tracking number, and press **Mark as shipped**. The customer gets an email with the tracking details. `[screenshot]`

## When the parcel is delivered

- **COD:** when the courier or the customer has paid the shop, open the order and press **Cash received** in the box **Cash on Delivery money**. This marks the order paid and **cannot be undone here**, so press it only when the money is in the shop's hands.
- Mark the order **delivered**.

## Showroom pickup orders

1. The customer gets an email when the order is ready for pickup.
2. When they collect it, mark the order delivered (collected).
3. When they have paid at the counter, press the payment button in the box **Showroom payment**.

## Cancel

Open the order and cancel it. You can cancel only while nothing is packed or paid. Stock goes back and the customer gets an email. For orders already shipped, talk to the owner: returns follow the policy in "Refunds and returns" below.

## Refunds and returns

There is **no automatic refund** and no change-of-mind return. The policy (owner, 18 Dec 2026), as on the Returns and warranty page:

- A product ordered online that arrives with a manufacturing fault is **replaced**, if the customer tells us **within 24 hours of delivery** and sends an **unboxing video** (one take, from receiving the parcel to the product out of the box). The product is checked at the showroom first.
- A **refund** is given only when a faulty product cannot be replaced, within 3 to 10 working days. A fee charged by the payment service for the refund is deducted.
- A product that works but is no longer wanted, or does not suit the customer's setup, is not taken back.

Record what you agreed in the order's notes. If the shop turns on online payments later, `docs/runbooks/online-payments.md` explains refunds (done by hand at the payment company).

## Online payment orders

Only if the owner has switched on a payment company. Those orders arrive already paid. A customer who failed to pay returns to checkout and **no order is created**. If a customer says they paid but have no order, ask the lead developer: do not create a second order.

## Order emails

The customer gets an email when the order is placed, shipped, ready for pickup and cancelled. The shop gets a "new order" email at the address set in Settings → Business & legal → Order alerts. If emails stop, tell the lead developer (`docs/runbooks/order-emails.md`). The orders themselves are safe.

## Export

Press **Export CSV** to download the list (only some roles can). The file holds customer names and addresses: keep it private and delete it when you finish.
