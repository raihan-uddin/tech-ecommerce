# Purchase orders (issue 423)

**Status:** design, waiting for the lead. No module, migration, route or screen until this note is accepted.

A purchase order is the shop's own order to a supplier: lines, a cost, freight, one expected day, one location, and a status. This issue stores that and moves the status. It does not receive goods into stock.

## What already exists

Nothing in this database is a purchase order. Checked the custom modules and their migrations on `main` (`e14cb6010`).

| Table | What it holds | Why it stays as it is |
|---|---|---|
| `expected_restock` | variant, quantity, a day, a free-text supplier name, a reference, status `open` / `received` / `cancelled` | The storefront "Expected" date reads this table only. **This issue does not read it, write it, copy it or drop it.** |
| `variant_cost` | One cost per variant, including a future source `po_landed` | Not a purchase order. Issue 426 writes the cost. |
| `reorder_point` | A stock threshold | Not an order. Issue 433 suggests reorders. |
| Medusa `inventory_level` | Units at a location | Receiving (issue 430) is what changes it, and that path takes `withStockLock`. |
| `supplier` (issue 420, not on `main` yet) | Who the shop buys from | This order points at that id. It does not copy the name. |

Medusa's `incoming_quantity` stays unused.

The issue text asks for a migration of expected-restock rows, and for the storefront to read open purchase orders. **That is not this design.** The lead's brief for this session: do not move or change the expected-restock records. Open expected dates on the storefront keep coming from `expected_restock` alone. A purchase order's `expected_date` is staff data on the order.

## Module `purchase-order`

