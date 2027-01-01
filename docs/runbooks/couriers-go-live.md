# Couriers: going live with a courier API

At launch staff book parcels on the courier's website and type the tracking number on the order
(manual booking). That keeps working whatever happens here. This page is for the day a courier's
merchant account exists: which keys to get, where to enter them, and what to check before real
parcels go through it. Day-to-day use and failures: [courier-api.md](courier-api.md).

Every courier is **off** until its keys are saved and its Mode is not `Off`. While it is off the
store never calls it, its callback address answers "not found", and nothing about it shows on the
order page.

## What each courier's API can do from the admin

| Courier   | Book | Status       | Callback | Cancel | Price | Areas | Test connection | Test server |
| --------- | ---- | ------------ | -------- | ------ | ----- | ----- | --------------- | ----------- |
| Steadfast | yes  | every 15 min | no       | no     | no    | no    | yes             | none        |
| Pathao | yes | every 15 min | yes | no | yes | yes | yes | sandbox |
| RedX | yes | every 15 min | yes | yes | yes | yes | yes | sandbox |
| eCourier | yes | every 15 min | no | yes | yes | yes | yes | sandbox |

"Book" is one parcel from the order page, or several at once from **Orders → Shipments**: tick
packed parcels, "Book selected" (issues 492 and 856; it uses `POST /admin/courier-bookings`, which
takes up to 50 parcels and answers with one result per parcel). "Price" and "Areas" are the button
"Courier price and areas" on the same screen. None of the two shows while no courier is on. Cash on Delivery money still unpaid goes
on the first parcel of an order that is delivered, whether it is booked here or by hand; the
others collect nothing. A service or licence packed without delivery in the same order
collects nothing. The amount is saved when the parcel leaves and the order page shows it. A courier not listed here is booked by hand.

While that money is due, a parcel is **refused** when the parcel that collects it was cancelled
(or its cancel got no clear answer), is coming back or was returned, got
no clear answer, or was booked in the other mode (sandbox or live), and when the order's total or
payment changed: the store cannot know what this parcel must collect. Did the other parcel come back,
or did the courier never take it? Say on the order page that it did not arrive: then this one collects.
Otherwise book it by hand with the right amount to collect. A packed parcel that never left the shop
is no reason to refuse: once its booking is cancelled it counts as if it was never booked. The printed label uses the same rule and then says "Check with the
office".

When a packed parcel was cancelled in the store but may still be at the courier, booking the
goods again needs "I checked the courier portal", also when the order is paid.

## Rules that hold for every courier

- **Who:** only the Owner may change the keys. Booking and cancelling need
  `orders.fulfil` at the parcel's location. Every booking, cancel and connection test is in the
  audit log with ids only: no name, phone, address or key.
- **Where:** Admin → Settings → Business & legal → Integrations. Keys are stored encrypted and
  are never shown again, logged or sent to a browser. Never put them in an env file, a ticket,
  a chat or git.
- **A booking is made once.** If the courier's answer is lost the order page refuses to book
  again until staff have looked on the courier portal (see courier-api.md).
- **Customer details** (name, mobile, delivery address, the amount to collect, what is in the
  parcel) are sent only to the courier chosen for that parcel, only when it is booked.
- **Sandbox mode:** the buttons say "(test)" ("(টেস্ট)" in Bangla). A test booking marks the
  parcel shipped like a real one, so use a test order, but the customer gets no shipped email and
  no tracking number; staff see the number on the order page.
- **A real order was booked in test mode by mistake:** the courier has no parcel, and the store shows
  the order as shipped. Nobody collects its Cash on Delivery money: the order page says how much.
  A shipped parcel cannot be cancelled or booked again here, so:
  1. **First** set the courier's Mode to `Live`, or to `Off` without live keys. Until then the store
     goes on asking the test server about this parcel, and could mark the real order delivered. It
     also keeps the next order from being booked in test mode.
  2. Do not hand out the goods on the test number. Book the parcel on the courier's own (live)
     website, with the amount the order page says is still to be collected (nothing if it is paid).
  3. Write the courier and the real tracking number in a staff note on the order.
  4. Tell the customer by phone or message: the store sends no email and shows no tracking number
     for this parcel, also later.
  5. Follow it on the courier's website. When it is delivered, mark the parcel delivered and record
     the payment on the order, as for any parcel booked by hand.
