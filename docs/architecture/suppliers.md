# Suppliers (issue 420)

**Status:** design. The database review of 25 Dec 2026 is worked in. Not built: no module, migration, route or screen yet.

Staff records of who the shop buys from, and which products each one supplies. Currency is the supplier's usual currency. The rate for a given purchase is on the purchase order (issue 423), not here.

## What already exists

Nothing in this database is a supplier record. Checked the custom modules and their migrations on `main` (`cb293dc2d`).

| Table              | What it holds                                                    | Why it stays as it is                               |
| ------------------ | ---------------------------------------------------------------- | --------------------------------------------------- |
| `expected_restock` | A free-text `supplier_name` and a `reference` on a stock promise | Not a directory. Not read or written by this work.  |
| `variant_cost`     | One cost per variant. `source` may be `po_landed`                | No supplier. Landed cost is issue 426.              |
| `reorder_point`    | A stock threshold per variant                                    | Not a supplier. Forecasts are issue 433.            |
| `brand`            | The maker shown on the product                                   | Not who the shop buys from.                         |
| Medusa `customer`  | Shoppers                                                         | The old import mixed the two. These records do not. |

No prices are stored here. The public repo must not gain a real company name, a phone number or a price.

## Module `supplier`

One new Medusa module. New tables only. Migration `Migration20261225140000` (check the stamp again before the code PR: it must be unique over all modules on `main` and all open pull requests). `down` drops the two tables, and with them every supplier: the migration says so in a comment. No change to an existing table or an old migration.

### `supplier`