One new Medusa module. New tables only. Migration `Migration20261225150000` (check the stamp against `main` again before the code PR; it must not collide with issue 420's `Migration20261225140000` or any later stamp). `down` drops both tables and the sequence. No change to an existing table or an old migration.

Depends on the supplier id from issue 420. The code PR waits until that module is on `main`. There is no foreign key across modules.

### `purchase_order`

| Column | Type | Rule |
|---|---|---|
| `id` | text | prefix `po`, primary key |
| `number` | text | `PO-YYYY-NNNN`. Year in Asia/Dhaka. The sequence `purchase_order_no_seq` is global, padded to 4 digits, and grows past 9999. Same idea as `contact_ticket_no_seq` |
| `supplier_id` | text | `supplier.id` from module `supplier`. No foreign key |
| `status` | text | `draft`, `sent`, `confirmed`, `partially_received`, `received`, `closed`. Default `draft` |
| `currency_code` | text | three lower-case letters. Copied from the supplier when the draft is created. Editable while `draft` |
| `fx_rate` | `numeric(18,6)` | How many whole taka one major unit of `currency_code` is worth. Check `> 0`. A `bdt` order must be `1` |
| `freight_amount` | integer | Major units of `currency_code` (whole taka, or whole units of the other currency). Check `>= 0`. Default 0 |
| `expected_date` | text, null | `YYYY-MM-DD`. Required before `sent`. Today or later, in Asia/Dhaka, when leaving `draft` |
| `location_id` | text, null | Medusa `stock_location.id`. No foreign key. Required before `sent`, and the location must exist |
| `sent_at`, `confirmed_at`, `received_at`, `closed_at` | timestamptz, null | Set once, when the status first reaches that point |
| `created_at`, `updated_at`, `deleted_at` | timestamptz | Medusa's own |

Indexes, all `where deleted_at is null`:

- unique on `number`
- index on `supplier_id`
- index on `status`

No index is added for the storefront. The storefront does not query this table.

### `purchase_order_line`

| Column | Type | Rule |
|---|---|---|
| `id` | text | prefix `pol`, primary key |
| `purchase_order_id` | text | `purchase_order.id` in this module |
| `variant_id` | text | Medusa `product_variant.id`. No foreign key. The variant must exist, and its product must be one this supplier supplies (issue 420) |
| `quantity` | integer | Check `> 0` and `<= 100000` |
| `unit_cost` | integer | Major units of the order's currency. Check `>= 0` |
| `received_quantity` | integer | Default 0. Check `>= 0` and `received_quantity <= quantity` |
| `created_at`, `updated_at`, `deleted_at` | timestamptz | Medusa's own |

Indexes, all `where deleted_at is null`:

- unique on `(purchase_order_id, variant_id)`
- index on `variant_id`

Lines are added and edited only while `draft`. After `sent`, the only line change is `received_quantity`.

## Statuses

Forward only. A status is not moved backward.

| From | To | When |
|---|---|---|
| `draft` | `sent` | At least one line, a supplier, a currency, a rate, an expected day and a location |
| `sent` | `confirmed` | Staff confirm the supplier accepted it |
| `confirmed` | `partially_received` | Some units are marked received, and not all of them |
| `confirmed` or `partially_received` | `received` | Every line has `received_quantity = quantity`. Sets `received_at` |
| `received` or `partially_received` | `closed` | Staff close it, including a delivery that will not be completed. Sets `closed_at` |

A `draft` can be archived (soft-deleted). `sent` and later cannot; they are closed instead.

`received_quantity` is a number staff record so the status can change. **Writing it does not change `inventory_level`, reservations, `incoming_quantity` or `expected_restock`.** Issue 430 is the receive screen: it is what adds stock, under `withStockLock`, and what creates serials.

## Staff API, after this design is accepted

Same keys as issue 420. Deny by default.

| Route | Key | Audit action |
|---|---|---|
| `GET /admin/purchase-orders` | `purchasing.view` | — |
| `GET /admin/purchase-orders/:id` | `purchasing.view` | — |
| `POST /admin/purchase-orders` | `purchasing.edit` | `purchase_order.create` |
| `POST /admin/purchase-orders/:id` | `purchasing.edit` | `purchase_order.update` (draft fields and lines) |
| `POST /admin/purchase-orders/:id/send` | `purchasing.edit` | `purchase_order.send` |
| `POST /admin/purchase-orders/:id/confirm` | `purchasing.edit` | `purchase_order.confirm` |
| `POST /admin/purchase-orders/:id/receive` | `purchasing.edit` | `purchase_order.receive` (the quantities and the new status; not a stock movement) |
| `POST /admin/purchase-orders/:id/close` | `purchasing.edit` | `purchase_order.close` |
| `POST /admin/purchase-orders/:id/archive` | `purchasing.edit` | `purchase_order.archive` (draft only) |

Unit cost, freight and the rate are in the activity log. They are never on the Store API or in search. They are not a customer's data. The code PR adds a privacy-map row next to the supplier row.

Tests cover every transition, a refused backward move, a short close from `partially_received`, a duplicate variant on one order, a variant the supplier does not supply, a `bdt` order whose rate is not 1, and a role without the key (403). One test shows an `expected_restock` row is byte-for-byte unchanged by a create, a receive and a close.

## Admin screen, after this design is accepted

A new page `apps/backend/src/admin/routes/purchase-orders`. List by status, and one order. English and বাংলা. Tokens only. Figma B10 (150:2025). No storefront change.

## Left to other issues

- Supplier records: issue 420. This order only stores `supplier_id`.
- Landed cost and `variant_cost`: issue 426. Freight and unit cost sit here so that issue can read them. This issue does not allocate them.
- Scanning a receipt into stock: issue 430.
- Drafting an order from a forecast: issue 433.
- Owner approval above a threshold, and the owner app: issue 455. That issue adds its own table. It does not add a column here.

## Line for HANDOFF (the lead pastes it; this PR does not edit that file)

Purchase orders (issue 423): module `purchase-order`, tables `purchase_order` and `purchase_order_line`, statuses draft → sent → confirmed → partially received → received → closed. Recording a received quantity does not change stock. `expected_restock` is not read or written; the storefront Expected date still comes only from that table.