- **Status** comes from the courier's API: the store asks every 15 minutes about parcels that
  are not yet delivered, returned or cancelled. A parcel that staff closed as came back or lost is asked
  about once a day, until the courier's word is delivered, returned or cancelled, at most 30 days after
  it was sent. If the courier later says "delivered", the order's **History** gets
  `order.parcel_delivered_late`, with what the parcel was sent to collect (`cod_amount`), and Shipments shows the courier's word on that parcel. The order does
  not change: ask the courier where the parcel and its cash are, and record cash that came in under
  Orders → Cash on delivery.
  Does the order ask for no cash, or for less than the courier collected? Then record nothing and
  tell the Owner: the amount is `cod_amount` in that entry.
- **Switching between `Sandbox` and `Live`:** a parcel is asked about and cancelled only in the
  mode it was booked in. Before switching, finish the open parcels: until you switch back their
  status stands still and they are handled on the courier's website.
- **Callbacks** (where a courier has them) only make the store ask sooner. The store never takes
  a status from a callback, so nobody who learns the callback secret can change an order. The
  callback address is `https://api.<domain>/hooks/couriers/<courier>`; it answers "not found"
  until the courier is on and its callback secret is saved. Of a callback only parcel ids, the status and times are kept (never a name, phone or address), for 90 days.
- **Switch off:** set Mode to `Off` and save. Parcels already booked are no longer asked about
  until it is switched on again.

## Checklist for any courier, before real parcels

1. Enter the keys with the Mode on the courier's test server if it has one.
2. Press **Test connection** (where the table says yes): "the keys work".
3. On a test order: Fulfill items → **Book with …** ("(test)" in sandbox mode). The tracking number appears, the parcel shows
   on the courier's portal with the right name, mobile, address and amount to collect.
4. Click the button again: refused, and still one parcel on the portal.
5. Move the parcel on the courier's side (or wait): within 15 minutes the status shows beside the
   tracking number, and on the customer's Track order page (without a number in sandbox mode).
6. Delivered on the courier's side → the parcel is marked delivered and the Cash on Delivery
   reminder starts.
7. Cancel the test parcel (from the order page where the table says yes, else on the portal).
   Then book one more test parcel with the same reference (the order number, "-n" from the second
   parcel on), on the portal if the order page does not allow it: a courier that wants a new number
   for every booking refuses it. If it does, tell the lead before you go on: staff could not book
   again after a cancel.
8. Only then set Mode to `Live` with the live keys, and repeat steps 2 to 4 on one real order. The
   customer now gets the shipped email with the tracking number.
9. Book one parcel by hand as before, to see that the manual form is unchanged.

## Steadfast

- **Document:** <https://docs.google.com/document/d/e/2PACX-1vTi0sTyR353xu1AK0nR8E_WKe5onCkUXGEf8ch8uoJy9qxGfgGnboSIkNosjQ0OOdXkJhgGuAsWxnIh/pub> (API v1; read 24 Dec 2026).
- **Get from the Steadfast panel (API):** API key, Secret key.
- **Enter:** Mode `Live`, API key, Secret key.
- **No test server:** `Live` books real parcels. **Test connection** only asks Steadfast for the
  account balance, so it is safe. Do checklist step 3 with one real, small order, or cancel the
  test parcel on the portal straight away.
- **Not in Steadfast's document:** cancelling, a price, an area list (only the path of a police
  station list, without its answer) and a callback. If the Steadfast panel offers a callback
  (webhook), send the lead that page of the panel: its format is needed before it can be added.

## Pathao

- **Document:** <https://merchant.pathao.com/courier/developer-api> (read 24 Dec 2026).
- **Get from the Pathao merchant panel (Developer API):** client ID, client secret; the merchant
  login email and password; the store ID of the pickup point (Stores).
