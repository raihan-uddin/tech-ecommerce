# Order and invoice numbers without gaps (issue 2271)

**Status:** design, nothing built. A database design review comes before any code.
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

50 source files (backend, admin screens, storefront; tests not counted) read `display_id`. The groups:

| Place | Use | With a negative number |
|---|---|---|
| Storefront: confirmation, account, return, warranty | Shown | Must not be shown (§5.4) |
| Storefront search in the account | Part of the number | Finds nothing useful |
| Guest tracking (`lookupInput`, `parseOrderNumber`) | Read: 1 to 9 digits, above 0 | Cannot be found, which is right |
| Emails, SMS texts (`order_no`), staff emails | Shown, in subjects too | Must not be sent (§5.4) |
| Invoice PDF, parcel label | Printed | Refused (§5.4) |
| Courier booking (`parcelOf`: `1042`, `1042-2`) and callbacks (`bookedParcel`) | Sent, then read back: digits only | Refused (§5.4) |
| Our admin: order queue, cash on delivery, shipments, unsettled payments, personal data | Shown | Shown as it is |
| Medusa's admin: list, detail, search, drafts, customer page, export | Shown and searched | Shown as it is |
| CSV exports, activity log | Written | Written as it is |
| Google Analytics and Meta (`purchase.<number>`) | Id of the purchase | Sent for placed orders only |
| `book-recorded-cash` script, runbook queries | Read | Digits only |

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
| `first_number` | integer, not null | First number of the gap-free series, for the check in §5.5. `> 0` |
| `last_number` | integer, not null | Highest number given. `>= first_number - 1` |
| `spare` | integer[], not null, default `{}` | Numbers that came back (§5.3) |
| `created_at`, `updated_at`, `deleted_at` | timestamptz | Medusa's usual columns |

On Medusa's `order` table: a unique index on `display_id` `where display_id > 0`, deleted orders included. It is the second lock against duplicates. Medusa's own index on the column is not unique.

Not stored twice: the number lives on the order only. The counter knows the last one, not which order has it.

### 5.3 Giving the number

`giveOrderNumber(orderId)`, one short transaction:

1. Lock the order's row. It has a number above 0 already: answer that one, change nothing.
2. Lock the counter row. Take the smallest number in `spare`, else `last_number + 1`.
3. Save the counter and `order.display_id`. Commit.

| Case | Result |
|---|---|
| Two orders at once | The second waits for the counter row, about a millisecond, and gets the next number |
| Server stops before the commit | Neither is saved. No gap. The order is still without a number |
| Server stops after the commit | The order is there and has its number. The repairs of today go on from there |
| Called twice for one order | The same number |

**Lock order:** turn → cart → refund → order → **counter**. The counter is always last, and no gateway, email or other lock is asked while it is held.

**Coming back.** One Medusa step follows ours in the checkout: releasing the cart's lock. If Redis is lost right there, Medusa deletes the order. Our step then has an undo: it puts the number into `spare` and gives the order a temporary one. Nobody has seen that number, because the messages wait for the end of the workflow. The next order takes it.

### 5.4 Who calls it

| Caller | When |
|---|---|
| Checkout, `orderCreated` hook (`payment-matches-shipping.ts`) | Last thing in the hook, after the payment is confirmed. Same for cash, showroom and online |
| `convertDraftOrderWithPaymentWorkflow` | A new last step. It must not fail: the payment opened just before it has no undo |
| `announce` in `finish-paid-order.ts` | Before `order.placed`. Covers the repair, the payment check and a payment that staff counted |
| `order.placed` subscribers that send messages | First line. Normally it changes nothing |
| Job `unfinished-orders` (every 10 minutes) | Finished orders without a number, older than 10 minutes |

Rules:

