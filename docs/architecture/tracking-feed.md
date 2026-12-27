# Tracking feed for the storefront (issue 505)

What the storefront reads for `/track-order` (guest) and the account order page. Both routes
return the same tracking object, built by `trackingView` in
`apps/backend/src/lib/order-tracking.ts`. Tests: `integration-tests/http/order-lookup.spec.ts`,
`manual-courier.spec.ts`, `src/lib/__tests__/order-tracking.unit.spec.ts`.

## Routes

| Route                                                | Who                                                         | Miss                          |
| ---------------------------------------------------- | ----------------------------------------------------------- | ----------------------------- |
| `POST /store/orders/lookup {display_id, phone}`      | Guest: order number + the mobile number given at checkout   | `404 {type: "not_found"}`     |
| `POST /store/orders/lookup {tracking_number, phone}` | Guest: a parcel's courier tracking number + the same number | `404 {type: "not_found"}`     |
| `GET /store/orders/:id/tracking`                     | The signed-in customer the order belongs to                 | `404` (also for other people) |

Guest lookup rules:

- One 404 for every miss: unknown number, wrong phone, unusable input, a draft order, an order
  older than 60 days, a cancelled parcel's tracking number (not that of a
  parcel that came back or is lost: it still finds the order), a tracking number shorter than 6
  characters. It never says which part was wrong.
- The same queries for every miss (issue 1619), so the response time does not show that a number
  belongs to this shop: the parcel is looked up by tracking number, then the phone is checked on
  a small order query (id and phone only) that also runs when no parcel matched, with an id no
  order has. The full order is read only after the phone matched.
- `display_id` accepts `12`, `"#12"`, `" 012"` and Bangla digits. `tracking_number` is matched
  as typed, in capitals or in small letters (trimmed, 6 to 64 printable ASCII characters without a
  space inside) and is only used when no usable `display_id` is sent. The phone must match in every
  case, and all spellings share one rate-limit counter.
- Staff cannot save a parcel with a tracking number the lookup would refuse: shorter than 6 or
  longer than 64 characters, or with a space or other character inside; ends are trimmed
  (`requireTrackingNumber`, and `checkLabels` for `POST /admin/fulfillments`, in
  `api/middlewares.ts`; the admin form says so), so a placeholder
  like "-" or "NA" cannot stand for many parcels. Pathao and Steadfast numbers are 8 characters
  or more. A shorter number saved before this rule still shows on its order and the order can
  still be marked delivered; it just cannot be looked up.
- Index: `IDX_technova_fulfillment_label_tracking_number` on core's `fulfillment_label`
  (`tracking_number`, rows not deleted), added by this project's own migration
  `modules/integrations/migrations/Migration20261224101619.ts` (core does not index the column).
- Limits (failed tries only, 400 and 404): 30 per IP and 5 per order number or tracking number
  in 15 minutes; 5 per phone in 24 hours. 120 requests of any kind per IP in 15 minutes.
  `429` carries `Retry-After`. Turnstile applies when it is switched on.
- `Cache-Control: no-store`.

## Response

`{ "order": { … } }`. The account answer adds `id` and has no `placed_at`, `pickup_ready_at` or
`cancel` (the account page already has the order). The guest answer carries the order id only
inside `cancel`, while the order can still be cancelled.

| Field                   | Type                 | Meaning                                                                                                                                                       |
| ----------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `display_id`            | number               | Order number                                                                                                                                                  |
| `status`                | string               | `placed`, `packed`, `ready_for_pickup`, `shipped`, `out_for_delivery`, `delivered`, `canceled`                                                                |
| `fulfilment`            | string               | `delivery` or `pickup`                                                                                                                                        |
| `placed_at`             | ISO time             | Guest only                                                                                                                                                    |
| `packed_at`             | ISO time or null     | Set by staff                                                                                                                                                  |
| `out_for_delivery_at`   | ISO time or null     | Since when a parcel is out for delivery, worked out from the parcels (`lib/parcel-status.ts`, issue 483); on a delivered order the last time staff entered it |
| `eta`                   | `YYYY-MM-DD` or null | Expected delivery day (Asia/Dhaka), set by staff                                                                                                              |
| `pickup_ready_at`       | ISO time or null     | Guest only; store pickup                                                                                                                                      |
| `delivered_at`          | ISO time or null     | Latest delivery or pickup                                                                                                                                     |
| `parcel_did_not_arrive` | boolean              | The last parcel came back or is lost, and no other one is packed yet (issue 1965)                                                                             |
| `can_cancel`            | boolean              | The customer may still cancel the order (issue 1554)                                                                                                          |
| `cancel`                | object or null       | Guest only: `{order_id, token}` for `POST /store/orders/:id/cancel` while `can_cancel`, else null                                                             |
| `shipments`             | array                | One per parcel handed to a courier, cancelled parcels left out                                                                                                |
| `returns`               | array                | Newest first: `{state, begun_at, message?}` per return to show, see below (issues 230, 1835)                                                                  |
| `exchanges`             | array                | Newest first: the accepted exchanges, see below (issue 2098)                                                                                                  |