| Column                                   | Type          | Rule                                                                                                                             |
| ---------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                     | text          | prefix `sup`, primary key                                                                                                        |
| `name`                                   | text          | 1–120 characters, trimmed                                                                                                        |
| `contact_name`                           | text, null    | the person, 1–80 characters                                                                                                      |
| `phone`                                  | text, null    | 1–30 characters. Not forced into a Bangladesh mobile: a supplier can be abroad                                                   |
| `terms`                                  | text, null    | 1–1000 characters (payment terms in the shop's own words)                                                                        |
| `currency_code`                          | text          | three lower-case letters, default `bdt`                                                                                          |
| `lead_time_days`                         | integer, null | 0–365, no default. Empty means "not known", 0 means "same day": the reorder forecast (issue 433) must be able to tell them apart |
| `created_at`, `updated_at`, `deleted_at` | timestamptz   | Medusa's own. An archived supplier is soft-deleted                                                                               |

Named checks, in the model and in the migration, so the database refuses what the API should already have refused:

| Check                           | Rule                                                         |
| ------------------------------- | ------------------------------------------------------------ |
| `supplier_name_check`           | `name = btrim(name) and char_length(name) between 1 and 120` |
| `supplier_contact_name_check`   | `char_length(contact_name) between 1 and 80`                 |
| `supplier_phone_check`          | `char_length(phone) between 1 and 30`                        |
| `supplier_terms_check`          | `char_length(terms) between 1 and 1000`                      |
| `supplier_currency_code_check`  | `currency_code ~ '^[a-z]{3}$'`                               |
| `supplier_lead_time_days_check` | `lead_time_days between 0 and 365`                           |

An empty (null) column passes its check. The API stores an empty text as null.

Indexes, all `where deleted_at is null`:

- unique on `lower(name)`. An archived supplier's name can therefore be used again
- Medusa's usual `deleted_at` index

### `supplier_product`

Which products this supplier sells to the shop. No price column.

| Column                                   | Type        | Rule                                                                                                                    |
| ---------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| `id`                                     | text        | prefix `suppr`, primary key                                                                                             |
| `supplier_id`                            | text        | `supplier.id` in this module. Foreign key `supplier_product_supplier_id_foreign`, `on update cascade on delete cascade` |
| `product_id`                             | text        | Medusa `product.id`. No foreign key: another module's table                                                             |
| `created_at`, `updated_at`, `deleted_at` | timestamptz | Medusa's own                                                                                                            |

Indexes, all `where deleted_at is null`:

- unique on `(supplier_id, product_id)`
- index on `product_id` (who supplies this product)

A product id that is not a live product is refused. Deleting a product soft-deletes its rows here, the same way `reorder-point-cleanup` does for reorder points. Archiving a supplier soft-deletes its product rows. The `on delete cascade` is only for a real delete, which no route does.

## Archiving, and erasing a contact person

- **A supplier with open purchase orders can be archived.** The order keeps the name it was sent with (issue 423) and goes on as before. A new order cannot be made or sent for an archived supplier.
- **Archiving erases nothing**: it is a soft delete. So `contact_name` and `phone` can be blanked at any time, also on an archived supplier, when the person asks or has left. `terms` is free text and can name a person, so the same action can blank it. The list shows archived suppliers with `?archived=true`, or staff could not find them.
- What stays after that: the supplier's `name`, in the table, in the activity log and on orders that were sent. It is meant for a company, but a sole trader's company name is a person's name. Backups keep the old values until they expire.

## Activity log

An entry can never be changed or removed (`audit_entry` is append-only). So it follows the rule for customers:

- `contact_name`, `phone` and `terms`: only the **names** of the fields that changed, never a value, old or new.
- `name`, `currency_code`, `lead_time_days`: with their old and new values. The name is what makes an entry readable.
- Product rows: the product id.

The generic entry of the admin middleware (`lib/audit/core-writes.ts`) would store `terms` as it was typed when it is the only field in a request: its test for personal data goes by field names such as `phone` or `contact`. So every write route below is listed in `SELF_AUDITED` there, and its workflow writes the entry.

## Staff API, after this design is accepted

New routes only. Deny by default in the RBAC table.

| Route                                                           | Key               | Audit action              |
| --------------------------------------------------------------- | ----------------- | ------------------------- |
| `GET /admin/suppliers` (`?archived=true` for the archived ones) | `purchasing.view` | —                         |
| `POST /admin/suppliers`                                         | `purchasing.edit` | `supplier.create`         |
| `POST /admin/suppliers/:id`                                     | `purchasing.edit` | `supplier.update`         |
| `POST /admin/suppliers/:id/archive`                             | `purchasing.edit` | `supplier.archive`        |
| `POST /admin/suppliers/:id/clear-contact` (live or archived)    | `purchasing.edit` | `supplier.contact_clear`  |
| `POST /admin/suppliers/:id/products`                            | `purchasing.edit` | `supplier.product_add`    |
| `POST /admin/suppliers/:id/products/:product_id/remove`         | `purchasing.edit` | `supplier.product_remove` |

Every other write on an archived supplier is refused.

New keys. Default holders, same people who already see cost:

- `purchasing.view`: Owner, Manager, Accounts, Developer
- `purchasing.edit`: Owner, Manager

Sales, showroom, warehouse and support do not get them. A name, a contact and a phone are purchasing data: they are never on the Store API or in search, and they are not part of a customer's export or erase.

`purchasing.edit` gives no right to a cost price: `cost.edit` stays with the Owner only.

## What the code PR changes besides the module

Nothing here is written down as done before the code is there.

| Place                                                                                                  | Change                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/permissions/default-matrix.json`                                                             | Both keys in `keys`, their labels in English and বাংলা in `key_labels`, `"purchasing.edit": ["purchasing.view"]` in `needs`, and the four roles                                                                                                                                                                                               |
| `apps/backend/src/migration-scripts/`                                                                  | A new file `<date>-default-roles-purchasing.ts`, as in `lib/rbac/default-role-changes.ts`: `add` with owner and manager both keys, accounts and developer `purchasing.view`. **Without it a shop that is already installed never gets the keys**, because the role seed runs once. It covers both keys, so issue 423 needs no step of its own |
| `lib/rbac/route-table.ts`                                                                              | One line per route. A route without a line is for the Owner only                                                                                                                                                                                                                                                                              |
| `lib/rbac/menu.ts`, `docs/staff-guide/11-menu-by-role.md` and `docs/staff-guide/bn/11-menu-by-role.md` | The new menu link and who sees it. A test compares them                                                                                                                                                                                                                                                                                       |
| `docs/architecture/data-model.md`                                                                      | §2.9 the two keys in the role table; a section for the two tables; §5 suppliers no longer in the list "Left out on purpose"                                                                                                                                                                                                                   |
| `docs/privacy-data-map.md`                                                                             | A row in §7: supplier name, contact person, phone and terms; admin API only; kept until staff blank them, also after archiving; the activity log keeps the supplier's name for ever and only the field names of the rest                                                                                                                      |

## Tests

- A role without the key gets 403, for every route and for both keys (`rbac.spec.ts` probes).
- `default-role-steps`: the first release's roles plus every step give today's matrix, and the step reaches a shop that is already installed.
- Create, edit, archive; a second live supplier with the same name is refused, in other capitals too; an archived name can be used again.
- A lead time left empty comes back as null, not 0.
- The contact is blanked on a live and on an archived supplier; any other edit of an archived one is refused.
- No contact, phone or terms value is in any `audit_entry` after a create, an edit and a blanking.
- Each named check refuses its bad value when it is written past the API.
- A missing product is refused; the same product linked twice is one row; a deleted product's rows go.
- `down` and `up` again on an empty database.

## Admin screen, after this design is accepted

A new page `apps/backend/src/admin/routes/suppliers`. List, create, edit, archive, and the products supplied. English and বাংলা. `packages/ui` and tokens only. Figma B10 (150:2025) at 1440, and usable at 1280 and tablet width. No storefront change.

## Left to other issues

- Purchase orders, their rate and their statuses: issue 423. Its code PR also tests that an order goes on after its supplier is archived.
- Landed cost written onto `variant_cost`: issue 426.
- Receiving into stock, and serials: issues 430 and 389.
- Reorder suggestions: issue 433.
- The owner app: issue 455.

## Line for HANDOFF (the lead pastes it; this PR does not edit that file)

Suppliers (issue 420): module `supplier`, tables `supplier` and `supplier_product`. Staff only (`purchasing.view` / `purchasing.edit`). `expected_restock` is unchanged.
