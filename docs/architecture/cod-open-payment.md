# Cash orders after an edit or a return: one correct open amount (#1845)

Status: approved and built (#1845). Medusa 2.23.1. The states below were read from a test shop on 24 Dec 2026
(test orders: 2 × ৳5,000 + ৳80 delivery = ৳10,080), not only from Medusa's source.

## The problem

A cash on delivery (or showroom) order has one **open payment**: authorised, not captured. Every
amount we show for collecting cash is read from it. Medusa keeps two numbers for "still to pay",
and only the first one is always right:

- **owed**: `order.summary.pending_difference`, from the order's items, credits and money received;
- **open**: the open payments, less what was already captured on them.

`openCod` in `apps/backend/src/lib/courier-api/booking.ts` answers "not certain" (screens: "Check")
when the two differ. That is right, but Medusa itself makes them differ:

| What staff do                                                      | Owed after        | What Medusa stores                                                                             |
| ------------------------------------------------------------------ | ----------------- | ---------------------------------------------------------------------------------------------- |
| Placed                                                             | 10,080            | collection `authorized` with an open payment of 10,080                                         |
| Edit confirmed (more, less, or **no money change**)                | new total         | old payment cancelled; new collection `not_paid`, right amount, **no payment in it**           |
| Second edit                                                        | new total         | the same `not_paid` collection, amount updated                                                 |
| Edit begun, then dropped                                           | 10,080            | nothing changed                                                                                |
| Return asked for, not accepted (all a customer's own request does) | 10,080            | nothing changed                                                                                |
| Return **accepted** (staff confirm the request)                    | 10,080, see below | as an edit: already now, a new collection of **5,080**                                         |
| Return received                                                    | 5,080             | no further change                                                                              |
| Accepted return **cancelled**                                      | 10,080            | collection still says **5,080**: "Mark as paid" then records 5,080 and the order shows as paid |
| All returned, nothing owed (no delivery charge)                    | 0                 | payment of 5,000 still open                                                                    |
| Credit line of 500                                                 | 9,580             | payment of 10,080 still open                                                                   |
| 1,000 received, then an edit up to 15,080                          | 14,080            | old payment cancelled, but its 1,000 stays on it; new collection `not_paid` 14,080             |
| 6,000 received, then an edit down to 5,080                         | −920              | open payment not touched (4,080 still open); staff refund the 920 as today                     |
| Order cancelled                                                    | not used          | payments and collections cancelled: right, nothing to change                                   |

**Two values for owed.** Medusa's stored balance, which all our screens and the query below read, takes
an accepted return off when the goods are received. When `total` is read with it, as Medusa's order page
and its payment workflow do, Medusa takes it off at the acceptance. This design uses the stored one.

Claims and exchanges call the same Medusa workflow when they are confirmed (tried).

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

## The rule

The open payment is **what is owed, or the cash a parcel already left to collect if that is more**:
`max(owed, cash out)`. Cash that was collected is recorded in full. What goes back to the customer is
a refund that staff approve; nothing here refunds or records money by itself.

**a) Delivered, cash not recorded, then a return.** A customer's own request changes neither the
owed amount nor the payment. When staff accept it and later receive the goods, owed goes from 10,080 to
5,080, but the open payment stays 10,080. "Cash received" records 10,080, the order then shows −5,000,
and staff refund that. "Mark as paid" is not offered, because no collection waits without a payment. The
lists show 10,080 until the goods are received, then "Check", as owed and open differ: never 5,080.

**b) Accepted after the parcel left, before delivery:** the same. The courier was told 10,080.

**Total up after the parcel left** (owed 15,080, courier collects 10,080): one open payment of 15,080.
"Cash received" on the order page records the 10,080 first and then asks for the other 5,000. Medusa's
own "Capture" asks for all 15,080: refused (409) with a text that names the right button. Any other
amount is refused too.

**Total down after the parcel left** (10,080 open, 5,080 owed; goods came back, or a credit line.
Medusa refuses an edit below what is packed): the courier was told 10,080, but whoever
is at the door, above all our own people, may collect the new 5,080. Our records cannot know, so staff
say which of the two the customer paid: `POST /admin/orders/:id/cash-collected` (`payments.mark_paid`), under the
order's lock, once. All 10,080: the order then shows −5,000 and the Owner refunds it. Only 5,080: the
open payment is first replaced by one of 5,080, so no rest stays open, and nothing is refunded. When
nothing is owed any more, that second amount is 0: the customer paid nothing. Until then the lists say
"Check".

