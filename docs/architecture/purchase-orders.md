# Purchase orders (issue 423)

**Status:** design. The database review of 25 Dec 2026 is worked in. Not built: no module, migration, route or screen yet. The code waits until issue 420 is on `main`.

A purchase order is the shop's own order to a supplier: lines, a cost, freight, one expected day, one location, and a status. This issue stores that and moves the status up to `confirmed` or `cancelled`. Receiving is issue 430.

## What already exists

Nothing in this database is a purchase order. Checked the custom modules and their migrations on `main` (`cb293dc2d`).

| Table                                     | What it holds                                                                                              | Why it stays as it is                                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `expected_restock`                        | variant, quantity, a day, a free-text supplier name, a reference, status `open` / `received` / `cancelled` | The storefront "Expected" date reads this table only. **This issue does not read it, write it, copy it or drop it.** |
| `variant_cost`                            | One cost per variant in whole taka (`cost_amount` is an integer), including a future source `po_landed`    | Not a purchase order. Issue 426 writes the cost.                                                                     |
| `reorder_point`                           | A stock threshold                                                                                          | Not an order. Issue 433 suggests reorders.                                                                           |
| Medusa `inventory_level`                  | Units at a location                                                                                        | Receiving (issue 430) is what changes it, and that path takes `withStockLock`.                                       |
| `supplier` (issue 420, not on `main` yet) | Who the shop buys from                                                                                     | A draft points at that id only. The name is copied when the order is sent: see "What the order keeps".               |

Medusa's `incoming_quantity` stays unused.

