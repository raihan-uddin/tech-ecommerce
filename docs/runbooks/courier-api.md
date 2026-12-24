# Courier APIs: Pathao and Steadfast

Staff can book a parcel from the order page with one click once a courier's keys are saved.
Until then nothing changes: staff book on the courier's website and paste the tracking number
(manual booking). The manual form stays available afterwards as the fallback.

## Switch a courier on

Who: the Owner (booking parcels stays with the staff who fulfil orders). Where: Admin → Settings →
Business & legal → Integrations.

**Pathao Courier**

1. In the Pathao merchant panel open *Developer API* and copy the client ID and client secret.
   Note the store ID of the pickup point (Stores).
2. Fill the card: Mode, Client ID, Client secret, Merchant login email, Merchant login password,
   Pathao store ID. Parcel weight is optional (0.5 kg when empty).
3. Mode `Sandbox` uses Pathao's test server (use the sandbox client ID, secret and login that
   Pathao shows on its Developer API page; test parcels are never collected). Mode `Live` books
   real parcels.

**Steadfast Courier**

1. In the Steadfast panel open *API* and copy the API key and secret key.
2. Fill the card: Mode `Live`, API key, Secret key. Steadfast has no test server, so `Live` books
   real parcels.

Keys are stored encrypted and never shown again. Never put them in an env file, a ticket or git.

## Switch a courier off

Set Mode to `Off` and save. Booking by hand keeps working; parcels already booked by API are no
longer asked about until the courier is switched on again.

## What staff see

- Order page → Order handling → Courier booking: after *Fulfill items*, a **Book with Pathao**
  (or Steadfast) button. One click books the parcel, fills in the courier and tracking number,
  marks the parcel shipped and sends the shipped email. Needs `orders.fulfil`.
- If the courier refuses the parcel or does not answer, the reason is shown and nothing is
  shipped. Click again, or book on the courier's website and enter the tracking number below.
- If the courier gave **no clear answer** (timeout, server error), the parcel may have been booked
  anyway. The order page then shows the reference to look for on the courier portal and refuses
  to book again. If the parcel is there, enter its tracking number in the manual form. If it is
  not, click "I checked the courier portal: book again" (recorded in the activity log).
- "This parcel is already booked with a courier" when marking it shipped by hand: the booking went
  through but the server stopped before it marked the parcel shipped. Enter the number in the
  message as the tracking number, or click **Book** again (it does not book twice). The parcel
  keeps the courier it was booked with, whatever courier is typed.
- While a parcel is being booked, and for about two minutes after an attempt without a clear
  answer, it can be neither marked shipped by hand nor cancelled. Wait, open the order again, then
  decide.
- Every 15 minutes the store asks the courier for the status of parcels booked by API. The status
  shows beside the tracking number. A courier status the store does not know keeps the parcel's
  last status and leaves one log line, `[courier] unknown status`, with the courier, its parcel
  id and its wording: send that to the lead. "Delivered" marks the parcel delivered, which starts the Cash
  on Delivery money reminder.
- Cash on Delivery: the unpaid amount goes on the first parcel of an order that is delivered; the
  others collect nothing. Something packed without delivery (a service, a licence) never
  collects it: an order with nothing to deliver says "Check". If the parcel that collects it was cancelled, returned or got no
  clear answer while money is due, the store refuses and asks you to book by hand with the right
  amount.
- In sandbox mode the buttons say "(test)" and the customer gets no email or tracking number.

## Limits (for now)

- What each courier's API can do from the admin (cancel, price, areas, callback, test
  connection) is in the table in [couriers-go-live.md](couriers-go-live.md). Where a courier has
  no callback, status is asked every 15 minutes.
- Partial deliveries, returns and Steadfast's "approval pending" statuses are shown as the
  courier reports them; staff handle them by hand.

## Tracking numbers a customer cannot look up

Track order finds a parcel by a number of 6 to 64 English letters, digits and signs, without
spaces, on an order of the last 60 days; capital or small letters do not matter. The admin refuses
any other number **typed by hand**. A parcel booked through a courier's API skips that check: its
number is saved as the courier gave it. This read-only query lists parcels with another number (`dc`: [README.md](README.md)):

```sh
dc exec -T postgres psql -U postgres -d medusa -c "
  select o.display_id as order_no, l.tracking_number, l.created_at::date as saved
    from fulfillment_label l
    join fulfillment f on f.id = l.fulfillment_id and f.canceled_at is null
    join order_fulfillment k on k.fulfillment_id = f.id and k.deleted_at is null
    join \"order\" o on o.id = k.order_id
   where l.deleted_at is null and o.created_at > now() - interval '60 days'
     and not (l.tracking_number collate \"C\" ~ '^[\x21-\x7e]{6,64}\$')
   order by o.display_id"
```

An empty list is good. A listed customer can still use the order number and the mobile number.

## API documents used

- Pathao: <https://merchant.pathao.com/courier/developer-api>
- Steadfast: <https://docs.google.com/document/d/e/2PACX-1vTi0sTyR353xu1AK0nR8E_WKe5onCkUXGEf8ch8uoJy9qxGfgGnboSIkNosjQ0OOdXkJhgGuAsWxnIh/pub>

Code: `apps/backend/src/lib/courier-api/`, job `apps/backend/src/jobs/courier-status.ts`.
