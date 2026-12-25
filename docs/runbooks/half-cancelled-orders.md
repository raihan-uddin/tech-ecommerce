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

An edit, a return or a credit line before the release with #1845 left cash orders without an open payment, or with a wrong amount. Such an order shows "Check", and "Mark as paid" can record too little. The read-only query and what to do with each line: [cod-open-payment.md](../architecture/cod-open-payment.md#orders-that-already-have-the-fault). Also run it for an order named in an alert email line `cash payment not opened after an order change`.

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
