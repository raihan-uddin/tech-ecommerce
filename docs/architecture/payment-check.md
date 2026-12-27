# Payment check job (issue 521)

**Status:** built (issue 521): `lib/payments/payment-checks.ts` (the table), `lib/payments/check-payments.ts` (the job), `lib/payments/staff-notes.ts` (the staff list), `jobs/payment-check.ts` and `jobs/payment-check-daily.ts`. It must be live before the first payment gateway is switched on, together with the repair of #2119.

A shopper can pay on a gateway's page while the shop never hears of it. This job asks the gateway about every payment that was started, places the order when the payment arrived and the order is missing, and tells staff about everything it cannot settle.

## Rules

- The job only asks. It never takes money, and never refunds or cancels anything. Staff decide on every refund.
- An unclear answer never counts as "not paid". Staff see it.
- An order is placed by the job in the first 24 hours after the payment was started, and only when the cart's total equals the amount the gateway confirmed. Otherwise staff are told and call the customer.
- A payment that arrives for an order already paid another way goes to staff. Nothing happens by itself.
- The job never makes a second order for a shopper who has ordered since. After an unclear payment the shop lets the shopper go on with a new cart (#1887), so the old payment may turn out paid when the new order is there. The same shopper is the same customer, or the same phone or email. Staff get the case and decide. **SSLCOMMERZ's notification follows the same rule**: when it arrives after the shopper has ordered again, it places no order either.
- Once staff were told about a payment, the job never touches it again.

## What happens today

There is no order and no reserved stock before the payment: an open payment is a payment session on a cart. So an unpaid payment needs no clean-up; the job stops asking and the cart stays the customer's.

A payment is settled today when the shopper returns or presses "Check again", when SSLCOMMERZ's notification arrives, or when somebody else renews the cart (`lib/cart-owner.ts`). All of them run Medusa's `complete-cart`, which holds the cart's lock and returns the existing order the second time. The job uses the same workflow.

Two cases are left:

1. bKash and Nagad send no notification: a shopper who pays and never comes back leaves nothing in the shop.
2. Medusa deletes the session when the cart or the method changes. The shopper can still pay on the page that is open. #1887 stops most cart changes while a payment is open, and asks the gateway before it cancels one; a page that stays open after that cancel can still be paid.

So the reference is kept outside the session, in the table below, from the moment the payment starts. **This table is the one place for it.** The activity entry #1887 writes on a cancel is a record for people; the job never reads it. Every started payment ends as exactly one order, or as one entry on the staff list, or was not paid.

## What each gateway can answer

One helper asks every gateway: `lib/payments/ask-gateway.ts` (#1841, also used by #1887 and #1820). It only asks, and needs `provider_id` and `data`, never the session, so it works for a deleted one too. `askGateway()` answers `paid`, `not_paid` or `unknown`. This job adds `askGatewayDetail()` to the same file, and `askGateway()` maps it:

- paid, with the amount and currency;
- mismatch: paid, but another amount or currency (`not_paid` in `askGateway()`, as today);
- not paid: nobody has paid yet, or the payment failed;
- unknown, with the reason: no answer, keys refused, a status we do not know, or `may_be_taken`: a bKash payment whose `execute` got no clear answer, while bKash says `Initiated` or does not know the id. That is an answer about this one payment, not an outage. A status outside the lists below is `not_paid` today for SSLCOMMERZ and Nagad and becomes `unknown`, for every caller. The known open ones stay `not_paid`, so a shopper who only opened the gateway's page can still cancel (#1887). A payment is never called unpaid without a clear answer, so every caller needs its own end to the waiting; this job's is 72 hours, and 24 hours and 10 minutes for a bKash payment that may have been taken.

| Gateway    | Asked by                   | Paid                 | Not paid                                                                                                                           | Unclear                                                                                                                                                                                                                                                                     |
| ---------- | -------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SSLCOMMERZ | our `tran_id`              | `VALID`, `VALIDATED` | no attempt, or every attempt `PENDING`, `FAILED`, `CANCELLED`, `UNATTEMPTED` or `EXPIRED`                                          | keys refused, any other status                                                                                                                                                                                                                                              |
| bKash      | its payment id, query only | `Completed`          | `Initiated`, `Expired`, `Cancelled` and similar                                                                                    | an error code, any other status. Code 2002 ("Invalid Payment ID") is not paid once the id has expired without an `execute` (`pastLife`, #1887), otherwise unclear. `Initiated` after an `execute` without a clear answer is unclear until the id has expired, then not paid |
| Nagad      | its payment reference      | `Success`            | open: `OrderInitiated`, `Ready`, `InProgress`; ended: `Cancelled`, `Aborted`, `Failed`, `UnKnownFailed`, `InvalidRequest`, `Fraud` | `PartialCancelled`, any other status                                                                                                                                                                                                                                        |

- bKash takes the money when `execute` is called, and the job never calls it for an unpaid payment. Completing the cart calls it again only after the query said `Completed`; bKash then answers that it is already completed.
- **A bKash payment may have been taken** when its session has `executed` (#1887) or a time in `execute_sent_at` (#1820). The job reads both from the session, and either one counts. Such a payment keeps its session: it cannot be cancelled or replaced before bKash gives a clear answer or its id is past its life. So for a payment whose session is gone, no `execute` is still without an answer. The job needs its own read that tells "gone" from "there, with a note": `executeMayBeSent()` answers yes for both.
- **To confirm in each gateway's sandbox:** the open statuses above (SSLCOMMERZ's `PENDING` is taken from other shops' code, not from its own documentation), and the answer about a payment that was abandoned a day ago. If that is an error code, it needs its own rule, or every abandoned payment would reach staff as unclear.

## Table `payment_check`

In the `integrations` module, next to `webhook_event`. One row per payment started at a gateway.

| Column                                         | Type                                                                                                                                                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                           | text, prefix `paychk`                                                                                                                                                                                                                             |
| `gateway`                                      | text, no check: a new gateway needs no migration                                                                                                                                                                                                  |
| `mode`                                         | text, check `sandbox`, `live`                                                                                                                                                                                                                     |
| `reference`                                    | text, unique (our session's own random id)                                                                                                                                                                                                        |
| `cart_id`                                      | text, null, no foreign key                                                                                                                                                                                                                        |
| `amount`                                       | `model.bigNumber()`: `numeric` and `raw_amount`                                                                                                                                                                                                   |
| `gateway_ids`                                  | jsonb: only `payment_id` or `payment_ref_id` (`{}` for SSLCOMMERZ, which has no id of its own at the start), and for bKash `account`, the short hash of mode and app key that the session has too; never the page's address or the shopper's data |
| `state`                                        | text, check `waiting`, `settled`, `not_paid`, `paid_without_order`, `unclear`                                                                                                                                                                     |
| `asks`                                         | integer, default 0: answered asks only                                                                                                                                                                                                            |
| `place_tries`                                  | integer, not null, default 0: how often the job tried to place the order                                                                                                                                                                          |
| `last_asked_at`, `next_check_at`, `emailed_at` | timestamptz, null                                                                                                                                                                                                                                 |
| `created_at`, `updated_at`, `deleted_at`       | Medusa's own; `created_at` starts the 24 and 72 hours                                                                                                                                                                                             |

- Checks: `(state = 'waiting') = (next_check_at is not null)`; `amount > 0`; `asks` and `place_tries` never below 0.
- One partial index on `next_check_at` where it is not null. Medusa adds `deleted_at is null` to it, so every query must say that too. No other index.
- Rows are created through the module service, which fills `raw_amount`.
- `execute_sent_at` of #1820 stays in the session and is not stored here.
- `pastLife()` gets `account` from here and the start from the row's `created_at`. The job calls it with ten minutes taken off the time now: an `execute` can be sent just before the 24 hours end and still be under way. So a bKash payment that was cancelled and has expired closes silently, also when bKash no longer knows its id.

**When the row is written.** In `initiatePayment`, after the gateway answered and before its page is returned: only then are the gateway's ids known. One look-up (session to cart, through `cart_payment_collection`) and one insert, with a lock timeout of 2 seconds. If the insert fails, no page is returned and the shopper sees the normal "try again" message, so nothing can have been paid. Without a cart the job only looks, then tells staff.

**Migration.** A new table only. Its time stamp must be later than `Migration20261224221740`; check open branches just before the PR. `down` drops the table and every open check with it: run it only after the older code is back, because the new code cannot start a payment without the table. No backfill while every gateway is off; if one is switched on first, its open sessions need one.

## One run

Every 5 minutes, on the worker, for every gateway the shop knows, also one without keys. At most 50 payments per gateway, one at a time, 4 minutes in all. No run while Redis is not reachable.

**1. Claim**, committed before any gateway is called:

```sql
with due as materialized (
  select id from payment_check
   where next_check_at <= now() and deleted_at is null and gateway = ?
   order by next_check_at limit ? for update skip locked)
update payment_check p
   set next_check_at = now() + interval '10 minutes', updated_at = now()
  from due where p.id = due.id
returning p.*, p.next_check_at::text as leased
```

The ten minutes are a lease. Every result is saved `where id = ? and next_check_at = ?::timestamptz` with the leased value as text, because a JavaScript `Date` loses its microseconds. A worker that outlives its lease changes nothing. A run that stops early sets the rows it did not ask about back to `now()`, under the same lease condition. A row that was asked and got no answer keeps its ten minutes, so one bad payment does not stay first in the queue and block the others.

**2. Already settled?** An order on the cart does not close a payment. Only what happened to **this** payment does:

1. It is captured, and its cart has the order: `settled`.
2. A `payment.refund_needed` entry exists: `paid_without_order`, without asking. The next email names it, also when this job stopped right after writing it.
3. It is refunded in full: `settled`. Only refund rows that are not deleted count: Medusa leaves a deleted one behind when a refund is refused.

In this order, or a payment staff were told about could close without the email. A cancelled payment that was never captured closes nothing: it says nothing about the gateway. If the order was paid another way, the job goes on asking. `paymentStanding` (#1703) does not answer this alone: it says `unknown` for a deleted session and `ordered` for any order on the cart.

**Is an order being made right now?** An order on the cart without a payment record may still get it: `orderProgress()` (`lib/unfinished-orders.ts`, #1976) answers `running` for its first 10 minutes. The row then waits for the next run, and nobody is told anything. `unfinished` is an order on the cart without this payment: it is repaired first.

**An order whose payment is still open** (#2119). When the gateway says paid and the cart already has an order, the money may belong to that order, so "refund needed" could make staff send back the money of a good order. The job first calls `finishPaidOrder()` (`lib/payments/finish-paid-order.ts`), always with the session id, also when that session is no longer on the cart. It takes the cart's lock itself, so the job calls it before its own locked step, never inside it. It never takes, sends back or cancels money.

| Answer                                                      | What the job does                                                                                                                                                    |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no_order`                                                  | Goes on as below                                                                                                                                                     |
| `repaired`, `complete`                                      | `settled`                                                                                                                                                            |
| `not_paid`                                                  | Asks again at the next step                                                                                                                                          |
| `unclear`                                                   | Asks again; once 72 hours have passed `unclear`                                                                                                                      |
| `not_for_order`: paid another way, cancelled, another total | `paid_without_order`, only because the job's own question said paid                                                                                                  |
| `staff`: a person decides, the order may need this money    | `unclear` at once, with a text of its own (see "The entry `payment.unclear`"). Never "refund needed". No second entry when staff already have one about this payment |

It throws only when the database fails: the row keeps its lease and is tried again, and staff are told nothing yet.

**3. Same account?** The gateway is asked only when the row's `mode` is the connector's mode now. A cancel by the shopper (#1887) closes nothing either: the row goes on waiting, because the gateway's page may still be open. A sandbox row in a live shop closes silently as `not_paid`. A live row while the shop is in sandbox is not asked about and waits; after 72 hours it becomes `unclear`.

**4. Has the shopper ordered since?** One helper answers it for the job and for SSLCOMMERZ's notification: an order that is not cancelled, placed after the payment was started, of the same customer, or with the same phone or email as the cart. `newerOrder()` (#518) compares only phone and email: add the cart's `customer_id`, and count from the start of the payment (this row's `created_at`), not from the capture. The job asks it right before `complete-cart`. The notification asks it too, and on a yes calls `tellRefundNeeded()` instead of placing the order.

**5. Ask the gateway, then act:**

| Answer                                                                                                                                          | What happens                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Paid, session there, no order on the cart, no order of the same shopper placed after the payment was started, younger than 24 hours, same total | `complete-cart`. A session in `error` is first opened again (`reopenInTurn()`, #2101), or Medusa refuses it. `place_tries` goes up by one first, under the lease, so a crash counts too. If it fails, the row keeps its lease and is tried again when those ten minutes end. At 2, the next paid answer goes to staff |
| Paid, and the cart has an order                                                                                                                 | `finishPaidOrder()` first, as in step 2                                                                                                                                                                                                                                                                               |
| Paid in any other case: session gone without an order, the same shopper has ordered since, another total, older than 24 hours                   | `paid_without_order` at once                                                                                                                                                                                                                                                                                          |
| Paid, but another amount or currency than was asked for                                                                                         | `paid_without_order` at once                                                                                                                                                                                                                                                                                          |
| Not paid                                                                                                                                        | Asked again at the next step; once 72 hours have passed `not_paid`, silently                                                                                                                                                                                                                                          |
| Unclear, or no answer                                                                                                                           | Asked again; once 72 hours have passed `unclear`. A bKash payment that may have been taken: 10 minutes after its 24 hours, because nobody can pay with its id any more                                                                                                                                                |

If completing the cart captured the payment and failed afterwards, #1689 has written `payment.refund_needed`. `tellRefundNeeded()` writes no second entry.

Too little stock does not stop the order: a paid SSLCOMMERZ or bKash cart becomes the order with its stock note (#1820). For Nagad, which refuses such an order, staff are told at the second failed try.

**When a payment is asked about:** 5, 15, 30 and 60 minutes after it was started, then after 3, 12, 24, 48 and 72 hours. The step at 24 hours is 10 minutes later for bKash.

- **No row waits for ever.** The window ends when 72 hours have passed, not at the ninth ask. A row older than that gets one more ask if its gateway can be asked. If there is no answer, or it cannot be asked (no keys, keys refused, another mode, already stopped in this run), it becomes `unclear` in the same run.
- **A status we do not know is an answer**, and so is a bKash error code about one payment, or `may_be_taken`: it counts in `asks`, the row moves to its next step, and the run goes on. So one odd payment never holds up its gateway.
- No answer (a time-out, a server error) does not use up a step. The first one stops that gateway for this run; the other gateways go on.
- Refused keys: that gateway is not asked for an hour. bKash blocks an app that asks for more than two tokens an hour, which would stop checkout too.
- The gateway is asked while it is switched off, as long as its keys are saved.

## Telling staff

There is one staff list for payments that need a person, on the order queue: `staffNotes()` (`lib/payments/staff-notes.ts`, #518), read from the activity log, where staff close each entry with a note. This job adds to it and makes no list of its own.

- **Paid without an order:** `tellRefundNeeded()` (`lib/payments/refund-needed.ts`) with the gateway, reference, amount and the row's `cart_id`. It is the only writer of `payment.refund_needed`; `paidWithoutOrder()` calls it too, only for a gateway that refuses an order without stock. It writes once per reference, whoever calls it, and works without the cart (a customer who was erased meanwhile). It does not throw when the write fails, but returns false, so the job sets `paid_without_order` only after a `true`; otherwise the next run does both.
- **Checked again right before it.** The lease does not protect that function's own transaction, so a slow worker could write "refund needed" for an order that was placed meanwhile. The job takes the cart's lock (key: the cart id, as `withPayment` in #518), checks that the lease is still its own, repeats step 2, tells staff and saves the state. Without a cart it does the same without the lock. It never holds that lock around `complete-cart`, which takes it itself.
- **After staff were told to send money back, no order is placed.** That is the entry `payment.refund_needed` and no other: `payment.unclear` stops no order. `paymentStanding()` answers `returned` when the entry exists and the cart has no order, so "Check again" and SSLCOMMERZ's notification stop too (in #518).
- **Unclear:** the shop may hold money, but nobody knows, so "refund needed" would be wrong. One activity entry `payment.unclear` with the same fields, in the same transaction as the state (`recordAuditInTransaction`): the state first, the entry only if that changed one row, shown in the same list with its own sentence: check this reference in the gateway's merchant panel. It is one more kind in `staffNotes()`, with its text next to the others, added with this job. Closing it needs the right to refund, like `payment_not_saved`: `settleNote()` asks for that right for this kind too. The gateway, reference and amount stand beside it:
  - EN: "The gateway gave no clear answer about this payment. The shop does not send money back by itself. Look the payment up in the merchant panel. If it was not paid, choose “It was not paid”. If it was paid, has no order and is not refunded yet, call the customer. Then first choose here what you will do: after that the shop makes no order from this payment. Only then place the order by hand, or, if the Owner agrees, send the money back from the merchant panel. Never do both."
  - BN: "গেটওয়ে এই পেমেন্ট সম্পর্কে স্পষ্ট উত্তর দেয়নি। শপ নিজে থেকে টাকা ফেরত পাঠায় না। মার্চেন্ট প্যানেলে পেমেন্টটি খুঁজুন। টাকা না এসে থাকলে “টাকা আসেনি” বেছে নিন। টাকা এসে থাকলে, এর কোনো অর্ডার না থাকলে এবং এখনো রিফান্ড না হয়ে থাকলে গ্রাহককে কল করুন। তারপর আগে এখানে বেছে নিন আপনি কী করবেন: এরপর শপ এই পেমেন্ট দিয়ে আর কোনো অর্ডার তৈরি করবে না। তার পরেই হাতে অর্ডার তৈরি করুন, অথবা মালিক রাজি হলে মার্চেন্ট প্যানেল থেকে টাকা ফেরত পাঠান। একটি করলে অন্যটি করবেন না।"
  - It names no number of days: it can be one day or three.
  - It does not say "the shop has not sent any money back": staff may already have approved a refund of a payment that was saved without an order.
- **The life of an unclear entry** has its own section below.
- **Email:** each run emails the "order alerts" addresses about every `paid_without_order` and `unclear` row whose `emailed_at` is empty, then sets it. So a server that stops in between tells them at the next run; one that stops right after sending tells them twice. An entry staff have already settled, or a shop without an "order alerts" address, gets `emailed_at` without an email: the list shows the payment. One email per run, up to 10 payments, sent with the retries of the other staff emails (#1864).
- Once a day, one log line with the counts per gateway and state.

## The entry `payment.unclear`

Nobody knows yet whether the shop holds this money, so the entry stops no order, and closing it needs an answer from staff. Its `entity_id` is the session id, `sessionIdOf(reference)`. The row stays `unclear` whatever follows: the job is done with it, never asks about it again, and the 90-day clean-up removes it once its entry is closed.

**The order arrives while the entry is open.** The shopper comes back, the gateway says paid, and the cart becomes its order.

- The entry stays on the list with the number of that order and its own sentence: "This payment has become this order. Do not send the money back because of this entry; close it." (BN: "এই পেমেন্ট দিয়ে এই অর্ডারটি হয়েছে। এই এন্ট্রির কারণে টাকা ফেরত পাঠাবেন না, এন্ট্রিটি বন্ধ করুন।")
- Only while that order is not cancelled. Cancelled: "This payment had become this order, which was cancelled. Check the refund on the order before you send any money back, then close this entry." (BN: "এই পেমেন্ট দিয়ে এই অর্ডারটি হয়েছিল, পরে অর্ডারটি বাতিল হয়েছে। টাকা ফেরত পাঠানোর আগে অর্ডারে রিফান্ড হয়েছে কি না দেখে নিন, তারপর এন্ট্রিটি বন্ধ করুন।")
- The order is found through the saved payment (session, payment, payment collection, order), not through the cart alone. `staffNotes()` hides an entry whose payment is saved; this kind is the exception while that payment has an order. Saved without an order, the payment is listed from its own data as today, and the entry is hidden.
- Closing the entry then needs no outcome and changes nothing on the order.
- The shopper has ordered with another cart since: no second order by the job. The entry shows the newer order, and staff decide.

**Placing that order fails.** The payment gets its `payment.refund_needed` entry. From then on only that one is listed.

**The payment arrived and its cart has an order, but a person has to decide** (`staff` from `finishPaidOrder()`, and the job's own question said paid; without that the normal text is used). The entry keeps the order's id and shows its number, with this text:

- EN: "The shop received this payment, but cannot tell whether it is for this order. Do not send the money back yet. Check in the merchant panel that it was not refunded, then open the order. If nothing else was paid for the order, this money is for the order: do not ask the customer to pay again. Press “Count it for this order”. If the order was paid in another way, or is cancelled, ask the Owner about a refund. The shop does not send money back by itself."
- BN: "শপ এই পেমেন্টের টাকা পেয়েছে, কিন্তু টাকাটি এই অর্ডারের কি না তা বুঝতে পারেনি। এখনই টাকা ফেরত পাঠাবেন না। মার্চেন্ট প্যানেলে দেখে নিন এটি রিফান্ড হয়ে গেছে কি না, তারপর অর্ডারটি খুলুন। অর্ডারটির জন্য আর কোনো টাকা না এসে থাকলে এই টাকা এই অর্ডারেরই: গ্রাহকের কাছে আবার টাকা চাইবেন না। “এই অর্ডারের পেমেন্ট হিসেবে ধরুন” চাপুন। অর্ডারের পেমেন্ট অন্যভাবে হয়ে থাকলে বা অর্ডারটি বাতিল হলে রিফান্ডের ব্যাপারে মালিকের সাথে কথা বলুন। শপ নিজে থেকে টাকা ফেরত পাঠায় না।"
- "Count it for this order" must work here, or the order stays unpaid and the courier still collects cash. `countForOrder()` (#518) cannot do it alone: it needs a payment that is saved and captured, and here there is none. So the button (`POST /admin/unsettled-payments/notes/:id/count`, `countNote()`) first calls `savePaymentForOrder()` (#2119), which asks the gateway again and saves the payment only on a paid answer with our reference, amount and currency; then `countForOrder()`, then `announceCountedOrder()` (#2119) for the order messages the stopped checkout never sent, and it closes the entry with the outcome `counted`. A stop in between leaves a saved payment that is not counted, which the list shows by itself. The same rights as for that button today.
- `by_hand` is not offered: the order is there already.

**Staff close it without an order.** They choose one of three outcomes, shown with the entry and saved with their note in `payment.unclear_settled`:

| Outcome     | EN                             | BN                      |
| ----------- | ------------------------------ | ----------------------- |
| `not_paid`  | It was not paid                | টাকা আসেনি              |
| `send_back` | I will send the money back     | আমি টাকা ফেরত পাঠাব     |
| `by_hand`   | I will place the order by hand | আমি হাতে অর্ডার তৈরি করব |

`settleNote()` then works in one hold of the cart's lock:

1. It looks for the order again. If one is there now, nothing is closed and the list loads again. Staff read: "Nothing was saved: this payment has become an order in the meantime. Read the entry again." (BN: "কিছু সেভ হয়নি: এর মধ্যে এই পেমেন্ট দিয়ে অর্ডার হয়ে গেছে। এন্ট্রিটি আবার পড়ুন।")
2. It asks the gateway, outside any database transaction, with the ids in the `payment_check` row when the session is already gone. For `not_paid`: if the answer is paid, also with another amount, nothing is closed and nothing leaves the cart. Staff read: "Nothing was saved: the gateway says that this payment was made. Choose whether you will send the money back or place the order by hand." (BN: "কিছু সেভ হয়নি: গেটওয়ে বলছে, এই পেমেন্টের টাকা এসেছে। টাকা ফেরত পাঠাবেন, না হাতে অর্ডার তৈরি করবেন, তা বেছে নিন।") No clear answer does not stop them, because they have looked in the merchant panel, but they confirm it first: "The gateway gave no clear answer. Close this only if you have looked in the merchant panel and no money was received for this payment." (BN: "গেটওয়ে স্পষ্ট উত্তর দেয়নি। মার্চেন্ট প্যানেলে দেখে এই পেমেন্টের কোনো টাকা না এসে থাকলে তবেই এন্ট্রিটি বন্ধ করুন।") The closing entry keeps that the answer was unclear. For the other two a paid answer is expected and writes no second entry. For `by_hand` after a clear "not paid", staff confirm: "The gateway says that this payment was not made. If you place the order by hand, the customer still has to pay for it. Do you still want to place it?" (BN: "গেটওয়ে বলছে, এই পেমেন্টের টাকা আসেনি। হাতে অর্ডার তৈরি করলে গ্রাহককে এর টাকা দিতে হবে। তবুও কি অর্ডারটি তৈরি করতে চান?")
3. It takes the payment off the cart, so money that staff send back never becomes an order later. If that fails, the entry stays open. Staff read: "Your choice was not saved. Do not send money back or place an order yet. Try again." (BN: "আপনি যা বেছে নিয়েছেন তা সেভ হয়নি। এখনই টাকা ফেরত পাঠাবেন না বা অর্ডার তৈরি করবেন না। আবার চেষ্টা করুন।") (`freeCartOf()` only logs a failure today, which is enough for `payment_not_saved`: its entry alone stops an order.) A second try also takes the payment fee off the cart when the session is already gone.
4. It writes the closing entry in a short transaction, under the lock per reference that `tellRefundNeeded()` takes. Taking the payment off asks the gateway again, and a notification can arrive, so a `payment.refund_needed` may have been written since step 2. For `send_back` and `by_hand` it is settled in the same transaction. For `not_paid` it stays open, and staff read that the payment was made.

**What still has to be done stays visible.** After `send_back` or `by_hand` the entry stays on the list as "Still to do" (BN: "এখনো করা বাকি"), with the outcome, the note, who chose it and when. The list's button "Done, remove from the list" (BN: "কাজ শেষ, তালিকা থেকে সরান") removes it (`payment.unclear_done`). After `not_paid` it leaves the list at once.

**The gateway reports the money after the closing.** With the session gone, a late SSLCOMMERZ notification calls `tellRefundNeeded()`. It looks for `payment.unclear_settled` of the same reference as well:

- `not_paid`: it writes `payment.refund_needed`, and the list shows the earlier closing and its note beside it.
- `send_back` or `by_hand`: staff are already dealing with this money. No new entry on the list, so nobody sends it back twice: `payment.unclear_paid` in the activity log, shown with the closed entry.

**For the code:** every step of the new query says `deleted_at is null`, or the partial indexes are not used. The reads of `payment` and `audit_entry` in `staffNotes()` and the "already told?" check in `tellRefundNeeded()` get it too. A message from the server needs its exact English sentence as the key in `apps/backend/src/admin/lib/sdk.ts`.

## Keeping and deleting

- A daily job deletes (never a soft delete) rows that are not `waiting` and were last changed more than 90 days ago, but never a staff row whose `emailed_at` is empty, nor an `unclear` one whose entry is still open. The activity entry stays.
- Privacy: no name, phone or email, but the cart and gateway ids lead to a person. It is personal data, kept 90 days after closing, longer while its `unclear` entry is open or its email was not sent (a line in `privacy-data-map.md`). An erase leaves these rows alone.
- Runbook: rolling the code back while a gateway is on means that payments started in that time are never checked. Do not change a gateway's merchant account until 72 hours after its last payment. The new account answers "no such payment" about the old one's.

## Tests, against the mock gateways

- The callback never arrives: the order is placed once. The job against the shopper's return and against a notification; two workers.
- A stop after the claim: asked again after the lease. A worker that outlives its lease changes nothing.
- bKash is not executed while unpaid. A session in `error` that was paid after all.
- Session deleted and paid later; cash order placed, then the old page is paid: staff told once, no second order.
- The shopper went on with a new cart and ordered, then the old payment turns out paid: staff told once, no second order. The same with only the phone or only the email in common.
- The same customer ordered since, with another phone and email: no second order. A cancelled later order does not count.
- SSLCOMMERZ's notification arrives after the shopper ordered again: no second order, staff told once.
- An order without its payment record: younger than 10 minutes nobody is told, older staff are told.
- `paidWithoutOrder()` and the job find the same payment: one entry.
- Paid, and the cart has an order without a payment: repaired, `settled`, no staff entry. The same when the session is no longer on the cart.
- One test per answer of `finishPaidOrder()`. `not_for_order`: one `payment.refund_needed`. `staff`, also when another amount arrived: one `payment.unclear`, never `payment.refund_needed`, and none when staff already have an entry. It throws: no entry, tried again after the lease.
- The `staff` entry: "Count it for this order" saves the payment once, the order owes nothing, no cash is collected and the entry is closed. Refused when the gateway does not say paid, when a parcel is already booked or sent, and without the right. A stop after the saving: listed as not counted, and counted at the second try.
- The repair and the job's step under the cart's lock never wait for each other.
- Closing an unclear entry without the right to refund: refused.
- Another amount; the cart's total changed; paid after 24 hours: staff, no order.
- An invented status from each gateway: `unknown`, never `not_paid`; it counts in `asks` and the gateway's other payments are still asked about.
- `OrderInitiated`, `Ready`, `InProgress` and `PENDING`: `not_paid`, and #1887's cancel works with each.
- Staff told, then "Check again": no order. A slow worker after the order was placed: no entry.
- Keys removed while rows wait: `unclear` after 72 hours. One payment that never gets an answer does not block the others.
- Gateway down for the whole window; refused keys; mode switched while a row waits.
- Nagad paid and the shopper never comes back: one order. The same with the session deleted, and after #1887's cancel: one entry on the staff list.
- The cart's customer was erased meanwhile: the staff entry is written without cart details.
- The staff entry cannot be written: the row stays open and the next run writes it, once.
- Completing fails twice, or the server stops twice while completing: staff are told. A stop between the final state and the email: the email goes out at the next run.
- The insert fails: no gateway page is returned.
- bKash took the money, its answer was lost and nobody returns: one order after the first run, one `execute` in all. The same with too little stock: the order with its stock note, no staff entry about a refund.
- An `execute` may have been sent and bKash says `Initiated`: no entry, the other bKash payments of the run are still asked, no second `execute`; not paid 10 minutes after the 24 hours. The same when the server stopped between the note and the `execute`.
- An `execute` may have been sent and bKash does not know the id, or is down, until 10 minutes after the 24 hours: one entry, once, and nothing before that. The same payment without an `execute`: no entry when bKash does not know it, 72 hours when bKash is down.
- That entry is open and the shopper returns, now paid: the order is placed, and the entry shows its number. Closing it leaves the order as it is.
- The shopper returns, paid, and placing the order fails: one entry on the list, `payment.refund_needed`.
- The order was placed and then cancelled: the entry has the text for a cancelled order.
- Closed as `not_paid` while the gateway says paid, or paid another amount: the entry stays open and the payment stays on the cart.
- Closed as `send_back` or `by_hand` while the gateway says paid: closed, no second entry, still listed as "Still to do" until "Done".
- After each of the three the shopper returns: no order. After each of the three a late SSLCOMMERZ notification: a new entry with the earlier closing after `not_paid`, none after the other two.
- The gateway says paid only at the second question, while the payment is taken off the cart: one test per outcome. No open refund entry after `send_back` and `by_hand`; one after `not_paid`.
- `not_paid` with no clear answer: staff confirm, and the closing entry says that the answer was unclear. `by_hand` with a clear "not paid": staff confirm.
- A second try when the session is gone asks with the ids of the row. The clean-up keeps a row whose entry is open.
- Closing while the order is being placed: one of the two wins, never both.
- The payment cannot be taken off the cart: the entry stays open. Only the payment fee could not be taken off: the second try does it.
- The job never asks again about a payment whose entry staff closed.
- A bKash payment was cancelled unpaid and has expired, session gone, bKash does not know the id: not paid, no entry.
