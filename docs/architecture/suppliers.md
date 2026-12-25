# Suppliers (issue 420)

**Status:** design, waiting for the lead. No module, migration, route or screen until this note is accepted.

Staff records of who the shop buys from, and which products each one supplies. Currency is the supplier's usual currency. The rate for a given purchase is on the purchase order (issue 423), not here.

## What already exists

Nothing in this database is a supplier record. Checked the custom modules and their migrations on `main` (`e14cb6010`).

| Table | What it holds | Why it stays as it is |
|---|---|---|
| `expected_restock` | A free-text `supplier_name` and a `reference` on a stock promise | Not a directory. Not read or written by this work. |
| `variant_cost` | One cost per variant. `source` may be `po_landed` | No supplier. Landed cost is issue 426. |
| `reorder_point` | A stock threshold per variant | Not a supplier. Forecasts are issue 433. |
| `brand` | The maker shown on the product | Not who the shop buys from. |
| Medusa `customer` | Shoppers | The old import mixed the two. These records do not. |

No prices are stored here. The public repo must not gain a real company name, a phone number or a price.

## Module `supplier`

One new Medusa module. New tables only. Migration `Migration20261225140000` (check the stamp against `main` again before the code PR; it must be unique). `down` drops the two tables. No change to an existing table or an old migration.

### `supplier`

| Column | Type | Rule |
|---|---|---|
| `id` | text | prefix `sup`, primary key |
| `name` | text | 1–120 characters, trimmed |
| `contact_name` | text, null | the person, 1–80 characters |
| `phone` | text, null | 1–30 characters. Not forced into a Bangladesh mobile: a supplier can be abroad |
| `terms` | text, null | 1–1000 characters (payment terms in the shop's own words) |
| `currency_code` | text | three lower-case letters, default `bdt` |
| `lead_time_days` | integer | 0–365, default 0 |
| `created_at`, `updated_at`, `deleted_at` | timestamptz | Medusa's own. A removed supplier is soft-deleted |

Indexes, all `where deleted_at is null`:

- unique on `lower(name)`
- Medusa's usual `deleted_at` index

### `supplier_product`

Which products this supplier sells to the shop. No price column.

| Column | Type | Rule |
|---|---|---|
| `id` | text | prefix `suppr`, primary key |
| `supplier_id` | text | `supplier.id` in this module (a real link inside the module) |
| `product_id` | text | Medusa `product.id`. No foreign key: another module's table |
| `created_at`, `updated_at`, `deleted_at` | timestamptz | Medusa's own |

Indexes, all `where deleted_at is null`:

- unique on `(supplier_id, product_id)`
- index on `product_id` (who supplies this product)

A product id that is not a live product is refused. Deleting a product soft-deletes its rows here, the same way `reorder-point-cleanup` does for reorder points. Deleting a supplier soft-deletes its product rows.

## Staff API, after this design is accepted

New routes only. Deny by default in the RBAC table.

| Route | Key | Audit action |
|---|---|---|
| `GET /admin/suppliers` | `purchasing.view` | — |
| `POST /admin/suppliers` | `purchasing.edit` | `supplier.create` |
| `POST /admin/suppliers/:id` | `purchasing.edit` | `supplier.update` |
| `POST /admin/suppliers/:id/archive` | `purchasing.edit` | `supplier.archive` |
| `POST /admin/suppliers/:id/products` | `purchasing.edit` | `supplier.product_add` |
| `POST /admin/suppliers/:id/products/:product_id/remove` | `purchasing.edit` | `supplier.product_remove` |

New keys, added as lines in `packages/permissions` and the role seed. Owner passes every check. Default holders, same people who already see cost:

- `purchasing.view`: Owner, Manager, Accounts, Developer
- `purchasing.edit`: Owner, Manager

Sales, showroom, warehouse and support do not get them. A name, a contact and a phone are purchasing data: they are in the activity log, they are never on the Store API or in search, and they are not part of a customer's export or erase. The code PR adds that row to `docs/privacy-data-map.md`.

Tests: a role without the key gets 403; create, edit, archive; a second live supplier with the same name is refused; a missing product is refused; the same product linked twice is one row.

## Admin screen, after this design is accepted

A new page `apps/backend/src/admin/routes/suppliers`. List, create, edit, archive, and the products supplied. English and বাংলা. `packages/ui` and tokens only. Figma B10 (150:2025) at 1440, and usable at 1280 and tablet width. No storefront change.

## Left to other issues

- Purchase orders, their rate and their statuses: issue 423.
- Landed cost written onto `variant_cost`: issue 426.
- Receiving into stock, and serials: issues 430 and 389.
- Reorder suggestions: issue 433.
- The owner app: issue 455.

## Line for HANDOFF (the lead pastes it; this PR does not edit that file)

Suppliers (issue 420): module `supplier`, tables `supplier` and `supplier_product`. Staff only (`purchasing.view` / `purchasing.edit`). `expected_restock` is unchanged.
