# Catalogue re-import before launch (price refresh)

Source: `apps/backend/README.md` "Catalogue import", `packages/catalogue-import` (CLI headers), issue #67. Owner of this step: the data engineer.

## The one rule
**Run the last re-import before staff start editing prices or specs in the admin, and never after.**

The loader treats the ERP file as the truth for existing products:
- **cash price**: replaced by the file's price, and **removed** when the file has none (the product then cannot be bought);
- **cost** and **call for price**: replaced. A product with no cost in the file keeps its cost in the store (a client that sells another client's catalogue has no cost in its file at all, #113);
- **attribute values (specs)**: a valid value in the file replaces a different one in the shop, **also one staff changed**. The product's row in the report says `spec changed: resolution_mp 8 → 4` (old → new) and the log warns with the total. A spec the file does not have for that product stays as it is.

Name and copy (title, description, key specs, features): refreshed from the file only while the product still shows the text the loader last wrote; a staff edit is kept (the dry-run report says `copy refreshed` or `kept: staff copy`). Handles are never changed.

**Names of the specs** (admin: Products → Spec attributes). "No Bangla" there means the Bangla name is empty: `/bn` shows the glossary's word for the English name, or the English name itself. An import fills in a Bangla name, of a spec or of one of its options, only when it was **never there** and the English name is still ours: a name staff changed in English does not get the old name's Bangla. A Bangla name staff typed is kept, and one they removed stays removed: the import knows it from the activity log (an `attribute.update` whose old values had Bangla). The import's summary counts them as "attribute Bangla labels"; options that stay Latin (`12V DC`, `PoE`, `IP`) have no Bangla on purpose.

A spec value that is not one of the attribute's options (such as `indoor_outdoor` other than `indoor`, `outdoor` or `both`) does not stop an import: it is left out, the product keeps every spec it had, the log warns with the number, and the product's row in the report says `attribute refused`. A product that already holds such a value keeps it until the file has a valid one or staff choose an option: its page in the admin shows it as "not in the list".

**An import never removes a spec**: taking a value out of the file leaves it in the shop. Clear it on the product's page in the admin, or for many products with the spec CSV import in the admin (`-` in the cell).

The dry run shows added, changed and refused specs exactly as the load does.

**Find those once per shop**: values stored before `indoor_outdoor` had its three options, for staff to correct. Set `P`, `V` and `dc()` as in [README.md](README.md). This only reads; no rows means nothing to correct:

```sh
dc exec -T -e PGOPTIONS="-c default_transaction_read_only=on" postgres psql -U postgres -d medusa -c "
select v.value_text as stored, p.handle
  from product_attribute_value v
  join attribute a on a.id = v.attribute_id and a.key = 'indoor_outdoor'
  join product p on p.id = v.product_id and p.deleted_at is null
 where v.deleted_at is null and v.value_text not in ('indoor', 'outdoor', 'both')
 order by 1, 2"
```

Kept: handles, a status staff changed, a brand staff changed, staff-uploaded photos, stock levels.

So the order on the launch timeline is: **final re-import → tell staff the admin is now the source → staff edit prices and specs → stock count → launch.** After that point the ERP and the shop are independent (HANDOFF §2): a later re-import would undo staff price changes, and spec changes where the file has another value. If one is ever needed, take a backup first ([restore.md](restore.md)) and read the dry-run report line by line.

**While the import runs, nobody edits specs or products in the admin**; tell staff before you start.

**If the load stops half way:**
- A part is already in the shop: an existing product can have its new price with its old specs and cost. New products are still drafts, so shoppers do not see them; the next load completes and publishes them. Go on at once, and keep staff out of the products until it is done.
- "already exists" with a handle or SKU: correct that product in the admin first. Every run stops there until it is.
- Then make a **new dry run**, read it as in step 4, and load. Do not simply load again: that also replaces specs staff changed in the meantime.
- A stopped run writes no report, and the next one no longer shows the prices and specs that were already replaced. Old prices are in the activity log (`price.update`); both are in the dry-run report you kept.

## Steps
All commands run from a checkout of the repo, with Homebrew Node (`export PATH=/opt/homebrew/bin:$PATH`). The files under `data/<id>/` are git-ignored: they hold prices and cost. Never commit them.

1. **See what will change** (read-only; compares the last import with live ERP prices):
   ```sh
   pnpm --filter @technova/catalogue-import run price-check --client tmebd
   ```
   It writes `price-check-<date>.csv` into the client's output folder and prints counts. Have the client's owner look at large changes.
2. **Rebuild the import file** from the ERP (reads MySQL with SELECT only):
   ```sh
   pnpm --filter @technova/catalogue-import run import --client tmebd --dry-run   # plan
   pnpm --filter @technova/catalogue-import run import --client tmebd             # writes catalogue_merged.json
   ```
3. **Take a manual backup** of the target installation: `infra/scripts/backup.sh /srv/<project> manual`.
4. **Dry-run the load** against the target database. It writes nothing in the database and produces the report:
   ```sh
   CLIENT=tmebd pnpm --filter @technova/backend import:catalogue dry-run
   ```
   Read `data/tmebd/.out/import-report-<date>T<time>-dry-run.csv` (UTC): every row says create / update / unchanged / skip, with notes such as `price 4500 → 4700`. Stop if products would lose their price unexpectedly. **Read every `spec changed` and `spec added` line**: is the value right, or did staff correct or clear it? Then correct the file and start again.

   `cost changed`, `cost added` and `call for price: no → yes` are in the report too, the cost without its amount. The old values are in the activity log (`cost.update`, and `price.update` for call for price) and in the backup.

   **Keep this report**: it has the old price and the old specs next to the new ones. It holds prices: never commit it. On a server it is in `/srv/<project>/import`; copy it to your machine before that folder is removed. If reading took long, make the backup of step 3 again before you load.
5. **Load:**
   ```sh
   CLIENT=tmebd pnpm --filter @technova/backend import:catalogue
   ```
   A second run must report nothing to create and nothing changed.
6. **Rebuild search:** [search-reindex.md](search-reindex.md).
7. **Spot-check** ten products on the shop against the ERP price, including one call-for-price product and one that had no price.
8. **Tell staff in writing** that from now on prices and specs are edited in the admin only.

Price and cost changes made by the loader are in the audit log as `source: system` (`price.update`, `cost.update`).

## Unverified
- **How the loader reaches the staging or production database.** The commands above read `DATABASE_URL` from the checkout's `.env`; the installation's Postgres is not published on any port. On a server, copy the merged file over and run the loader inside the backend container with `file=<path>`: [catalogue-first-import.md](catalogue-first-import.md) (#113; tried with the built backend against a scratch database, **not yet on a real host**).
- Photos (`import:images`) and the stock count (`pnpm --filter @technova/catalogue-import run stock …`) are separate steps with their own notes in `apps/backend/README.md` and the CLI headers; they are not part of this runbook.