Missing courier money could be hidden this way, so it stays visible. The activity log has who, the
amount that was to be collected, what is owed and what the customer paid: `payment.cash_choice`, written
before the money is recorded, and `payment.cash_received` after it. Every order where the customer paid
less than was to be collected also stays on the "Cash on delivery" page, in a list of its own, with both
amounts, who and when: `metadata.paid_less` on the session of the closed payment, which the Store API
never returns.

**More of it comes in later** (#1965): `POST /admin/orders/:id/late-cash {payment_id, amount, missing, recorded}`
(`payments.mark_paid`), under the order's lock (`lib/late-cash.ts`). `payment_id` is the closed payment.
The money becomes a payment of its own, in a new collection; its session says which closed payment it
belongs to (`metadata.late_for`), and what came in later is the sum of these. Never more than is
missing. `missing` and `recorded` (all the order's cash) are what the page showed: on a repeat, or when
one of them changed, also through "Cash received", 409 `cash_changed` and nothing is recorded. An error
before the money is saved closes the new payment and its collection; one left open by a server stop is closed by the next try.
The log has `payment.late_cash_received`. The order can be overpaid afterwards; the Owner decides.

While another parcel with cash is still on its way, staff cannot choose yet. When it came back or is lost,
staff say so on the order page first (issue 1965, `lib/parcel-not-arrived.ts`): the parcel is closed and
holds no cash any more, and the money of the delivered parcels can be recorded. Is that recorded already,
then only what is owed stays open, and nothing when nothing is owed (#2100). The Owner (`refunds.create`) can also choose in
spite of it (`parcel_lost`), after a warning and with `parcel_not_delivered` in the log.

**The delivery charge is given up** (#1942). All goods came back, the customer paid nothing, and only
the delivery charge is still owed: `POST /admin/orders/:id/give-up-delivery {amount, note}`, for the
Owner only, under the order's lock. The server works the amount out again (`deliveryToGiveUp`) and saves
nothing when it is another one. It writes `payment.delivery_given_up` (what was to be collected, the
amount, the note), adds a credit line of exactly what is owed (the page and the log show whole taka;
`reference` `delivery_given_up`, which the Store API
never returns), and closes the open payment as "paid nothing" does, with the amount and the note in
`metadata.paid_less`. If the server stops after the credit line, the order owes nothing, and "Paid
nothing: no refund" does the rest, also the amount (from the credit line) and the note (from the log). Not a general way to lower an order. Money that comes in later
(#1965) is recorded as usual; the charge stays given up, so the order is then overpaid; the list says so (`overpaid`), and the Owner decides.

**An accepted exchange or claim** (#2072): Medusa puts the new product on its balance at once and takes
the old one off only when it arrives. The goods still on their way count as given back everywhere here
(`balanceOf` in `lib/courier-api/booking.ts`: price after the discount of the order's present version × units still to come, on lines of an
exchange's or claim's return that is `requested` or `partially_received`). So an equal price opens no
payment and closes the collection Medusa left waiting, and a dearer product opens the difference. When the
goods arrive nothing changes. A plain return keeps the rule above. The next parcel collects the difference
once the cash of the delivered one is recorded (`deliveredCash` is 0), also when it is the same amount, when
staff said that the customer paid less, or when online money was counted instead (`withCashAnswers`). Before
that it says "Check", or nothing to collect when all that is open is the first parcel's cash.

**Money for a parcel that is still to come** (#2100). While something of the order is still to be
delivered, packed or not, the delivered parcels brought in what they were sent out to collect
(`deliveredCash` in `lib/courier-api/booking.ts`: their saved amounts, less what was recorded since, in the
order of time). Only that much is recorded as "Cash received". The rest, such as the difference for a
dearer replacement, is not there yet (`isToCome` in `lib/cash-advance.ts`, one rule for all of these): the
order page says so without a button, the cash list does not show it, and "Cash received" and Medusa's own
buttons are refused (409 `not_delivered`, with what to do instead). It is the same when only a parcel
without cash is delivered. What if the customer paid it already?

- The parcel has not left: "Record an advance" works, as before a first delivery. The label then shows
  what is left.
- It is booked by API or on its way (`cashOnItsWay`): no advance any more. Staff read that they call the
  courier, and record the money with "Cash received" after that delivery.

When no amount was saved for a delivered parcel, the open payment still knows it (`cash_out` 0: all of the
cash was recorded before the change). An order paid at the showroom counter keeps its button. Not covered:
the cash of the first parcel is not recorded, a dearer exchange is accepted, and then the total goes down. The
lower of the two amounts that staff can choose then also has the difference in it (#2291, with cash in more
than one parcel). A parcel that is coming back brought nothing either (`stillToDeliver`); the cash list says
"Check" for it, also when its amount is the same as that of the delivered parcel. One whose booking was
cancelled while it was in the shop (`inShop`) counts as never booked: the cash list shows the order only while
the delivered parcel's cash is not recorded. Booked again without an answer, it counts as possibly on its way.

**The total goes down while that parcel is out** (2,000 open, 1,500 owed), and it then brings nothing. Neither
amount can be recorded: "Cash received" refuses both (409 `not_delivered`). While the parcel is on its way only
the Owner can choose (`parcel_lost`, as above). The open payment becomes what is owed, or is closed when that is
0, when staff close the parcel as came back or lost, and when its booking is cancelled with the button here
(`openWhatNextParcelCollects`). While the courier says "returning" it is not lowered by itself: the courier may
still deliver the parcel with the amount of before. Another change of the order does lower it then. The order
page already shows what the next parcel collects. When it stays too high
(an error, or an online payment without a result), the change before it stands and the log
gets `[jobs] ALERT cash payment not lowered after a parcel was closed or cancelled: ids=<order>`.

**A lost parcel that is delivered after all.** Its old amount is not open any more: with nothing owed its cash
cannot be recorded, and with less owed only that much. Staff record nothing and tell the Owner. The old amount
is in the activity log: `before.open` of `payment.cash_due_changed`.

**What the server knows.** "Cash out" is the open amount just before the change, if a parcel left, was
handed over, or may be at a courier (a booking without an answer counts). Not if it was sent out with
nothing to collect, is coming back, or was a test booking, nor a part without delivery (a service) in an
order with something to deliver (`canHoldCash`). It is saved on the new payment's session
(`metadata.cash_out`), so a second change still knows it; what is recorded later is taken off. Next to
it are the parcels that are out with it, what each was sent to collect and its booking (`cash_out_parcels`). The
amount counts only while exactly these are out (`lib/cash-out.ts`):

- Another parcel with cash left later: how the cash is split is not known, so all that is open stays
  open. "Cash received" records the first parcel's amount; the rest only when the other one is
  delivered (see "Money for a parcel that is still to come").
- Its parcel was cancelled, is coming back, or was booked or sent again: the saved amount does not
  count any more, and after a delivery "Cash received" records everything that is open, unless that is for a
  parcel still to come.

A booking that was cancelled at the courier before the parcel left by hand says nothing about its cash
(`carriedBy`): when that parcel is marked as shipped, the amount that is right then is saved in its place.

If the records do not say (an order with the old fault, whose parcel has no saved amount), nothing is
changed and it stays "Check".

## The change

`lib/cash-payment.ts`, used by the repair of #1808 too (`closeSession`, `openByHand`).
`keepCashOpenAfter` runs after `holdOrderLock` on these admin routes: confirm an edit; confirm, receive
or cancel a return; confirm or cancel a claim or exchange; add a credit line. It reads the money before
Medusa's handler, and puts it right after it, before the answer is sent:

1. Read the order again. Stop if it is cancelled or a draft, if it is no order paid by hand (see
   "Beside an online payment"), or while an online payment has no result. The payment of another method
   is never touched.
2. One open payment of the right amount already, or none when nothing is due: stop. So running it twice
   changes nothing.
3. Else open one payment for the right amount in the collection that Medusa left waiting, or in a new
   one, and then close what was open before (money received on it stays on it). In this order a failure
   never leaves the order without both. When staff's choice of the lower amount fails three times, the
   new one is closed again, the log gets `[jobs] ALERT cash payment not replaced: ids=<order>`, and staff
   can choose again.
4. When the open amount changed, also by an advance: `payment.cash_due_changed` in the activity log, with
   owed and open before and after, and who. `failed`: the change was not finished, and two payments may be
   open.

**Recorded once.** Medusa saves the money on the payment first and then in the order's own balance.
`lib/capture-cash.ts` keeps the two equal, under the order's lock: before cash is recorded and again after
it, a capture by hand that the balance does not have yet is added there. So an error between the two is
put right in the same press, or else at the next one or at the next change of the order
(`payment.balance_corrected` in the activity log); until then the parcel says "Check" and the log has
`[jobs] ALERT recorded cash not in the order's balance: ids=<order>`. This covers an advance, "Cash
received", the "Cash on delivery" page, and Medusa's "Capture" and "Mark as paid". Only a single, last
missing capture is added. Any other may be the same money twice, so people look first
(`docs/runbooks/half-cancelled-orders.md`, section 6): until then nothing is recorded (`look_first`).

An advance and "Cash received" also send the open amount that the page showed. When that is not what is
open now, nothing is recorded (`cash_changed`), so a second press changes nothing. Medusa's own "Capture"
records only all that is open on the payment, never a part of it.

The lock is new on these routes: before, only _beginning_ a change took it, so a capture or a parcel
marked shipped could land in the middle of the confirm.

- Not a subscriber: it runs later and without the lock, so staff could print a label in between.
- Not a workflow step around the core one: if our step failed, the change would be undone but Medusa
  cannot undo the cancelled payment, the fault of #1808. For the same reason it also runs when Medusa's
  handler refuses or fails.

**c) When it fails.** It never throws. After three tries the change stands, the order shows "Check", and
the log gets `[jobs] ALERT cash payment not opened after an order change: ids=<order>`. The script
`log-alerts.sh` emails that line to the owner as it is today, also from an older release of the script.
An advance writes the same alert, but after one try, and it answers with an error.
The next edit puts the order right, and the query below finds it. A server that stops in the middle
writes no line: only the query finds that one.

**Two small fixes that belong to it**, both for money received before an edit (it stays on a payment
that is then cancelled): `openCod` counts it as an advance again, and `cancelBlock` no longer offers the
customer "Cancel order".

**No column, no table, no migration.**

## Known limits

- A parcel sent by hand that comes back has no "returned" state here. If its order was changed after it
  left, its open payment stays at the old amount and the order at "Check"; the order page does not ask
  for the cash, as it was not delivered. A parcel booked by API has that state.
- A courier booking by API uses its own lock while it asks the courier. A booking in the same second as
  the change may tell the courier the old amount; that amount is saved with the parcel, so the lists say
  "Check".
- A parcel that was cancelled here while its courier booking is still live (Pathao and Steadfast cannot be
  cancelled from here) may still be at the courier with its cash. When the total went down, the open amount
  stays too high and "Cash received" is refused for everyone, until the booking is cancelled at the courier and
  the shop knows it, or the next parcel is delivered.

## Orders that already have the fault

Nothing is repaired automatically, at the release or later. First, once per shop, this **read-only**
query. It was tried in the test shop: it listed the wrong orders and no longer listed them after the
repair. It is run with the read-only `psql` command of `docs/runbooks/half-cancelled-orders.md`.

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
       (select sum((f.metadata->>'cod_amount')::numeric) from order_fulfillment ofl
          join fulfillment f on f.id = ofl.fulfillment_id
         where ofl.order_id = w.id and ofl.deleted_at is null and f.canceled_at is null
           and f.shipped_at is not null) as parcels_sent_to_collect,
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

- `parcels_sent_to_collect` is there and differs from `owed`: the courier collected another amount than
  the order now says. **Do not** press "Mark as paid"; ask the lead. After the release, a line whose
  `open` equals `parcels_sent_to_collect` is right as it is (see the rule): "Cash received" records it.
- `mark_as_paid_would_record` is empty, `received` is 0 and `open` is above `owed`: a credit line. Collect
  `owed`, do not record the payment yet, and ask the lead.
- `mark_as_paid_would_record` = `owed`: nothing now. "Mark as paid" when the cash arrives, as today.
- `mark_as_paid_would_record` differs from `owed`: **do not** press it; it would record the wrong amount.
- It is empty, `open` is 0 and `received` is above 0: the order may have been marked as paid too low.
  Compare with the cash book first.

Not listed: orders paid online or in two ways, and orders without any payment row.

Run the same query once per shop after the release with #2100 too: an order whose parcel was closed before it
can still have more open than it owes. What puts an order right:

- a later confirmed change of its total, or an advance that the customer really paid;
- otherwise send the next parcel by hand, and after its delivery choose the lower amount, if that is what the
  customer paid.

Never record an advance only to repair an order: that is money nobody paid. There is no button for it.

## Orders sent out with 0 by mistake

Before #2420 a replacement that was to collect the same amount as the first parcel got 0 on its label and in its
courier booking, although the cash of the first one was recorded. Run this **read-only** query once per shop after
the release, with the same `psql` command.

```sql
with parcel as (
select ofl.order_id, f.id, f.shipped_at, f.delivered_at,
       least(f.shipped_at, f.delivered_at) as left_at,
       (f.metadata->>'cod_amount')::numeric as sent
  from order_fulfillment ofl
  join fulfillment f on f.id = ofl.fulfillment_id and f.deleted_at is null
 where ofl.deleted_at is null and f.canceled_at is null
   and jsonb_typeof(f.metadata->'cod_amount') = 'number'
   and (f.shipped_at is not null or f.delivered_at is not null)
), cash as (
select opc.order_id, p.id, p.amount, p.canceled_at, p.captured_at
  from order_payment_collection opc
  join payment p on p.payment_collection_id = opc.payment_collection_id and p.deleted_at is null
 where opc.deleted_at is null and p.provider_id = 'pp_system_default'
), short as (
select c.order_id, (ps.metadata->'paid_less'->>'at')::timestamptz as at,
       (ps.metadata->'paid_less'->>'to_collect')::numeric - (ps.metadata->'paid_less'->>'paid')::numeric as amount
  from cash c join payment p on p.id = c.id join payment_session ps on ps.id = p.payment_session_id
 where ps.metadata ? 'paid_less'
), got as (
select c.order_id, c.id as payment_id, k.amount, k.created_at
  from cash c join capture k on k.payment_id = c.id and k.deleted_at is null
)
select o.display_id, first.sent as first_parcel_brought, zero.left_at as sent_with_0_at,
     zero.delivered_at as zero_delivered_at,
     (select coalesce(round(sum(c.amount - coalesce((select sum(g.amount) from got g where g.payment_id = c.id), 0))), 0)
        from cash c where c.order_id = o.id and c.canceled_at is null and c.captured_at is null) as still_open,
     (select coalesce(round(sum(g.amount)), 0) from got g
       where g.order_id = o.id and g.created_at >= zero.left_at) as recorded_after_it_left
from "order" o
join parcel zero on zero.order_id = o.id and zero.sent = 0
join parcel first on first.order_id = o.id and first.sent > 0
     and first.delivered_at is not null and first.delivered_at <= zero.left_at
 where o.status <> 'canceled' and o.is_draft_order = false and o.deleted_at is null
 and (select coalesce(sum(g.amount), 0) from got g
       where g.order_id = o.id and g.created_at >= first.left_at and g.created_at < zero.left_at)
   + (select coalesce(sum(s.amount), 0) from short s
       where s.order_id = o.id and s.at >= first.left_at and s.at < zero.left_at) >= first.sent
 and (exists (select 1 from cash c where c.order_id = o.id and c.canceled_at is null and c.captured_at is null)
      or exists (select 1 from got g where g.order_id = o.id and g.created_at >= zero.left_at))
 order by zero.left_at;
```

Each row is a candidate to check, not proof: a parcel can also have left with 0 for a good reason.

- `still_open` above 0: nobody recorded this amount yet, and it can still be recorded wrongly. Ask whether the
  customer paid it. If not, record nothing and ask the Owner how to collect it.
- `recorded_after_it_left` above 0: something was recorded after the parcel with 0 had left. Check in the cash
  book whether that money really came in, or is the first parcel's cash a second time.

Not found by it: a first parcel without a saved amount, online money that was counted instead of the cash, and
parcels that are still in the shop with an old label that says 0 (the staff guide says to print those again).

Since #2420 such an order is at "Check" in the cash list and the batch does not record it; "Cash received" on
the order page still does, when staff know that the money came in. The order page also says in red that no parcel
collects this amount (`uncollectedCod`, #2433).

## Cash orders marked as paid before the delivery

Before #1921 Medusa's own buttons ("Capture payment", "Mark as paid") could mark a cash on delivery
order as paid before anything was delivered. Such an order is on no cash list, and its parcel is sent out
to collect nothing. Now the server refuses both buttons until the delivery, and staff record only an
advance on purpose ("Record an advance" on the order page, in the activity log as
`payment.advance_received`).

Once the parcel is out with the cash, no advance is possible: the refusal then says what to do instead.

### Beside an online payment

One rule, `readCash` in `lib/cash-payment.ts`, for edits, the refusal, the advance and "Cash received"
(#2094, #2074): an order that **ever had a cash on delivery payment**, also a cancelled one, is a cash
order, whatever online payment stands beside it. Its open cash payment is what the order still owes after
all money received, online money included. The online payment is never touched, and money is recorded only
when staff record it. A **showroom order** with online money beside it follows the same rule.

The open payment is made exactly that at an edit, at an advance, when online money arrives
(`payment.captured`) and at the delivery (`delivery.created`), under the order's lock
(`subscribers/open-cash-beside-online.ts`). What an online payment that was given up left to be paid is
closed then; the activity log has both (`payment.cash_due_changed`, `closed`).

Example: 10,080 in cash, then 2,000 is received online: 8,080 is open, and the label shows it. When the
parcel already left with 10,080 to collect, that stays open, and after the delivery staff say what the
customer paid ("Total down after the parcel left").

Once that is answered, the cash of the parcels delivered until then is **settled** (`settledAt`): a later
change opens only what is owed now, never what those parcels once left to collect. The mark is on the closed
cash payment's session: `paid_less`, or `cash_settled_at` when an online payment was counted for the order
instead (`lib/payments/count-for-order.ts`). A parcel with cash that is still on its way counts as before.

A collection that also holds another payment with money keeps its status when the cash payment in it closes.

**While the online money may still arrive** (a payment that was started and has no result, one that is
approved but not received, or one that was paid with another amount) nobody knows how much cash is due.
The parcel says "Check" (`otherMoneyUnsure` in `lib/courier-api/booking.ts`), no cash payment is opened,
and an advance is refused. After a refund of online money the parcel says "Check" and an advance is
refused too, but the open cash payment stays: it is not certain whether the customer owes that money.

Medusa's "Mark as paid" records what its collection says, so it is refused unless that is exactly what is
owed and nothing else is open. Staff then use the button on the order's card ("Cash received", or
"Payment received" for a showroom order).

Medusa's "Mark as paid" writes a cash on delivery payment. So an order paid online becomes a cash order
when staff once used that button for an extra amount. Example: 5,080 paid online, an edit adds 5,000,
staff press "Mark as paid" for it. A later edit adds another 5,000: that is now open as cash, and the
courier collects it.

This **read-only** query lists the orders with money recorded before the delivery that is not such an
advance. Nothing is changed by itself.

```sql
with delivered as (
  select ofl.order_id, min(f.delivered_at) as at
    from order_fulfillment ofl
    join fulfillment f on f.id = ofl.fulfillment_id
   where ofl.deleted_at is null and f.canceled_at is null and f.delivered_at is not null
   group by ofl.order_id
), early as (
  select opc.order_id, p.id as payment_id, c.amount, c.created_at, c.created_by
    from capture c
    join payment p on p.id = c.payment_id and p.deleted_at is null
    join order_payment_collection opc
      on opc.payment_collection_id = p.payment_collection_id and opc.deleted_at is null
    left join delivered d on d.order_id = opc.order_id
   where c.deleted_at is null and p.provider_id = 'pp_system_default'
     and (d.at is null or c.created_at < d.at)
     and not exists (
       select 1 from audit_entry a
        where a.action = 'payment.advance_received' and a.entity_id = opc.order_id
          and (a.after->>'advance')::numeric = round(c.amount))
)
select o.display_id, o.created_at, d.at as delivered_at,
       round(sum(e.amount)) as recorded_early, min(e.created_at) as recorded_at,
       string_agg(distinct u.email, ', ') as recorded_by,
       (select coalesce(round(sum(r.amount)), 0) from refund r
         where r.deleted_at is null and r.payment_id in (
           select e2.payment_id from early e2 where e2.order_id = o.id)) as refunded
  from early e
  join "order" o on o.id = e.order_id
  left join delivered d on d.order_id = o.id
  left join "user" u on u.id = e.created_by
 where o.status <> 'canceled' and o.deleted_at is null
 group by o.id, o.display_id, o.created_at, d.at
 order by o.created_at;
```

For each order the Owner compares `recorded_early` with the cash book:

- The customer really paid before the delivery: nothing to do.
- Nobody paid yet: the courier is not told to collect anything. **Do not send the parcel**; ask the lead.
  If it was already delivered, ask the courier what was collected.
- An order that staff made themselves (a phone or showroom order from a draft) is listed too when it was
  marked as paid: the shop does not know how those are paid (#1934).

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