- **Enter:** Mode, Client ID, Client secret, Merchant login email, Merchant login password,
  Pathao store ID; parcel weight is optional (0.5 kg when empty).
- **Test server:** Mode `Sandbox`, with the sandbox client ID, secret and login shown on Pathao's
  Developer API page. Test parcels are never collected.
- **Test connection** asks Pathao for a new token and the store list: it proves the keys, the
  login and that the store ID belongs to the account.
- **Callback (optional):** on Pathao's Developer API page open _Webhook Integration_. Enter the
  callback address `https://api.<domain>/hooks/couriers/pathao`, type a secret of your own (16
  characters or more, never used elsewhere) and tick every order event. Pathao shows a header
  name and value its test expects in the answer. In the admin fill _Webhook secret_ (the same
  secret), _Webhook answer header name_ and _value_ (as Pathao shows them), save, then press
  Pathao's test button: every check should be green. Without these fields the callback address
  answers "not found" and status is still asked every 15 minutes.
- **Price and areas (admin API):** `GET /admin/couriers/pathao/areas` (cities), `?city_id=…`
  (zones), `?zone_id=…` (areas); `GET /admin/couriers/pathao/quote?recipient_city=…&recipient_zone=…`
  (optional `item_weight` in kg and `cod_amount` in taka).
- **Not in Pathao's document:** cancelling a parcel (do it in the Pathao panel).

## RedX

- **Document:** <https://redx.com.bd/developer-api/> (OpenAPI v1.0.0-beta; read 24 Dec 2026).
- **Get from RedX's developer page:** the API token of the environment you use (the sandbox
  and production each have their own address and token). Optional: the ID of the pickup store
  parcels are collected from (Pickup stores).
- **Enter:** Mode, API token; Pickup store ID and Parcel weight in grams are optional (RedX's
  default pickup store and 500 g when empty).
- **Test server:** Mode `Sandbox` with the sandbox token. Nothing there is real.
- **Test connection** reads the account's pickup stores: it proves the token and, when one is
  saved, the pickup store ID. A token that has expired shows as "wrong or expired": copy a new
  one from RedX's page.
- **Callback (optional):** make up a token of 24 or more letters and digits (never used
  elsewhere) and save it as _Webhook token_. On RedX's developer page, under Webhook, save the
  callback address `https://api.<domain>/hooks/couriers/redx?token=<that token>` and enable it.
  RedX's API can only send the credential in the address (its document offers no header or
  body field for it), so it is masked wherever our servers log: the API host has no access log,
  Caddy's error lines drop the query, and the shop's request log drops it for this route. It is
  still visible to Cloudflare, which carries the request. The token is not RedX's API token, and
  the callback can only make the store ask RedX about the parcel.
- **Cancel:** "Cancel with RedX" on the order page tells RedX to cancel the parcel; RedX may
  refuse once it is on its way, and the reason is shown.
- **Sent to RedX for each parcel:** name, mobile, address, the amount to collect, the parcel's
  worth at the order's prices (what RedX compensates), the weight above and the item names.
- **Price and areas (admin API):** `GET /admin/couriers/redx/areas` (all), `?post_code=…` or
  `?district_name=…`; `GET /admin/couriers/redx/quote?delivery_area_id=…&pickup_area_id=…`
  (optional `cash_collection_amount` in taka and `weight` in grams).
- **Not in RedX's document:** what its error answers look like. A refused parcel shows RedX's
  own words when it gives some, else the HTTP status.
- **Check in the sandbox before `Live`**, and send the lead the answers (HTTP status and text,
  never the token):
  1. _A bad request:_ book a test order whose address is only one or two letters. Note what
     RedX answers. The order page must show a reason and the parcel must not be on RedX's portal.
     If RedX accepts it, note that too: it does not check addresses.
  2. _The same invoice sent twice:_ with the sandbox token, send `POST /parcel` two times by hand
     (for example with curl) with the same `merchant_invoice_id`. Note whether the second is
     refused, and with which status, or makes a second parcel. If it makes a second one, RedX does
     not protect against double booking: after "no clear answer" always look on the portal first.
  3. _Without `delivery_area_id`:_ the store does not send RedX's area number, because the shop's
     address does not hold it. Book a normal test order and check that RedX accepts it and puts
     the parcel in the right area. If it refuses, or the area is empty or wrong, keep RedX `Off`
     and tell the lead: the area must then be asked for on the order page.

