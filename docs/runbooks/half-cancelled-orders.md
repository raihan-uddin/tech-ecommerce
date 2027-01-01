# Runbook: orders left half cancelled or half refunded

**Use it when:** a cancel or refund in the admin ended with an error, and once per shop after the release that fixes it. **Read-only: these queries change nothing.** What to do with an order they list is decided per order; do not edit the tables.

While a change (edit, return, claim, exchange) was open on an order, cancelling or refunding it could fail half way. Such an order kept a refund that its own accounts do not show, or stayed open with its payment already cancelled. The admin, the customer's own cancel and the pickup-hold job now refuse first, so no new ones should appear. If a cancel is undone and the payment still cannot be opened again, the owner gets an alert email: `[jobs] ALERT order cannot be paid after an undone cancel: ids=<order>`.

Set `P`, `V` and `dc()` as in [README.md](README.md), then paste a query at the `psql` prompt:

```sh
dc exec -e PGOPTIONS="-c default_transaction_read_only=on" postgres psql -U postgres -d medusa
```

## 1. A refund the order's accounts do not show

```sql
with refunded as (
  select payment_id, sum(amount) as amount, count(*) as refunds, max(created_at) as last_refund
    from refund r where deleted_at is null
     -- money the order never counted (Order queue, "Record: I have sent this refund"): booked as 0
     and not exists (select 1 from order_transaction t where t.reference = 'refund'
                      and t.reference_id = r.id and t.amount = 0 and t.deleted_at is null)
   group by payment_id
), booked as (
  -- a cancel books a refund under the payment's id, a plain refund under its own id
  select coalesce(r.payment_id, t.reference_id) as payment_id, -sum(t.amount) as amount
    from order_transaction t
    left join refund r on r.id = t.reference_id
   where t.reference = 'refund' and t.deleted_at is null
   group by 1
)
select o.display_id, o.status, f.refunds, f.amount as refunded,
       coalesce(b.amount, 0) as in_accounts, f.last_refund
  from refunded f
  join payment p on p.id = f.payment_id
  join order_payment_collection opc
    on opc.payment_collection_id = p.payment_collection_id and opc.deleted_at is null
  join "order" o on o.id = opc.order_id
  left join booked b on b.payment_id = f.payment_id
 where f.amount <> coalesce(b.amount, 0)
 order by f.last_refund;
```

Check whether the money was really sent back (gateway panel, cash book) before anyone refunds again. `refunds` above 1 can mean the refund was tried twice.

When staff press **Refund** on such a payment again, admin first puts the earlier refund on the order and says so ("An earlier refund of … was missing on the order and has been added now"); it makes no second one (issue 2118). Nothing does that by itself. `in_accounts` above `refunded` is not repaired: call us. Neither is a missing refund on an order that an older version cancelled later: that cancel's entry stands for all refunds before it, so admin does not see the gap. Call us for that one too.

## 2. An open order whose payment is already cancelled

```sql
select o.display_id, o.created_at, p.provider_id, p.amount, p.canceled_at
  from "order" o
  join order_payment_collection opc on opc.order_id = o.id and opc.deleted_at is null
  join payment p on p.payment_collection_id = opc.payment_collection_id
 where o.status = 'pending' and o.is_draft_order = false and o.deleted_at is null
   and p.deleted_at is null and p.canceled_at is not null
   and not exists (
     select 1 from order_payment_collection opc2
       join payment p2 on p2.payment_collection_id = opc2.payment_collection_id
      where opc2.order_id = o.id and opc2.deleted_at is null
        and p2.deleted_at is null and p2.canceled_at is null)
 order by p.canceled_at;
```

An order can also be listed for a good reason: confirming a return or an edit on an unpaid order cancels its payment and asks for a new one. Look at the order's history in the admin first. If the customer had asked to cancel, call them; staff can cancel the order now that no change is open.

## 3. A cash order whose open payment is not what is owed

An edit, a return or a credit line before the release with #1845 left cash orders without an open payment, or with a wrong amount. Such an order shows "Check", and "Mark as paid" can record too little. The read-only query and what to do with each line: [cod-open-payment.md](../architecture/cod-open-payment.md#orders-that-already-have-the-fault). Also run it for an order named in an alert email line `cash payment not opened after an order change` or `cash payment not lowered after a parcel was closed or cancelled`.

## 4. A cash order marked as paid before its delivery

Before the release with #1921, staff could mark a cash on delivery order as paid with Medusa's own buttons before anything was delivered. The read-only query and what to do with each line: [cod-open-payment.md](../architecture/cod-open-payment.md#cash-orders-marked-as-paid-before-the-delivery).

## 5. Refunds that may be recorded twice

Refunds of the same amount on one payment, close together. The accounts agree, so query 1 does not show them:

