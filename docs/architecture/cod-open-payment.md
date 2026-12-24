# Cash orders after an edit or a return: one correct open amount (#1845)

Status: design, not built. Medusa 2.23.1. The states below were read from a test shop on 24 Dec 2026
(test orders: 2 × ৳5,000 + ৳80 delivery = ৳10,080), not only from Medusa's source.

## The problem

A cash on delivery (or showroom) order has one **open payment**: authorised, not captured. Every
amount we show for collecting cash is read from it. Medusa keeps two numbers for "still to pay",
and only the first one is always right:

- **owed**: `order.summary.pending_difference`, from the order's items, credits and money received;
- **open**: the open payments, less what was already captured on them.

`openCod` in `apps/backend/src/lib/courier-api/booking.ts` answers "not certain" (screens: "Check")
when the two differ. That is right, but Medusa itself makes them differ:

| What staff do                                       | Owed after   | What Medusa stores                                                                             |
| --------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------- |
| Placed                                              | 10,080       | collection `authorized` with an open payment of 10,080                                         |
| Edit confirmed (more, less, or **no money change**) | new total    | old payment cancelled; new collection `not_paid`, right amount, **no payment in it**           |
| Second edit                                         | new total    | the same `not_paid` collection, amount updated                                                 |
| Edit begun, then dropped                            | 10,080       | nothing changed                                                                                |
| Return **requested**                                | 5,080        | as an edit: at the request already, not when the goods arrive                                  |
| Return received                                     | 5,080        | no further change                                                                              |
| Return request **cancelled**                        | 10,080 again | collection still says **5,080**: "Mark as paid" then records 5,080 and the order shows as paid |
| All returned, nothing owed (no delivery charge)     | 0            | payment of 5,000 **still open**; the order page keeps asking for it                            |
| Credit line of 500                                  | 9,580        | payment of 10,080 still open                                                                   |
| 1,000 received, then an edit up to 15,080           | 14,080       | old payment cancelled, but its 1,000 stays on it; new collection `not_paid` 14,080             |
| 6,000 received, then an edit down to 5,080          | −920         | open payment not touched (4,080 still open); staff refund the 920 as today                     |
| Order cancelled                                     | not used     | payments and collections cancelled: right, nothing to change                                   |

Claims and exchanges call the same Medusa workflow when they are confirmed (from its source, not
tried).

## Where each amount comes from

| Who sees it                                         | Source                                      | After an edit today              |
| --------------------------------------------------- | ------------------------------------------- | -------------------------------- |
| Customer: order page, order emails, invoice         | `order.total`                               | right                            |
| Customer: shipped and out-for-delivery emails       | `parcelCod` (owed = open)                   | no amount                        |
| Courier: parcel label, API booking                  | `parcelCod`                                 | "Check"; API booking refused     |
| Staff: cash per parcel on the order page, Shipments | `parcelCod`, `uncollectedCod`               | "Check"                          |
| Staff: "Cash received" on the order page            | the open payment                            | button gone; only "Mark as paid" |
| Staff: "Cash on delivery" list (#499)               | `deliveredCod` and exactly one open payment | "Check"                          |

No screen needs a new source. When open = owed again, all of them are right.

## The change

One function, `keepCashOpen(container, orderId)`, next to the repair of #1808. The part that opens a
payment by hand (close the old session, create, authorise, remember `metadata.replaces`) is taken out
of #1808's `makePayable` and used by both.

1. Read the order again. Stop if it is cancelled or a draft, or if its payments, cancelled ones
   included, are not **all** of one by-hand provider (cash on delivery, or showroom). Online or
   mixed orders are never touched.
2. `open === max(0, owed)`: stop. So running it twice changes nothing.
3. Nothing owed: close the open payment. Money received on it stays on it; nothing is refunded.
4. Else run Medusa's own `createOrUpdateOrderPaymentCollectionWorkflow` again (it corrects a wrong
   waiting amount, and replaces an open payment that is wrong), then open **one** payment for
   exactly the waiting amount. It never captures.
5. Write `payment.cash_due_changed` to the activity log: order, amount before and after, who.

**Received money is never asked for twice:** the amount is always `owed`, which Medusa works out from
the money recorded. An old payment that Medusa cancelled cannot be captured any more (tried: 400).

**When.** One list of admin routes in `api/middlewares.ts`: confirm an edit; confirm, receive or
cancel a return; confirm or cancel a claim or exchange; add a credit line. Each takes the order's
lock (`holdOrderLock`; today only _beginning_ an edit takes it, so a capture or a booking can land in
the middle of the confirm), and `keepCashOpen` runs under that lock before the answer is sent.

- Not a subscriber: it runs later and without the lock, so staff could print a label in between.
- Not a workflow step around the core one: if our step failed, the edit would be undone but Medusa
  cannot undo the cancelled payment, the fault of #1808. So it never throws: three tries, then an
  error in the log. The order is then as today ("Check", "Mark as paid" works) and the query below
  finds it. The same holds if the server stops in between.

**Two small fixes that belong to it**, both for money received before an edit (it stays on a payment
that is now cancelled):

- `openCod` skips cancelled payments completely, so it no longer sees the advance. Count what was
  received on them, but nothing as open.
- `cancelBlock` (`lib/order-cancel.ts`) does the same, so the customer is offered "Cancel order"
  again. The cancel itself is refused later (`cancel-guard.ts`), so no money is lost, but the button
  is wrong.