## eCourier

- **Document:** <https://ecourier.com.bd/wp-content/uploads/eCourier_Merchant_API_Document_General_v5.1.pdf>
  (Merchant API v5.1, dated 16 Aug 2021; read 24 Dec 2026). It is the one eCourier's own
  site offers: ask eCourier whether a newer one exists when the keys arrive.
- **Get from eCourier:** API key, API secret and User ID (the login ID), for the staging server
  and for the live one, and the code of the package (delivery plan) parcels are booked under
  (like `#2505`).
- **Enter:** Mode, API key, API secret, User ID, Package code.
- **Test server:** Mode `Sandbox` (eCourier's staging server) with the staging keys.
- **Test connection** reads the account's package list: it proves the keys and that the package
  code is one of the account's.
- **Booking needs the destination in eCourier's names.** The shop's address has no thana or post
  code, and eCourier refuses a parcel without city, thana, area and post code spelled as in its
  own lists. The order page shows these four fields when eCourier is chosen; "Book with
  eCourier" stays off until all are filled. The lists: `GET /admin/couriers/ecourier/areas`
  (cities), `?city=…` (thanas), `?city=…&thana=…` (post codes), `?postcode=…` (areas).
- **Only parcels with an amount to collect.** The store books with payment method `COD`, and the
  document refuses a price of 0 for `BOD` and `COD`. It also lists `POS`, `MPAY` (mobile payment)
  and `CCRD` (card payment) without saying when that money is collected, so the store does not
  use them. A parcel that is already paid is booked in the eCourier panel and its tracking number
  typed by hand.
- **The amount to collect is our reading.** The store sends it as `product_price`. The document
  calls that field only "Your Product Price" and never says it is what the customer pays.
- **Long addresses.** The document allows at most 40 characters in `recipient_address`. The store
  sends up to 250, because a cut address would send the parcel to the wrong place.
- **A parcel sent twice is refused by eCourier** ("Duplicate product id and mobile supplied"):
  the order number is sent as the product ID.
- **Cancel:** "Cancel with eCourier" works only while the parcel is still "Initiated" at
  eCourier; after pickup eCourier refuses and the reason is shown.
- **Price (admin API):** `GET /admin/couriers/ecourier/quote` gives the charge of the saved
  package (`?package_code=…` for another). The document names no collection fee.
- **Not in eCourier's document:** a callback (status is asked every 15 minutes), and the
  wording of statuses after a failed delivery, a return or a cancel: such a parcel keeps its last
  status on the tracking page and shows eCourier's own wording to staff.
- **Check in the sandbox before `Live`**, and send the lead what you see (never the keys):
  1. _A long address:_ book a test order whose full address is well over 40 characters. Is it
     accepted, and does the eCourier panel show the whole address? If it is refused or cut, keep
     eCourier `Off`.
  2. _The amount:_ in the eCourier panel, the amount to collect from the customer must be the
     order's unpaid Cash on Delivery money, not the price of the products and not with the
     delivery charge added again. If it differs, keep eCourier `Off`.
  3. _The wording of statuses:_ ask eCourier to move test parcels to a failed delivery and to a
     return, and cancel one. Note the exact wording of each: the store does not know these words
     yet. Until they are added a parcel that comes back does not show as returned, so the store
     cannot stop a second parcel of that order from being booked with nothing to collect.

## Couriers without an API connector

| Courier   | Why                                                              | What is needed                                                       |
| --------- | ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| Paperfly  | Its merchant API document is not published (checked 24 Dec 2026) | The API document from the Paperfly merchant panel or account manager |
| Sundarban | No connector was asked for; its API was not looked into | Booked by hand |

Code: `apps/backend/src/lib/courier-api/` (one file per courier, `provider.ts` is the shared
interface), callbacks `apps/backend/src/api/hooks/couriers/[courier]/route.ts`.