Each entry of `returns` (`returnStates` in `lib/order-return.ts`) has the day the return was begun
and its `state`. It carries no id, item, note or reason: those are internal. A `declined` or `closed`
one also has `message` when staff wrote the customer why (plain text, at most 500 characters,
`return_notice`, issue 1835); without one the key is missing.

- `asked`: the customer's request, not decided yet.
- `accepted`: staff confirmed the return. It says nothing about a refund.
- `received`: staff received products from it, all or some.
- `refund_noted`: received, and a refund was recorded on the order after that (issue 2098). Medusa ties
  a refund to the order, not to a return, and does not know whether the money was sent.
- `finished`: staff marked their work on a received return as finished. It says nothing about a refund.
- `declined`: staff cancelled the request instead of confirming it.
- `closed`: staff cancelled the return after accepting it.

A declined or closed one is only shown while it is the newest. Returns that staff began are shown
once confirmed; their drafts, and the ones they cancelled, are not. The goods coming back in an
exchange or a claim are never shown as a return: `exchanges` has them.

Each entry of `exchanges` (`lib/order-exchange.ts`) is an exchange staff confirmed, or a claim they answer
with another product (`type`: `exchange` or `claim`); drafts and cancelled ones are left out. It has
`begun_at`, `replacement` (`quantity`), `to_return` (`quantity`, `received`), `parcels` (as `shipments`; the
ones that left, and a pickup handed over), `waiting` (units in none of them), `pickup` and `pickup_ready`.
`to_return` leaves out what staff said will never come (issue 2003): empty for a closed return, only the
received units for one finished in part.
Signed in, each product also has `item_id` and `title`. The guest answer has neither: an order number and
a phone number are not enough to read what somebody bought. A parcel with replacements only is not in
`shipments`, and does not change `status`, `out_for_delivery_at` or `delivered_at`; its `events` (issue 483)
are on its entry in `parcels`.

Signed in, an order with an exchange also has `money`: `paid` (recorded, less recorded refunds), `due` and
`to_return` (the value of products still to come back, which the order's total has but the customer does not
owe). It is null when our records are not certain: staff read "Check" for a parcel, or a delivered parcel's cash
is not recorded, or staff finished a return of which a part never came. The guest answer never has it. The invoice shows the same amounts.

Each shipment:

| Field               | Type             | Meaning                                                                                                                                                                                                                       |
| ------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `courier`           | string or null   | Courier name                                                                                                                                                                                                                  |
| `tracking_number`   | string or null   |                                                                                                                                                                                                                               |
| `tracking_url`      | string or null   | https link on the courier's site, when staff entered one or a URL pattern is set in settings                                                                                                                                  |
| `own_delivery`      | boolean          | The shop's own people bring it (issue 483): say so instead of the courier; number and link are null                                                                                                                           |
| `shipped_at`        | ISO time         |                                                                                                                                                                                                                               |
| `delivered_at`      | ISO time or null |                                                                                                                                                                                                                               |
| `courier_status`    | string or null   | Last status from the courier's API: `packed`, `handed_to_courier`, `in_transit`, `at_hub`, `out_for_delivery`, `delivered`, `failed_attempt`, `returning`, `returned`, `cancelled`. **null for a parcel booked by hand**      |
| `courier_status_at` | ISO time or null | When the courier's answer last changed                                                                                                                                                                                        |
| `events`            | array            | What the shop's own team entered (issue 483), oldest first: `{status, at, branch, note}`. `status` is `at_hub`, `out_for_delivery`, `failed_attempt` or null (only a note); `note` only when staff marked it for the customer |

`courier_status` is only filled for parcels booked through a courier API (Pathao, Steadfast),
which are off until the owner saves merchant keys; the status job asks the courier every 15
minutes. Hide the field when it is null.

## Storefront (`/track-order`)

One form: "Find your order by" Order ID or Tracking number (radio buttons), then that number and
the mobile number (`TrackOrderForm`, `parseLookup` in `apps/storefront/src/lib/orders.ts`). Under
each parcel the page shows "Courier status: In transit · updated Dec 5, 9:05 AM" when
`courier_status` is set (`courierStatusOf`, labels in `account.courierStatus` of
`messages/{en,bn}.json`); nothing extra when it is null or a status the storefront has no
wording for. Below it "Updates from our team" lists `events`, newest first, as plain text
(`ParcelEvents`, labels in `account.parcelEvent`). The account order page shows both too. Tests:
`apps/storefront/test/track-order.test.tsx`, `e2e/tests/track-order.spec.ts`.

The progress steps (Ordered, Packed, Handed to courier, Out for delivery, Delivered) are drawn
by the storefront from the times above; the feed sends no step list.

## Not in the feed

Nothing personal: no name, phone, address, email, items or amounts; no staff names or internal
notes, nor that there is one (`packed_by` stays on the order), no withdrawn events, no consignment
id or raw courier wording.

The rest of issue 505 needs data the store does not keep yet: a history of the couriers' own statuses, ETA window, rider and GPS, delivery code, proof
of delivery, failed attempt count, return state. They will be added to each shipment as
nullable fields when the data exists. Customer actions (reschedule, change address, delivery
instructions, switch to pickup) and the payment summary are not built.