**No column, no table, no migration.** Everything uses Medusa's payment tables.

## Tried in the test shop

A trial version of steps 1 to 4 was run (not kept). There was one open payment, equal to what is owed
(none when nothing is owed), after: a return requested, cancelled, asked again and received;
everything returned; an edit after a part payment; an edit below the money received; a credit line; an
order marked as paid too low. A second run changed nothing. Not tried: claims, exchanges, two
requests at the same time, the lock. All of these become integration tests.

## Orders that already have the fault

Nothing is repaired automatically, at the release or later. First, once per shop, this **read-only**
query. It was tried in the test shop: it listed the wrong orders and no longer listed them after the
repair. It goes in `docs/runbooks/half-cancelled-orders.md`, run with that runbook's read-only `psql`
command.

```sql
with owed as (
  select o.id, o.display_id, o.created_at,
         round((s.totals->>'pending_difference')::numeric) as owed
    from "order" o
    join order_summary s on s.order_id = o.id and s.version = o.version and s.deleted_at is null
   where o.status <> 'canceled' and o.is_draft_order = false and o.deleted_at is null
), pay as (
  select opc.order_id, p.provider_id, p.amount, p.canceled_at,
         coalesce((select sum(c.amount) from capture c
                    where c.payment_id = p.id and c.deleted_at is null), 0) as got
    from order_payment_collection opc
    join payment p on p.payment_collection_id = opc.payment_collection_id and p.deleted_at is null
   where opc.deleted_at is null
), sums as (
  select order_id,
         string_agg(distinct provider_id, ', ') as paid_by,
         bool_and(provider_id in ('pp_system_default', 'pp_showroom_default')) as by_hand,
         round(sum(got)) as received,
         round(coalesce(sum(amount - got) filter (where canceled_at is null), 0)) as open
    from pay group by order_id
)
select w.display_id, w.created_at, m.paid_by, w.owed, m.open, m.received,
       (select round(sum(pc.amount)) from order_payment_collection opc
          join payment_collection pc on pc.id = opc.payment_collection_id
         where opc.order_id = w.id and opc.deleted_at is null and pc.deleted_at is null
           and pc.status = 'not_paid') as mark_as_paid_would_record,
       exists (select 1 from order_fulfillment ofl join fulfillment f on f.id = ofl.fulfillment_id
                where ofl.order_id = w.id and ofl.deleted_at is null and f.canceled_at is null
                  and f.shipped_at is not null) as parcel_left,
       exists (select 1 from order_fulfillment ofl join fulfillment f on f.id = ofl.fulfillment_id
                where ofl.order_id = w.id and ofl.deleted_at is null and f.canceled_at is null
                  and f.delivered_at is not null) as delivered
  from owed w
  join sums m on m.order_id = w.id
 where m.by_hand and greatest(w.owed, 0) <> m.open
 order by w.created_at;
```

What staff do with an order on the list:

- `mark_as_paid_would_record` = `owed`: nothing now. "Mark as paid" when the cash arrives, as today.
- It differs from `owed`: **do not** press "Mark as paid"; it would record the wrong amount.
- It is empty and `received` is above 0: the order may have been marked as paid too low. Compare with
  the cash book first.

An order that staff edit again after the release is put right by that edit. For the others, only if the
list is long or has undelivered orders: a button on the order page, "Cash to collect: ৳X", that runs
the same function for one order after staff confirm the amount (`payments.mark_paid`, activity log).

## What may stop saying "Check"

The same for the parcel label, Shipments and the "Cash on delivery" list (#499):

| Case                                                                      | After this change |
| ------------------------------------------------------------------------- | ----------------- |
| Edited, credited or partly returned **before** the parcel left            | shows the amount  |
| Edited after the parcel left, same total                                  | shows the amount  |
| Total changed **after** the parcel left (courier was told the old amount) | stays "Check"     |
| Refund while cash is due; more than one parcel that may hold the cash     | stays "Check"     |
| Courier booking or cancel without a clear answer                          | stays "Check"     |
| Orders with the old fault                                                 | stays "Check"     |

When the total went **up** after the parcel left, the order page also shows the extra amount as cash
that nobody collects. That works by itself after this change (tried: 5,000).

No code changes in the two lists: they read `openCod`. #499 keeps reading cancelled payments (needed
for the old orders). Its test for a delivered order that is then edited stays "Check"; one is added for
an order edited before it is packed. In the staff guide the example "because the order changed after it
was packed" becomes "after the parcel left".

## Tests

Integration: two edits (up, then down) and one without a money change; edit with money already
received; everything received, then an edit up; edit below the money received; return requested,
cancelled, received; claim and exchange; credit line; a showroom order; an online-paid order untouched;
confirm twice, and confirm against capture, at the same time (one open payment); the function fails
three times (edit stands, error logged); the activity log entry; the label, Shipments and #499 show the
new amount.

## To decide

1. **Showroom orders too?** Same fault, same function. Recommended: yes.
2. **Returns and credit lines in the same PR?** The issue names edits only, but the cancelled return is
   the case where staff record too little without noticing. Recommended: yes, it is the same list.
3. **The button for old orders?** Recommended: run the query first, build it only if it is needed.

Order of work: after #1808 is on `main`.