- **Placing an order never fails because of the number.** An error in the hook would undo a paid order. The step tries a few times, writes a log line and goes on; the subscriber or the job gives the number later.
- "Finished" means: not a draft, not deleted, not cancelled, and with a payment record or nothing to pay (`NO_PAYMENT` in `unfinished-orders.ts`).
- An order that was never finished gets no number. Staff cancel it as today, and it leaves no gap.
- Customer pages show no number while it is below 0. Messages wait. Invoice, label and courier booking answer 409 "this order is not finished".
- Staff see a draft as `#-12`. It is short, clearly not an order number, and still searchable.
- A new way to make orders (the counter sale of #400) has to call it before `order.placed`.

### 5.5 Check

The same job compares the numbers from `first_number` to `last_number` with the orders and `spare`. A missing number sends one `[jobs] ALERT` email. It repairs nothing. It also catches an order deleted by hand in the database.

## 6. Existing orders, switch and way back

**Numbers already given never change.** Drafts from before keep their number too, also when they are converted. The gaps of the past stay: filling them would put new invoices between old ones.

`deploy.sh` migrates while the old release still serves, and it goes back to the old release by itself when a check fails. The old code would leave orders with negative numbers. So the migration only creates the empty table, and a script makes the switch.

| Step | What happens |
|---|---|
| 1. Release | The table is created. The code is there. No counter row: everything works as today |
| 2. Switch **on** (`medusa exec`, by `deploy.sh` after the release is live; safe to repeat) | One transaction: lock the `order` table against new rows, stop if a number is there twice, create the unique index, write the counter row with the highest number in `display_id`, let the sequence count down from -1 |
| New installation | `seedStore` does the same. The first order is number 1. Tests get it too |

The switch waits at most 5 seconds for its lock. If it does not get it, nothing has changed and it runs again. `ALTER SEQUENCE … RESTART` is transactional ([docs, 17](https://www.postgresql.org/docs/17/sql-altersequence.html)) and needs the owner of the sequence, which is the role that runs the migrations. **To confirm** on a copy of the live shop.

A checkout that is under way during the switch keeps its old number. If it fails, that is the last old gap, before `first_number`.

**Way back:** the script's **off**, run from the new release before the older one is deployed: every order below 0 gets a real number, the sequence counts up again from the last number, the counter row and the index go. Numbers that customers have stay. A line in `docs/runbooks/rollback.md` is part of the build. The table's `down` runs only after "off".

**Backup and move to Postgres 18 (#2042):** the counter, the sequence and the orders are in one database, so a restore has them from one moment. A restore to an older backup can give numbers again that customers already have. That is so today; the restore runbook gets a line to raise `last_number` first.

## 7. What a Medusa upgrade can break

| Change in Medusa | What protects us |
|---|---|
| The `orderCreated` hook goes or moves. It is marked internal | Boot fails when the hook is missing, as for our other hooks. The spec in §8 |
| The sequence is renamed, or a migration sets it | The switch and the spec fail; the job finds orders without a number |
| `display_id` becomes unique, or must be positive | Unique is fine: temporary numbers are unique too. Positive would stop us: read the order module's migrations at each upgrade (`medusa-upgrade.md`) |
| A new step after our hook | The undo gives the number back |

## 8. Tests

**Tried with a prototype on 31 Dec 2026** (not in the repo; SSLCOMMERZ mocked):

| Case | Result |
|---|---|
| Order 1, then three failed or cancelled tries, then paid | -4 while the gateway was asked, then **2**, also in the answer to the shop |
| Six checkouts at the same moment | 3 to 8, each once |
| Releasing the cart's lock fails | Order undone, 9 came back, the next order got 9 |
| Transaction rolled back | Counter and order unchanged |
| One order numbered three times at once | The same number each time |
| Switched back | The next order got the next number from Medusa's sequence |

**Needed in the build:** the cases above as a spec, for cash, showroom, bKash and SSLCOMMERZ, plus:

- a draft that is deleted (no gap), converted (next number), and one from before the switch (keeps its number);
- the repair, the payment check and a payment counted by staff;
- the number step fails: the paid order stays, no message goes out with a number below 0, the job gives the number;
- an order cancelled by the customer keeps its number; a never finished one gets none;
- switch on twice, off, and on again; a duplicate stops it;
- invoice, label and booking refuse an order without a number; tracking does not find it;
- the check reports a number that was removed by hand;
- a full run of the existing payment specs. Some expect fixed numbers.

## 9. Questions for the owner

One series per shop is settled: each client has its own installation.

| Question | Recommended default |
|---|---|
| Should numbers start again each year, or carry a year (`2027-00042`)? | **No.** One running number: short on the phone, and couriers and tracking accept digits only. Ask the accountant; a year can be added later in front of the printed number |
| An order can get its number later than it was made: a draft from last week, a repaired payment. Its invoice then has an older date than the invoice before it. Print the date the number was given? | **Keep the order date for now**, and ask the accountant. Another date needs one more stored value |
| Are staff fine with `#-12` for a draft? | **Yes.** A number that looks real would be read out to customers |
| Is it enough to explain the old gaps with a note? | **Yes:** "failed payment attempts and deleted drafts, before number N" |

## 10. Left out on purpose

A stored invoice table, credit notes with their own numbers, gap-free quotation and ticket numbers, number formats in the settings, filling old gaps.