The issue text asks for a migration of expected-restock rows, and for the storefront to read open purchase orders. **That is not this design** (lead's decision, 25 Dec 2026): the expected-restock records are not moved or changed, so two parts of issues 423 and 417 stay open: the shop's date from open purchase orders, and moving the records. Open expected dates on the storefront keep coming from `expected_restock` alone. A purchase order's `expected_date` is staff data on the order.

## Module `purchase-order`

One new Medusa module. New tables only. Migration `Migration20261225150000` (check the stamp against `main` again before the code PR; it must not collide with issue 420's `Migration20261225140000` or any later stamp). `down` drops both tables and the sequence, and with them **every purchase order ever made**: the migration says so in a comment, and nobody runs it on a shop with orders without a backup. No change to an existing table or an old migration.

Depends on the supplier id from issue 420. The code PR waits until that module is on `main`. There is no foreign key across modules.

### `purchase_order`

| Column                                                                | Type                        | Rule                                                                                                                                                                                                        |
| --------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                                  | text                        | prefix `po`, primary key                                                                                                                                                                                    |
| `number`                                                              | text                        | `PO-YYYY-NNNN`. Year in Asia/Dhaka. The sequence `purchase_order_no_seq` is global, padded to 4 digits, and grows past 9999. Same idea as `contact_ticket_no_seq`                                           |
| `supplier_id`                                                         | text                        | `supplier.id` from module `supplier`. No foreign key                                                                                                                                                        |
| `status`                                                              | text                        | `draft`, `sent`, `confirmed`, `partially_received`, `received`, `closed`, `cancelled`. Default `draft`                                                                                                      |
| `currency_code`                                                       | text                        | three lower-case letters. Copied from the supplier when the draft is created. Editable while `draft`                                                                                                        |
| `fx_rate`                                                             | numeric (`bigNumber`), null | How many taka one unit of `currency_code` is worth, at most 6 decimals. Always `1` for `bdt`. Empty in a draft in another currency until somebody enters it; required before `sent`, and fixed from then on |
| `freight_amount`                                                      | numeric (`bigNumber`)       | In `currency_code`, at most 2 decimals; whole for `bdt`. Default 0                                                                                                                                          |
| `expected_date`                                                       | text, null                  | `YYYY-MM-DD`. Required before `sent`. Today or later, in Asia/Dhaka, when leaving `draft`                                                                                                                   |
| `location_id`                                                         | text, null                  | Medusa `stock_location.id`. No foreign key. Required before `sent`, and the location must exist                                                                                                             |
| `supplier_name`                                                       | text, null                  | Copied from the supplier when the order is sent. Empty in a draft                                                                                                                                           |
| `cancel_reason`                                                       | text, null                  | 1–500 characters, required to cancel                                                                                                                                                                        |
| `sent_at`, `confirmed_at`, `received_at`, `closed_at`, `cancelled_at` | timestamptz, null           | Set once, when the status first reaches that point                                                                                                                                                          |
| `created_at`, `updated_at`, `deleted_at`                              | timestamptz                 | Medusa's own                                                                                                                                                                                                |

Named checks:

| Check                                 | Rule                                                                                                                                                        |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `purchase_order_status_check`         | `status` is one of the seven above                                                                                                                          |
| `purchase_order_currency_code_check`  | `currency_code ~ '^[a-z]{3}$'`                                                                                                                              |
| `purchase_order_fx_rate_check`        | `fx_rate > 0 and fx_rate <= 1000000 and fx_rate = round(fx_rate, 6)`                                                                                        |
| `purchase_order_bdt_rate_check`       | `currency_code <> 'bdt' or (fx_rate is not null and fx_rate = 1)`                                                                                           |
| `purchase_order_freight_amount_check` | `freight_amount >= 0 and freight_amount <= 1000000000 and freight_amount = round(freight_amount, 2)`                                                        |
| `purchase_order_bdt_freight_check`    | `currency_code <> 'bdt' or freight_amount = trunc(freight_amount)`                                                                                          |
| `purchase_order_expected_date_check`  | `expected_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`, as in `expected_restock`                                                                                  |
| `purchase_order_sent_check`           | `status = 'draft' or (sent_at is not null and supplier_name is not null and fx_rate is not null and expected_date is not null and location_id is not null)` |
| `purchase_order_cancelled_check`      | `(status = 'cancelled') = (cancelled_at is not null) and (status <> 'cancelled' or cancel_reason is not null)`                                              |
| `purchase_order_cancel_reason_check`  | `char_length(cancel_reason) between 1 and 500`                                                                                                              |

Indexes, all `where deleted_at is null`:

- unique on `number`
- index on `supplier_id`
- index on `status`

No index is added for the storefront. The storefront does not query this table.

### `purchase_order_line`

| Column                                   | Type                  | Rule                                                                                                                                                                                                          |
| ---------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                     | text                  | prefix `pol`, primary key                                                                                                                                                                                     |
| `purchase_order_id`                      | text                  | `purchase_order.id` in this module. Foreign key `purchase_order_line_purchase_order_id_foreign`, `on update cascade on delete cascade`: a line is nothing without its order. No route really deletes an order |
| `variant_id`                             | text                  | Medusa `product_variant.id`. No foreign key. The variant must exist, and its product must be one this supplier supplies (issue 420)                                                                           |
| `sku`, `title`                           | text, null            | The variant's SKU and the product's title, copied when the order is sent. Empty in a draft                                                                                                                    |
| `quantity`                               | integer               | 1 to 100000                                                                                                                                                                                                   |
| `unit_cost`                              | numeric (`bigNumber`) | In the order's currency, at most 2 decimals (12.35 fits); whole for `bdt`                                                                                                                                     |
| `received_quantity`                      | integer               | Default 0. Only issue 430 writes it                                                                                                                                                                           |
| `created_at`, `updated_at`, `deleted_at` | timestamptz           | Medusa's own                                                                                                                                                                                                  |

Named checks:

| Check                                         | Rule                                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| `purchase_order_line_quantity_check`          | `quantity > 0 and quantity <= 100000`                                            |
| `purchase_order_line_unit_cost_check`         | `unit_cost >= 0 and unit_cost <= 1000000000 and unit_cost = round(unit_cost, 2)` |
| `purchase_order_line_received_quantity_check` | `received_quantity >= 0 and received_quantity <= quantity`                       |

Indexes, all `where deleted_at is null`:

- unique on `(purchase_order_id, variant_id)`
- index on `variant_id`

Lines are added and edited only while `draft`.

### Amounts

- `model.bigNumber()` makes two columns: `unit_cost numeric` and `raw_unit_cost jsonb` (the same for `freight_amount` and `fx_rate`). The value is the same number twice; Medusa reads the `raw_` one. The migration and its snapshot have both. SQL written by hand sets both, as `setStocked` in `lib/stock-transaction.ts` does. The checks are on the numeric column.
- The generated type is plain `numeric`, without a precision. The checks above hold the number of decimals, so the snapshot and the table agree. They refuse a value with too many decimals; `numeric(18,6)` would round it silently.
- **Whole taka on a line:** a line does not know its order's currency, so no check of the database can hold this one. The workflow does, under the lock of the order, when a line is saved, when the currency of a draft is changed, and again when the order is sent.
- Nothing is rounded here. Issue 426 works out the landed cost and rounds **once, at the end**, to the whole taka of `variant_cost.cost_amount`.

### What the order keeps

When it is sent, the order takes a copy of the supplier's name, and each line of the SKU and the title: it is what the supplier was sent. A later change of the supplier or the product does not change it.

After that a deleted variant, location or supplier takes nothing away: the order and its lines stay and still open, also with no name left to look up (a deleted location is shown as such). There is no clean-up subscriber for these tables. A **draft** is checked again when it is sent: a supplier that is archived, or a variant or location that is gone, is named and the draft is not sent.

## Statuses

Forward only. A status is not moved backward.

| From                                | To                   | When                                                                                                                                     | Issue |
| ----------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `draft`                             | `sent`               | At least one line, a live supplier, a currency, a rate, an expected day and a location. Copies the names                                 | 423   |
| `sent`                              | `confirmed`          | Staff confirm the supplier accepted it                                                                                                   | 423   |
| `sent` or `confirmed`               | `cancelled`          | The supplier refused it, or the shop no longer wants it. A reason is required                                                            | 423   |
| `confirmed`                         | `partially_received` | Some units are received, and not all of them                                                                                             | 430   |
| `confirmed` or `partially_received` | `received`           | Every line has `received_quantity = quantity`. Sets `received_at`                                                                        | 430   |
| `received` or `partially_received`  | `closed`             | Staff close it, including a delivery that will not be completed. Sets `closed_at`                                                        | 430   |
| `confirmed`                         | `closed`             | Only for an order whose units staff already put into stock by hand. Adds no stock, leaves `received_quantity` as it is, sets `closed_at` | 430   |

A `draft` can be archived (soft-deleted). An order that was sent cannot; it is cancelled, or later closed. A cancelled order is history: nothing about it can be changed, except that the text of its reason can be replaced by a neutral one on request, because it can name a person.

**Receiving is left to issue 430.** This issue has no `/receive` route, and none that sets `received_quantity`, `partially_received`, `received` or `closed`: closing comes with issue 430, also for a `confirmed` order that arrived before it. Issue 430 writes the quantity and the stock in one transaction (`inStockTransaction` under `withStockLock`), so nothing can be added twice. Nothing in this issue changes `inventory_level`, reservations, `incoming_quantity` or `expected_restock`.

### One change at a time

Every write on an order (the draft and its lines, send, confirm, cancel, archive) runs in one database transaction: lock the order's row (`select … for update`), read the status again, check it, write, and write the activity entry **last** in the same transaction (`recordAuditInTransaction`; it holds the log's shop-wide lock until the commit). Two people who press "Send" and "Cancel" at once get one change and one clear refusal, never both. Without its activity entry nothing is saved.

## Staff API, after this design is accepted

Same keys as issue 420, and `cost.view` where a cost is written. Deny by default.

| Route                                     | Key                               | Audit action                                     |
| ----------------------------------------- | --------------------------------- | ------------------------------------------------ |
| `GET /admin/purchase-orders`              | `purchasing.view`                 | —                                                |
| `GET /admin/purchase-orders/:id`          | `purchasing.view`                 | —                                                |
| `POST /admin/purchase-orders`             | `purchasing.edit` and `cost.view` | `purchase_order.create`                          |
| `POST /admin/purchase-orders/:id`         | `purchasing.edit` and `cost.view` | `purchase_order.update` (draft fields and lines) |
| `POST /admin/purchase-orders/:id/send`    | `purchasing.edit`                 | `purchase_order.send`                            |
| `POST /admin/purchase-orders/:id/confirm` | `purchasing.edit`                 | `purchase_order.confirm`                         |
| `POST /admin/purchase-orders/:id/cancel`  | `purchasing.edit`                 | `purchase_order.cancel`                          |
| `POST /admin/purchase-orders/:id/archive` | `purchasing.edit`                 | `purchase_order.archive` (draft only)            |

### Who sees a cost

- `unit_cost` and `freight_amount` are cost prices. They join `COST_FIELDS` in `lib/rbac/guard.ts`, so every admin answer and the export of the activity log leave them out for a role without `cost.view`. `COST_FIELDS` compares whole names, so `raw_unit_cost` and `raw_freight_amount` join it too: they hold the same amount.
- A role that has `purchasing.edit` but not `cost.view` (only a role the shop made itself) can send, confirm, cancel and archive an order. It cannot write a draft: it would save costs that it may not see.
- `purchasing.edit` belongs to the Manager; `cost.edit` stays with the Owner only. So issue 426 **must not change `variant_cost` through a purchase order without a decision** about who may cause that.
- None of this is on the Store API or in search.

### Staff limited to one location

The rule of stock writes applies (`stockAt` in `lib/rbac/route-table.ts`, `outsideOwnLocation` in `lib/rbac/guard.ts`):

- They see and change only orders for their own location: the list is filtered on the server, another location's order is "not found", and a write on it is refused (403) and logged, as every stock write is.
- They must name their own location when they make an order. An order without a location is not theirs.
- A change is checked against the location the order has **and** the one in the request, so an order cannot be moved away or pulled in.

### Activity log

- An entry holds the number, the status and the fields that changed. For lines: **the changed lines only**, each with its variant, what happened (added, changed, removed) and the old and new quantity.
- A cost is logged as `"changed"`, without the amount, old or new. The same for the freight. The rate is not a cost price and is logged with its value.
- An entry stays under 16 KB, the limit of `lib/audit/record.ts` (`MAX_STORED_JSON`), above which only the beginning is kept. So it lists at most 100 lines (about 130 characters each) and says how many more there were.
- A cancellation is logged without the text of its reason, which stays on the order: the text can name a person, and an entry can never be changed.
- Every write route is listed in `SELF_AUDITED` (`lib/audit/core-writes.ts`). Without that the generic entry would store the whole request, amounts included.

## What the code PR changes besides the module

Nothing here is written down as done before the code is there.

| Place                                                                                            | Change                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/rbac/guard.ts`                                                                              | The four names in `COST_FIELDS`                                                                                                                                                                                                     |
| `lib/rbac/route-table.ts`, `lib/rbac/menu.ts`, `docs/staff-guide/11-menu-by-role.md` (and `bn/`) | The routes with their keys and location; the menu link and who sees it                                                                                                                                                              |
| `docs/architecture/data-model.md`                                                                | A section for the two tables; §5 purchase orders no longer in "Left out on purpose" (landed cost stays); the note at `expected_restock` that purchase orders replace it: not yet                                                    |
| `docs/privacy-data-map.md`                                                                       | A row in §7: the supplier's name copied onto an order and the reason of a cancellation, both of which can name a person; admin API only; kept with the order; not in the activity log except the supplier's name in its own entries |

No new rights and no role step: both keys come with issue 420.

## Tests

- Every transition of this issue, and every refused one: backward, from `cancelled`, and any change of a sent order's lines, rate or amounts.
- Send and cancel at the same moment: one of them wins, one activity entry.
- The status and the activity entry are saved together: when the entry fails, the status is the old one.
- A cost of 12.35 in another currency is stored and returned exactly; 12.355 is refused; 12.35 on a `bdt` order is refused on a line, for the freight, and when a draft's currency is changed to `bdt`.
- A `bdt` order whose rate is not 1 is refused; an order in another currency without a rate cannot be sent.
- Each named check refuses its bad value when it is written past the API.
- Without `cost.view`: no `unit_cost`, `freight_amount` or `raw_` twin in the list, in one order, or in the answer to a write. The same for the activity log and its export.
- A change of 300 lines gives one entry under 16 KB, not cut, with no amount in it.
- The supplier's name, SKU and title stay as sent after the supplier and the product are renamed; an order still opens after its variant, location and supplier are deleted; a draft with one of them gone is not sent and says why.
- Staff limited to a location: list, read, create, change and move, for their own location and for another.
- A duplicate variant on one order, a variant the supplier does not supply, and a role without the key (403).
- An `expected_restock` row and the shop's expected date are unchanged by a create, a send, a confirm and a cancel, also when the order's date is earlier.

## Admin screen, after this design is accepted

A new page `apps/backend/src/admin/routes/purchase-orders`. List by status, and one order. English and বাংলা. Tokens only. Figma B10 (150:2025). No storefront change.

At the expected date the screen says, in both languages: "This date is for staff only. It does not appear in the shop. To show a date in the shop, add an expected restock on the product." The বাংলা text gets its own review in the code PR.

## Left to other issues

- Supplier records: issue 420. This order stores `supplier_id`, and the name from the moment it is sent.
- Landed cost and `variant_cost`: issue 426. Freight and unit cost sit here so that issue can read them. This issue does not allocate them. Who may cause a change of a cost price is a decision for that issue.
- Receiving into stock, and closing an order: issue 430. Until it is there, an order that has arrived stays `confirmed`, and staff put the units into stock as they do today. Until then staff do not cancel an order that has arrived; the order screen says so. Issue 430 must therefore offer a way to close such an order **without** adding its units again. Issue 430 records on such an order that its stock was entered by hand, so that landed cost (426) and the forecast (433) do not read `received_quantity` 0 as "never arrived". If that needs a column, issue 430 adds it.
- The shop's expected date from open purchase orders, and moving the expected-restock records: open in issues 423 and 417.
- Drafting an order from a forecast: issue 433.
- Owner approval above a threshold, and the owner app: issue 455. That issue adds its own table. It does not add a column here.

## Line for HANDOFF (the lead pastes it; this PR does not edit that file)

Purchase orders (issue 423): module `purchase-order`, tables `purchase_order` and `purchase_order_line`, statuses draft → sent → confirmed, cancelled from sent or confirmed; receiving and closing come with issue 430. `unit_cost` and `freight_amount` need `cost.view`. `expected_restock` is not read or written; the storefront Expected date still comes only from that table.
