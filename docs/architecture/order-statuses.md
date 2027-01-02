# Order statuses: Medusa to store status (#341)

The admin screens (Figma A02 Orders, B05 Order pipeline) show seven statuses. Medusa v2 has no
such field: it keeps three separate states plus returns. `getStoreStatus(order)` in
`apps/backend/src/lib/order-status.ts` works the store status out; this page is its spec and
`src/lib/__tests__/order-status.unit.spec.ts` its test. The end-to-end test that moves a real
order through every status is `integration-tests/http/order-status.spec.ts`.

## Mapping

Rules are checked top to bottom; the first that applies wins.

| #   | Store status               | When                            | Medusa fields                                                                 | What staff do to get there                                   |
| --- | -------------------------- | ------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 1   | **Cancelled**              | The order is cancelled          | `status = canceled`, or `canceled_at` set (if archived)                       | Order, Cancel (only while nothing is fulfilled or captured)  |
| 2   | **Returns**                | At least one return is open     | a return with `status` open, requested or partially_received, not cancelled   | Order, Create return                                         |
| 3   | **Delivered**              | Parcel delivered or picked up   | `fulfillment_status` delivered or partially_delivered                         | Fulfilment, Mark as delivered (courier webhook after area D) |
| 4   | **Shipped** (with courier) | Handed to the courier           | `fulfillment_status` shipped or partially_shipped                             | Fulfilment, Create shipment (courier and tracking number)    |
| 5   | **Packed**                 | Fulfilment created, not shipped | `fulfillment_status` fulfilled or partially_fulfilled                         | Order, Create fulfilment                                     |
| 6   | **Paid**                   | Money captured                  | `payment_status` captured, partially_captured, partially_refunded or refunded | Payment, Capture (mark as paid)                              |
| 7   | **New**                    | Placed; nothing else yet        | everything else, including COD `awaiting`                                     | Checkout                                                     |

Notes:

- **COD:** a COD order is New until staff capture the cash. It can be packed, shipped and
  delivered before that, and then shows Packed, Shipped or Delivered: the furthest step wins.
  Whether the cash is in is a payment question; read `payment_status` for it.
- **Paid or not** (issue 2522): Medusa says `captured` only when every payment collection is full.
  After an advance and an order edit the first collection stays partly captured for good, so the
  order stayed `partially_captured` with all its money in. `addPaid` in
  `apps/backend/src/lib/order-paid.ts` compares the recorded money with the total instead (the
  order's stored balance) whenever an order is read: in the order queue and its CSV, and in
  `GET /admin/orders` and `/admin/orders/:id`. Nothing is stored and no payment is touched, so
  older orders are right too. `paid_too_much` is what the shop holds beyond what the order costs, in
  taka, without what was refunded already; screens show it in place of "paid". An order whose money
  was all refunded is never paid. The order list's **Export** (`POST /admin/orders/export`, issue
  2524) is our route and workflow (`src/workflows/orders/export-orders.ts`): Medusa's columns, the
  same status, and "Paid too much". An order with too much money is `captured`. The file is deleted
  after 7 days: its key is on the list of `lib/private-files.ts` from before the first line is written.
- **Partial states** (partly fulfilled, shipped, delivered, captured) count as their step.
- **A cancelled parcel is not a cancelled order** (issue 2086). Staff cancel a parcel to pack it
  again; the order goes back to the step before it (Paid or New, or the step of its other
  parcels) and its lines can be packed again. Medusa's `fulfillment_status = canceled` only says
  that every parcel was cancelled. One exception for packing: when all the money went back and
  nothing is packed or sent, the queue offers no lines and its "Mark packed" is refused (409
  `order_refunded`); the order page can still pack.
- **Parcel to send** (issue 2090): the status says how far the order is, not whether work is
  left. A queue row has `to_send` when goods still have to leave although the status does not say
  so: lines to pack on an order past New and Paid (the new product of a confirmed exchange or
  claim, or the rest after a cancelled or partial parcel), or a packed parcel that was not sent on
  an order past Packed. The queue marks these rows, has a tab for them (they also stay in the tab of
  their status), and "Mark packed" takes their lines.
- A return is open until it is received or cancelled. A `partially_received` one is also over when
  every product arrived in parts (Medusa keeps the status then) or staff marked it as finished; the
  order queue checks that (`overReturns` in `apps/backend/src/lib/order-return.ts`). Launch has no refund button flow; a faulty
  product is replaced after a showroom check and a refund is given only when it cannot be replaced
  (owner policy, 18 Dec). Customers can ask for a return on the website (issue 230); staff find
  these orders in the queue's Returns tab.
- The return of an exchange or claim whose old product never comes is closed by staff
  (`/admin/returns/:id/not-coming`, issue 2003): it is then cancelled, never "received".
- Store pickup orders are never shipped: staff mark them delivered when collected (#796).

## Who uses it

- Admin order list and detail: should call `getStoreStatus` (admin extension, area D follow-up).
- Customer account pages (`apps/storefront/src/lib/orders.ts` `orderStatus`) show a shorter set
  (processing, ready for pickup, shipped, delivered, cancelled) from `status`,
  `fulfillment_status` and `metadata.pickup_ready`, with the same precedence as the backend tracking
  route (`GET /store/orders/:id/tracking`). Paid and Packed fold into "processing" for customers;
  Returns is not shown to customers at launch.
- Emails: order emails are sent on placed and shipped events, so they do not need the mapping.
- Builder "N sold" (#1439, `apps/backend/src/lib/builder/units-sold.ts`): counts units that reached
  Delivered (`delivered_quantity`, or every unit of a `completed` order), less returns received,
  on orders that are not cancelled or drafts.
