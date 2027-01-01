# Order and invoice numbers without gaps (issue 2271)

**Status:** design, nothing built. Both rounds of the database design review of 31 Dec 2026 are worked in.
**Decided by the owner (30 Dec 2026):** order numbers must not skip, and an order and its invoice keep one number.
**Checked against:** Medusa 2.25.5 (source in `node_modules`), PostgreSQL 17 docs, our code at `bb0c05076`.

## 1. In short

- Medusa saves the order **before** it asks the gateway. When the payment fails, it deletes the order again. The number is used up.
- So a number given "in the transaction that creates the order" still skips. It must be given **when the order is finished**.
- Recommendation: an order starts with a temporary negative number. The last step of placing it writes the real number into the same column, `order.display_id`, from a counter row of our own.
- All places that show the number stay as they are, Medusa's own admin too.

## 2. Why numbers skip today

`order.display_id` is a `SERIAL` column (Medusa's order module, `Migration20240219102530`). Postgres takes the number from the sequence `order_display_id_seq` at the `INSERT`. PostgreSQL says that a value is not given back when the transaction aborts, and that sequences "cannot be used to obtain 'gapless' sequences" ([docs, 17](https://www.postgresql.org/docs/17/functions-sequence.html)).

```mermaid
sequenceDiagram
    participant W as completeCart
    participant DB as Database
    participant G as Gateway
    W->>DB: create the order (committed, number taken)
    W->>DB: links, stock
    W->>G: is it paid?
    G-->>W: no
    W->>DB: undo: delete the order (the number stays used)
```

| Path | Uses up a number without an order? | How known |
|---|---|---|
| Gateway says failed or cancelled, and the cart is completed | **Yes, one per try** | run |
| Gateway gives no clear answer (try again later) | Yes, one per try: the same undo | read |
| The payment check or SSLCOMMERZ's message completes a cart that is not paid | Yes, the same workflow. A cart it does not complete costs nothing | read |
| Stock, coupon or another step fails after the order was created | Yes | read |
| Refused in our `validate` hook (price, stock, payment rule) | No: there is no order yet | read |
| Completing a placed cart again | No | run |
| Repair of a half-finished order (`finishPaidOrder`) | No: it finishes the order that is there | read |
| Draft order | Takes a number when it is made. Deleted: a gap. Converted: keeps it | read |
| Order edit | No: same order, new version | read |
| Return, exchange, claim | No: they have number series of their own | read |
| Cancelled order | No: it keeps its number. That is not a gap | read |

Run on 31 Dec 2026 in a throwaway database with the mocked SSLCOMMERZ of `online-payments*.spec.ts`: a cash order got 1. Then came three failed or cancelled tries and a paid one. The paid order got **5**. While the gateway was asked, a second connection already saw the order row: the order was committed.

## 3. Where numbers come from, and where they go

| Number | Source | Gaps? |
|---|---|---|
| Order | `order.display_id`, Medusa's sequence | Yes (this issue) |
| Invoice | The same value (`lib/invoice/data.ts`); nothing is stored | Follows the order |
| Quotation `Q-YYYY-NNNNN` | `quotation_no_seq` | Possible, harmless: not an invoice |
| Contact ticket `C-…`, builder request `R-…` | `contact_ticket_no_seq`, `builder_lead_no_seq` | Possible, harmless |
| Gateway reference (`merchantInvoice`, `tran_id`) | The payment session's id, never the order number | Not touched |

50 source files (backend, admin screens, storefront; tests not counted) read `display_id`. §5.7 says what each does with a temporary number. The groups:

| Place | Use |
|---|---|
| Storefront: confirmation, account and its search, return, warranty | Shown and searched |
| Guest tracking (`lookupInput`, `parseOrderNumber`) | Read: 1 to 9 digits, above 0 |
| Emails, SMS texts (`order_no`), staff emails | Shown, in subjects too |
| Invoice PDF, parcel label | Printed |
| Courier booking (`parcelOf`: `1042`, `1042-2`) and callbacks (`bookedParcel`) | Sent, then read back: digits only |
| Our admin: order queue, cash on delivery, shipments, unsettled payments, personal data | Shown |
| Medusa's admin: list, detail, search, drafts, customer page, export | Shown and searched |
| Google Analytics and Meta (`purchase.<number>`) | Id of the purchase |
| CSV exports, activity log; `book-recorded-cash` script, runbook queries | Written; read |

## 4. Options

| | A. Our counter, real number written into `display_id` at the end | B. Our counter inside the transaction that creates the order | C. Separate invoice number | D. Ask the gateway first, then complete |
|---|---|---|---|---|
| Failed payment leaves a gap | No | **Yes**: the order is committed before the gateway is asked | No | Fewer, but still when a later step fails |
| Two orders at once | Safe: row lock | Safe | Safe | As today |
| Server stops | Safe: number and order change together, or not at all | Gap when the order is undone | Safe | Gap |
| One number for order and invoice | Yes | Yes | **No**: against the decision | Yes |
| Places to change | Few | All 50 files and Medusa's admin, if in another column | Invoice, emails, admin | Every payment path |
| Verdict | **Recommended** | No | No | No |

Two more were looked at:

- **Medusa's `generateCustomDisplayId`** ([docs](https://docs.medusajs.com/resources/commerce-modules/order/custom-display-id), since 2.12) fills `custom_display_id`. It runs at creation, so it is option B. Medusa's admin shows that field only with an experimental flag.
- **Making the sequence itself gap-free** (setting it back after a failed try) is not safe. Another order may have taken the next number meanwhile.

## 5. Recommended design

### 5.1 Two kinds of number in one column

- **Above 0:** the real order and invoice number. It never changes again.
- **Below 0:** temporary. The order is still being placed, was never finished, or is a draft.

The sequence is switched to count down from -1, so Medusa itself hands out the temporary numbers. No Medusa code changes.

### 5.2 Table

`order_number_counter`, in our `shop-settings` module. One row, or none before the switch (§6).

| Column | Type | Rule |
|---|---|---|
| `id` | text, primary key | `check (id = 'order')`: never a second row |
| `first_number` | integer, not null | First number of the gap-free series, for the check in §5.6. `> 0` |
| `last_number` | integer, not null | Highest number given. `>= first_number - 1` |
| `spare` | integer[], not null, default `{}` | Numbers that came back (§5.4). `check (first_number <= all(spare) and last_number >= all(spare))` and no null inside |

And `created_at`, `updated_at` (plain SQL sets `updated_at` itself).

**Migration only, no Medusa model.** All access is plain SQL. A model would force `deleted_at`: a soft-deleted counter is gone for Medusa's readers, but SQL still counts with it and the primary key blocks a new one. It would also add service methods that write without the locks of §5.3. And it knows no `integer[]`. The table's `down` refuses while the row exists.

A `CHECK` cannot see a number that is in `spare` twice. The one function that writes `spare` refuses that, while it holds the counter row.

On Medusa's `order` table: a unique index `UX_order_real_number` on `display_id` `where display_id > 0`, deleted orders included. The name is unlike Medusa's own `IDX_order_display_id`, which is not unique. It is the second lock against duplicates. Nothing is stored twice: the number lives on the order only. The counter knows the last one, not which order has it.

### 5.3 Giving the number

`giveOrderNumber(orderId)` opens **its own short transaction**, on its own connection:

1. `set local statement_timeout = '1s'`.
2. Lock the order's row. It has a number above 0 already: answer that one, change nothing.
3. Lock the counter row. No row: the switch is not made yet, change nothing.
4. Take the smallest number in `spare`, else `last_number + 1`.
5. Save the counter, then `display_id` and `updated_at` of the order. Commit.

There are 3 tries, so one stuck session cannot hold up every checkout for long: about 3 seconds when the counter is held, about 6 when the order's row is as well. `lock_timeout` is not enough: it counts per wait, and a row that others wait for too is two waits (2.9 s at a limit of 2 s in the review of PR 2). **Never call it inside a transaction that already holds the order's row:** it would wait for its own caller. `noteCounted` runs in such a transaction, so it does not call it.

| Case | Result |
|---|---|
| Two orders at once | The second waits some milliseconds and gets the next number |
| Server stops before the commit | Neither is saved. No gap. The order is still without a number |
| Server stops after the commit | The order is there and has its number. Today's repairs go on from there |
| Called twice for one order | The same number |

**One lock order, for every statement that touches both:** turn → cart → refund → **order → counter**. The counter is last, and nothing else is asked while it is held. Giving a number and taking it back lock the order's row, then the counter. "On" and "off" lock the whole `order` table ("on" in `exclusive` mode, where reading stays possible; "off" in `access exclusive`), then the counter. Both modes also wait for row locks, so they first let every number under way finish.

**No event is sent.** Medusa's Index module copies orders when it hears an event. It is off here. If somebody switches it on, its copy would keep the temporary number: `order.updated` must then be sent after the commit.

### 5.4 Coming back

One Medusa step follows ours in the checkout: releasing the cart's lock. If Redis is lost right there, Medusa deletes the order. Our step then has an undo, `takeBackOrderNumber`, with the same transaction, time limit and tries. It puts the number into `spare` and gives the order a temporary one. Nobody has seen that number: the messages wait for the end of the workflow. The next order takes it. `spare` stays by decision of the lead: the owner's rule "must not skip" has no exception. It refuses a number that is in `spare` already. It never throws, because Medusa's other undo steps still have to run. If all tries fail, it logs an alert with the order's id, and the check in §5.6 finds the gap.

### 5.5 Who calls it

These six and no others (the job through the subscriber):

| Caller | When | When no number can be given |
|---|---|---|
| Checkout: `orderCreated` hook (`payment-matches-shipping.ts`) | Last thing in the hook, after the payment is confirmed. Cash, showroom and online | The order stays placed. See below |
| Draft: `convertDraftOrderWithPaymentWorkflow` | New last step | The same. The payment opened just before it has no undo |
| `announce` in `finish-paid-order.ts` (repair, payment check, payment counted by staff) | Before `order.placed` | It stops before `order.placed` and answers `unclear`. The payment is saved; the job comes again |
| `order.placed`: the subscriber `order-placed-email`, and only this one | First line | It **returns, it does not throw**: subscribers run side by side, and after a throw the stock subscriber could fail in the same try and the job would then skip the order. The job sends the event again |
| Cancel: `cancelOrderPayableWorkflow` (staff, customer, pickup hold) | New first step, only for a finished order | The cancel answers 409 "try again". No money has moved |
| Job `unfinished-orders` (every 10 minutes) | Finished orders without a number, older than 10 minutes. It gives no number itself: it only sends `order.placed` again | Next run |

**A paid order never fails because of its number.** An error in the hook would make Medusa undo the order and the payment. So the hook writes a log line and goes on. Then:

- the customer sees the order as placed, with "we will send you the order number";
- the job sends `order.placed` again, and the subscriber's first line gives the number. So the number and the messages cannot come apart: a job that stops half way finds the order again, and after the number the event queue repeats the messages, as for every order. Each message has a key, so nobody gets it twice;
- that subscriber writes `order.numbered_late` with the number into the order's activity log, for staff;
- `order-paid-without-stock` never gives the number. If it did after the email had stopped, the job would skip the order and the email would be lost. Without a number it still runs: its activity entry leaves the number out, and its email to staff says "No number yet". The other two subscribers (stock lines, flash deals) show no number and always run;
- an order still without a number after 30 minutes gives one `[jobs] ALERT`, and an email to the order-alert addresses.

**"Finished"** means: not a draft, not deleted, and with a payment record **that is not cancelled**, or nothing to pay. Medusa's undo leaves a cancelled payment behind, so `NO_PAYMENT` in `unfinished-orders.ts` alone is not enough. The job also leaves out cancelled orders; they do not need it, because cancelling numbers a finished order first.

An order that was never finished gets no number. Staff cancel it as today, and it leaves no gap. A new way to make orders (the counter sale of #400) joins this list.

### 5.6 Check

The same job compares `first_number` to `last_number` with the orders and `spare`, **in one SQL statement**, so that an order placed at that moment is no false alarm. It sends one `[jobs] ALERT` when a number is missing, **or when the counter row is missing**. It repairs nothing: a missing number may have been on an invoice.

### 5.7 Where a number below 0 could show, and how it is closed

One helper, `realOrderNumber(n)`, answers the number or nothing. No customer, email, gateway reference or courier booking ever carries a number below 0.

| Place | How it is closed |
|---|---|
| Store API: orders, cart completion, tracking, lookup, and an order **inside** another answer | One filter for all `/store` answers, at any depth (`customerFacing`): `display_id: null`. Medusa itself also refuses `fields=order.display_id` on a cart or a customer |
| The customer's personal-data file (`personal-data.ts`) | The order is in it, with an empty number |
| Storefront: confirmation, account list and detail, return, warranty, cancel | Show the text above, or no number. They must not print "null" |
| Google Analytics and Meta purchase, browser and server copy | Nothing is sent. Such a purchase is not counted |
| Guest tracking, account search | A number below 0 is refused or finds nothing, as today |
| Order emails and texts to customers | Not built without a number. **Also "order cancelled":** a never finished order that staff cancel sends none. One that was queued all the same is tried again for a day and goes out when the number is there |
| Emails to staff about one order (too little stock; the customer cancels or asks for a return) | Sent, with "No number yet", the time and the link. The customer's cancel answer says that the shop was told, and the email about unfinished orders covers only pending orders without a payment record. Only "new order" waits for the number: it goes out with the customer's email (§5.5) |
| Email to staff about unfinished orders | "No number yet", with the time and the link |
| Packing (`POST /admin/orders/:id/fulfillments`) | 409 "this order is not finished", inside the order's lock. The same for "packed", "ready for pickup" and beginning an order edit, whose emails would be lost. So there is no parcel, label, delivery email or cash list for it. Courier booking and the label (`parcelReference`) refuse as well: the second lock. `parcelOf` itself does not, so that a list for staff never breaks over one order |
| Invoice PDF, one or many | 409. The message names the orders by time |
| Files for staff | Order queue CSV: empty field. Medusa's own export is not changed and shows drafts below 0 |
| Admin screens, ours and Medusa's | Staff only: `#-12`. Short, clearly not an order number |
| Gateway and refund reference; server log | The payment session's id; the order's id |

**The activity log can only be added to,** so a temporary number would stay for ever. Entries written before the number exists leave it out: `order.late_payment_found` from the repair and from `noteCounted`, `order.paid_without_stock`, and staff entries about unsettled money (these never had it). The order's id is in every entry. `order.finished_late` reads the number again after `giveOrderNumber`.

## 6. Existing orders, switch and way back

**Numbers already given never change.** Drafts from before keep their number too, also when they are converted. The gaps of the past stay: filling them would put new invoices between old ones.

`deploy.sh` migrates while the old release still serves, and goes back to it by itself when a check fails. The old code would then place orders as `#-5`. So the migration only creates the empty table. Two plain SQL files make the switch, run by `psql` in one transaction, like `audit-owner.sql`. They need no code of any release.

### 6.1 On: `infra/postgres/order-numbers-on.sql`

`deploy.sh` runs it after the release is live, on every deploy and on a first install. #2042's `upgrade-postgres.sh` must do the same. A failure is a loud warning, not a roll back: the shop works as before. Steps:

1. Counter row there: change nothing (but see the floor in §6.3).
2. `lock_timeout` 5 seconds. `lock table "order" in exclusive mode`, then the counter. Look for the counter row again: another run may have written it meanwhile.
3. Stop if a number above 0 is there twice, deleted orders included. Create `UX_order_real_number`.
4. Write the counter row: `last_number` = the highest `display_id`, **deleted orders included**; `first_number` = the next one.
5. Let the sequence count down from -1, or from below the lowest number in use.
6. Always print the floor and the next number. A mistyped name of the setting is no error for Postgres: it shows as "floor: none".

Both files are one `DO` statement that sets its own time limit and `search_path`. So they are all or nothing, also when somebody runs them without `--single-transaction`.

It runs as the superuser, so the rights of the shop's role do not matter. `ALTER SEQUENCE … RESTART` is transactional ([docs, 17](https://www.postgresql.org/docs/17/sql-altersequence.html)). A checkout under way keeps its old number. If it fails, that is the last old gap. **Do the first "on" at a quiet hour:** checkouts wait up to 5 seconds for the table lock.

### 6.2 Off: `infra/postgres/order-numbers-off.sql`, before an older release

1. `lock_timeout` 5 seconds. `lock table "order" in access exclusive mode` (reading waits too), **then** the counter row. Dropping the index needs this mode. With `exclusive` first and more later, a transaction that had read an order and then changed it was killed as a deadlock (tried in PR 2). With the counter first, the reviewer's test ended in a deadlock. If a lock does not come, nothing has changed: run it again.
2. Every order below 0 that is not deleted gets a real number, oldest first: numbers in `spare`, then upwards. Drafts and unfinished orders too, because the old code cannot handle them. Deleted orders stay below 0: a real number on one would look like a gap. The unique index ignores them, and the next "on" starts below them.
3. The sequence counts up again from the highest number. The counter row and the index go.

Numbers that customers have stay. The newer release keeps working after "off", as before the switch. The next deploy of a release with this feature switches on again; `first_number` is then a new one.

**`deploy.sh` refuses the mistake.** After Postgres runs, and before the migrations:

- A release knows this feature when its own `deploy.sh` has the command that runs `order-numbers-on.sql`. The test matches the command, not a comment. Guard and command come in the same PR, so older tags and releases from the middle of the build do not count.
- The release does not know it, and the counter row exists or cannot be read: stop, and print the "off" command. No table counts as "off".
- Skipped on a first install: there is nothing to go back to, and Postgres does not run yet.

The server's own copy of the scripts is not taken back with the release, so the guard stays.

Line for `docs/runbooks/rollback.md`:

> **Order numbers (issue 2271).** Before you go back to a release from before gap-free numbers, run `order-numbers-off.sql` (`deploy.sh` prints the command and refuses until then), and deploy the older release right after it. Never during a backup: it waits for `pg_dump` too, and every checkout waits behind it. Never delete the counter row by hand. The table's `down` only after "off". While the newer release still runs after "off", the `[jobs] ALERT` "counter row is missing" comes: that is expected.

### 6.3 Restore

A backup holds the orders, the sequence and the counter from one moment. But orders placed after it are lost, and their numbers are on invoices. `order-numbers-on.sql` takes a **floor**: the highest number any customer may have. If it is above `last_number`, the series goes on after it, `first_number` moves too, and `spare` is emptied.

Two sources, and the **higher** one counts, because staff emails can miss orders: the highest number in those emails, and `max(display_id)` in the old database, `medusa_before_<time>`. Too low gives numbers out twice. Too high leaves a gap that cannot be undone. So at its end, `restore.sh` asks for the first, shows both side by side with the floor it would take, and runs the file only after the operator confirms.

Line for `docs/runbooks/restore.md`, between "Restore" and "Start the apps":

> **Order numbers (issue 2271).** Look up the highest order number in the staff order emails; `restore.sh` asks for it, shows it beside the highest number of the old database, and sets the series after the higher one. Check both before you confirm. After a lost server there is no old database: the emails are all you have. **Also for a backup from before the switch:** without it the gaps come back. Write the lost range into `deploy.log` for the accountant. The deploy of the next step runs the file again; it then changes nothing. A `[jobs] ALERT` about the counter row means that this step was missed.

A backup from before the table existed: deploy first with `MAINTENANCE=on` (the migration makes the table), then the same step.

## 7. What a Medusa upgrade can break

| Change in Medusa | What protects us |
|---|---|
| The `orderCreated` hook goes or moves. It is marked internal | Boot fails when it is missing, as for our other hooks. The spec in §8 |
| The sequence is renamed, or a migration sets it | The spec fails; the job finds orders without a number |
| `display_id` must be positive | It would stop us: read the order module's migrations at each upgrade (`medusa-upgrade.md`). "Unique" is fine |

## 8. Tests

**Tried on 31 Dec 2026** with a prototype that is not in the repo (SSLCOMMERZ mocked):

| Case | Result |
|---|---|
| Order 1, then three failed or cancelled tries, then paid | -4 while the gateway was asked, then **2**, also in the answer to the shop |
| Six checkouts at the same moment | 3 to 8, each once |
| Releasing the cart's lock fails | Order undone, 9 came back, the next order got 9 |
| Limits of `spare`; the numbering of "off" (small test tables, PostgreSQL 17) | Wrong values refused; spare numbers first, then upwards |

The design review ran 20 clients and 10,000 numbers: no gap, no duplicate, about 6 ms each. **Not tried:** the time limit, the subscribers, `deploy.sh`, PostgreSQL 18, live data.

**Needed in the build**, for cash, showroom, bKash and SSLCOMMERZ:

- the cases above, and a counter row held by another session: the order stays placed, the job numbers it, each message goes out once;
- a draft deleted, converted, and from before the switch;
- the repair, the payment check, a payment counted by staff;
- a half-undone order with a cancelled payment gets no number; a finished one that is cancelled gets one first;
- after all of these, no entry in the activity log, no queued message and no store answer holds a number below 0;
- the job stops between any two steps, or the stock message comes before the order email: no message is lost;
- on twice, off, on again; "off" and "on" while numbers are being given; duplicates stop it; the floor; a deleted order with the highest number;
- `deploy.sh`: refuses an older release while the row exists, lets it pass after "off" and without the table, is not fooled by a comment, skips a first install;
- the check reports a removed number and a missing counter row.

## 9. Build plan

**Rule: "on" and the guard come last, and together. Every reader and every refusal comes before them.** Until PR 6 nothing changes for a shop. Each PR stays under about 600 changed lines and brings its tests from §8.

| PR | Content | Tests |
|---|---|---|
| 1 | Migration of `order_number_counter`, alone (no model); `data-model.md` | Up, down, every constraint |
| 2 | The files "on" and "off"; `giveOrderNumber`, `takeBackOrderNumber`, `realOrderNumber`; test helper | Many at once, time limit, `spare` twice, on, off, floor, locks |
| 3 | Backend part of §5.7: store answers, messages, personal-data file, packing, courier, invoice, CSV, Meta, activity log | One per row of §5.7 |
| 4 | Storefront part of §5.7; new English and Bangla text (Bangla review) | Each page; no purchase sent |
| 5 | The callers of §5.5 and the check of §5.6, without the alert "counter row is missing". Too large: the job and the check become 5b | Payments, drafts, repair, cancel, job, alerts; the payment specs we have |
| 6 | `deploy.sh`: "on" and the guard; the alert "counter row is missing" (earlier it would fire although nothing is wrong); `restore.sh`: the floor, and an empty floor is refused on a restore; local demo; runbooks | Shell tests of both scripts |

**Conditions for PR 5** (reviews of PR 3):

- A paid order must never be silent. The numbering job covers orders whose payment is saved but whose number step failed. Its 30-minute alert also emails the shop's staff (the order-alert addresses), not only the log. With no such address set, nobody in the shop is told: only the log alert reaches us, and the order shows `#-12` in the admin. Say so in the runbook.
- `announce` (`finish-paid-order.ts`) reads the status first and stops when the order is cancelled. Then it calls `giveOrderNumber`, and logs the number that this returns. (Number first would number a cancelled order.)
- Without a number, `announce` stops: no `order.placed` and no `order.finished_late`, so that the repair sends them later. Its callers answer `unclear` then. Today its `false` means `not_for_order`, so it needs a third answer.
- `order-number-readers.spec.ts` expects that the checkout gives no number. PR 5 must block the counter in it.

**Condition for PR 6:** PR 4 is live before the switch, because `/store` answers will carry `null`.

Order: 1, 2, then 3 and 4 side by side, 5, 6. Database review for 1, 2, 5 and 6; security review for 3 and 5. Before PR 6 is released: on, off and a restore on staging.

## 10. Questions for the owner

| Question | Recommended default |
|---|---|
| Should numbers start again each year, or carry a year (`2027-00042`)? | **No.** One running number: short on the phone, and couriers and tracking accept digits only. Ask the accountant; a year can be added later in front of the printed number |
| An order can get its number later than it was made: a draft from last week, a repaired payment. Its invoice then has an older date than the invoice before it. Print the date the number was given? | **Keep the order date for now**, and ask the accountant. Another date needs one more stored value |
| Are staff fine with `#-12` for a draft? | **Yes.** A number that looks real would be read out to customers |
| Is it enough to explain the old gaps with a note? | **Yes:** "failed payment attempts and deleted drafts, before number N" |

## 11. Left out on purpose

A stored invoice table, credit notes with their own numbers, gap-free quotation and ticket numbers, number formats in the settings, filling old gaps.