```sql
select o.display_id, o.status, a.amount, a.created_at as first_refund,
       b.created_at as second_refund, s.totals ->> 'pending_difference' as customer_owes
  from refund a
  join refund b on b.payment_id = a.payment_id and b.amount = a.amount
   and (b.created_at, b.id) > (a.created_at, a.id)
   and b.created_at < a.created_at + interval '1 day'
  join payment p on p.id = a.payment_id
  join order_payment_collection opc
    on opc.payment_collection_id = p.payment_collection_id and opc.deleted_at is null
  join "order" o on o.id = opc.order_id
  left join order_summary s
    on s.order_id = o.id and s.version = o.version and s.deleted_at is null
 where a.deleted_at is null and b.deleted_at is null
   and a.status = 'succeeded' and b.status = 'succeeded'
 order by a.created_at;
```

Ask the staff member about every line: did the money go back once or twice? Three equal refunds give three lines, one per pair. A second try more than a day later is not listed. A `customer_owes` above 0 on a paid order is a strong sign of one refund recorded twice: do not collect it before you have checked. 0 does not mean that it is right: a double click also shows 0.

## 6. Recorded cash that is not in the order's balance

Cash is saved on the payment first and then in the order's balance. Before the release with "cash is recorded once", an error between the two left them different. Now the next press or change on the order puts that right when exactly one amount is missing and it is the last one; the activity log then shows `payment.balance_corrected`. Any other case is left to people. Run this **read-only** query once per shop **right after** that release, before staff record cash, and for an order named in an alert email line `recorded cash not in the order's balance`. It shows order numbers and amounts, no customer data; do not put the result on GitHub.

```sql
with cash as (
  select opc.order_id, c.id, c.amount, c.created_at
    from capture c
    join payment p on p.id = c.payment_id and p.deleted_at is null
    join order_payment_collection opc
      on opc.payment_collection_id = p.payment_collection_id and opc.deleted_at is null
   where c.deleted_at is null and p.provider_id in ('pp_system_default', 'pp_showroom_default')
)
select o.display_id, o.created_at,
       round(sum(c.amount)) as recorded_cash,
       round(coalesce(sum(t.amount), 0)) as in_balance,
       string_agg(round(c.amount) || case when t.id is null then ' (missing)' else '' end,
                  ', ' order by c.created_at) as each_time
  from cash c
  join "order" o on o.id = c.order_id and o.deleted_at is null
  left join order_transaction t
    on t.order_id = c.order_id and t.reference = 'capture' and t.reference_id = c.id
   and t.deleted_at is null
 group by o.id, o.display_id, o.created_at
having round(sum(c.amount)) <> round(coalesce(sum(t.amount), 0))
 order by o.created_at;
```

An empty list is good. For each order on it, **nobody refunds or records "the difference" before looking**:

1. Open the order and look at the activity log. Compare `each_time` with the cash book: how much did the customer really pay, and how often?
2. **The money came once, and the last amount is the missing one** (for example `10080 (missing)`): the order still asks for money that the shop has. Nobody collects it again. Run this with the order number; it adds the amount to the balance, records no new money and writes to the activity log:

   ```sh
   dc run --rm --no-deps medusa-server medusa exec ./src/scripts/book-recorded-cash.js <order number>
   ```

3. **The same amount is there twice, and the first one is missing** (for example `1000 (missing), 1000`): the customer probably paid once and it was recorded twice. The balance is right then; the payment shows too much. Nothing repairs that by itself, and no more cash can be recorded on the order until a developer has put it right. Do not refund it: no money came for it. If the parcel has not left, tell whoever brings it what the customer still owes. Send the order number to the lead.
4. **More than one amount is missing** (for example `1000 (missing), 1000 (missing)`): it may be the same money twice. The parcel says "Check", and the shop records nothing on the order. Do not send the parcel. Compare with the cash book and send the order number to the lead with what the customer really paid.
5. The cash book says something else: change nothing and ask the lead.

## 7. A delivery charge that the activity log shows as given up, but that is still owed

When the Owner gives up the delivery charge of an order that brought nothing (#1942), the activity log entry `payment.delivery_given_up` is written **first**, and then the credit line that lowers the order's total. So after an error or a stop of the server there can be an entry without a credit line: the charge is then **not** given up, and the order still owes it. This **read-only** query lists such orders. It shows order numbers, amounts and times, no customer data; do not put the result on GitHub.

```sql
select o.display_id, a.after ->> 'given_up' as in_the_log, max(a.created_at) as last_try
  from audit_entry a
  join "order" o on o.id = a.entity_id and o.deleted_at is null
 where a.action = 'payment.delivery_given_up'
   and not exists (
     select 1 from order_credit_line c
      where c.order_id = o.id and c.reference = 'delivery_given_up' and c.deleted_at is null)
 group by o.id, o.display_id, a.after ->> 'given_up'
 order by last_try;
```

An empty list is good. For an order on it, the Owner opens the order and gives up the charge again, in the same box; the log then has two entries for one credit line. If the box does not offer it any more, the order has changed since: look at its history first.

An order that **has** the credit line and still stands on the open cash list needs only **Paid nothing: no refund**. The amount and the note are filled in by themselves.
