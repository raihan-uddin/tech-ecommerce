# Catalogue import config (shared catalogue)

Owner decision, 12 Dec 2026: this shop sells the same catalogue as the client named in `import.json` (`catalogueFrom`), built from that client's ERP data. Nothing of the catalogue is copied here.

| File            | What                                                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import.json`   | `catalogueFrom`: the client whose catalogue this shop sells. `outDir` and `report`: this shop's own output (both required, so the two shops' outputs never mix). `skuPrefix`: this shop's prefix for the catalogue's placeholder SKUs |
| `overrides.csv` | Optional, not there today. This shop's own product decisions, laid over the shared `overrides.csv`: same columns and rules (`erp_id,field,value,reason`)                                                                              |
| `copy.csv`      | This shop's own approved product text, one row per product (see "Own product copy" below). Not there until the first batch is approved                                                                                                |

## How it resolves

`resolveImport()` in `packages/clients/src/import-config.ts`, used by every import command and by the backend loader:

- **`import.json`:** the shared catalogue's file, with the keys set here laid over it. Today only `outDir`, `report` and `skuPrefix` differ (`packages/clients/test/import-config.test.ts` fails if anything else does). To change a rule for this shop only, set that key here and add it to that test on purpose.
- **Catalogue files** (`categories.csv`, `category-map.csv`, `category-rules.csv`, `brands.csv`, `attribute-fixes.csv`, `category-facets.csv`, `photo-sources.csv`, the shared `overrides.csv`): read from the shared catalogue's folder. A correction made there reaches both shops on their next import.
- **`overrides.csv` here:** read after the shared one. A row here wins for that product and field; the other fields of the product keep the shared value. Use it for a product this shop does not sell (`exclude`). A shared `exclude` cannot be undone from here: an item both shops should not exclude does not belong in the shared file.
- **Excluded here (13 Dec 2026, owner, #112):** 44 products with a generic name and no real brand or model (e.g. "Box Adapter", "Monitor", "TX-10 Pro") are `exclude` rows in this shop's `overrides.csv`, so a re-import never publishes them. TMEBD is not affected. To bring one back, give it a real name, brand or model in the shared catalogue and delete its row. Arvex goes from 1,162 to 1,121 published at launch.
- **From this client, never from the catalogue:** brand, theme, domain, contact details and home sections (`../client.json`, `../theme.json`, `../brand/`), info pages (`../content/`), and filter landing pages (`../filter-pages.json`; there is none, so the shop starts with no such pages).

## Balun unit and generic imports (owner, 22 Dec 2026, #116)

- **Baluns are sold per pair:** price, stock and copy are all per pair. The four balun rows in `copy.csv` (ERP 4, 939, 982, 1633) say so in the name ("… (pair)") and in the text. A new balun gets the same wording. The go-live stock count counts pairs.
- **Builder (staff step at the re-import):** in Admin → Builder rules set the balun units per analog camera to **1** (one pair per camera). It is a setting stored in the shop's database with a starting value of 2 (two single baluns), and no file in `clients/arvex/` sets it; left at 2, a package adds two pairs per camera.
- **Generic imports are sold unbranded,** with no brand shown and no own label. Nothing to set: a product whose research brand is "Generic" has no brand in the import, and `copy.csv` names no brand for them.

## No cost, no stock (owner, 12 Dec 2026)

The catalogue owner's cost prices and stock are not passed on to a shop that sells its catalogue. This is the rule for every `catalogueFrom`, with no key to turn it off.

- **Where:** `withoutCostAndStock()` in `packages/catalogue-import/src/extract.ts`, called by the import (`cli.ts`) right after the ERP is read and before anything is written. So `erp_snapshot.json`, `catalogue_merged.json` and the report in `data/arvex/.out/` have no `prices.cost`, no `stock`, and none of the flags made from them (`missing_cost`, `stock_no_erp_rows`, `stock_zero_or_negative`).
- **Kept:** selling prices (`prices.cash`, `cash_erp`), call for price, sale units (`metadata.unit`), and everything else. `sold_120d` (the catalogue owner's 120-day sales count per product, used to order the photo work) is also still in the file; the loader does not read it.
- **Cost in the store:** empty after the import. Staff enter this shop's own costs in the admin. The loader writes a cost only when the file has one, so a re-import keeps what staff entered.
- **Stock in the store:** 0 for every product until this shop's own go-live count (`stock sheet`, `stock count` with `--client arvex`). The count report has no "counted vs ERP" comparison here, as there is no ERP stock to compare with.

## SKUs (owner, 12 Dec 2026)

`"skuPrefix": { "TME-": "ARX-" }` in `import.json`: a product whose ERP code is a placeholder (the shared `placeholderCodePattern`, or an empty code) gets this shop's prefix, so `TME-0353` is `ARX-0353` here. A real model code (`DS-2CE…`, `DH-…`) is never changed, also when it happens to start with a mapped prefix.

- Checked on 12 Dec 2026: 588 of the 1,232 SKUs change (535 of them published), none is left with `TME`, and all 1,232 stay unique. The import now stops on a duplicate SKU, for every client.
- The SKU is the variant's SKU in this shop's own database, so the product page, search, invoices, the stock count sheet and the admin stock upload all show and match `ARX-…`. Nothing matches SKUs across the two shops: overrides, photos, research and attribute fixes are keyed by ERP id, and redirects by handle.
- Other code families in the ERP that look like placeholders are **not** matched by `placeholderCodePattern` and stay as they are: `SRV-005` and `SRV-024` (both excluded) and `SRV-037` (published, "CCD box adaptor"). To give them this shop's prefix too, the shared pattern must first call them placeholders, which also changes the catalogue owner's output: an owner decision.
- The loader sets a SKU only when it creates a product. A database loaded before this rule keeps `TME-…`: load a fresh database (no real server has been loaded yet).
- 22 research notes (`research.notes`, never loaded into the store) still quote the `TME-…` code of their product.

## Run

Same commands as the shared catalogue, with this client's id. The import reads the ERP copy named by the shared `import.json` (local MySQL, SELECT only):

```sh
export PATH=/opt/homebrew/bin:$PATH
pnpm --filter @technova/catalogue-import run import --client arvex --dry-run   # nothing written
pnpm --filter @technova/catalogue-import run import --client arvex             # writes data/arvex/.out/
CLIENT=arvex pnpm --filter @technova/backend import:catalogue dry-run          # plan against the local database
```

The merged file, the ERP snapshot and the report (`data/arvex/.out/`) are git-ignored: they hold selling prices (no cost and no stock, see above). The counts-only report in git is the shared catalogue's `REPORT.md`; this shop's report differs only in the cost and stock rows. Loading a server: `docs/runbooks/catalogue-first-import.md`.

Checked on 12 Dec 2026: both clients give the same 1,232 rows (1,162 published, 59 draft, 11 excluded). Row by row this shop's file equals the shared one minus cost, stock and their flags, with the SKU prefix changed; the shared catalogue's own file did not change. The loader created 1,221 products for each client in a scratch database (before the SKU rule; the loader tests run for both clients).

## Own product copy (owner, 12 Dec 2026)

`"ownCopy": true` in `import.json`: this shop sells the catalogue in its own words. A published product stays on sale with the shared text but is **noindex** until its own text is approved (`seo_noindex_auto: ["unapproved_copy"]`); the shared catalogue's `copyApproved` does not count here. Indexing still needs a photo too.

1. **Approve:** the owner marks rows `yes` (or `fix` plus corrections) in `data/arvex/review/description-review-batchNN.csv` (untracked).
2. **Copy file:** `pnpm --filter @technova/catalogue-import run copy --client arvex data/arvex/review/description-review-batch01.csv` adds the `yes` rows to `copy.csv` (`erp_id,name,short_description,key_specs,features,approved`; key specs `Label: value; …`, features `a; b`). `fix` rows and SKUs not in the catalogue are listed, never copied. It needs this shop's `catalogue_merged.json` (run the import first) for the SKU → ERP id lookup. A newer approval of a product replaces its row.
3. **Import:** `copy.csv` is checked like `overrides.csv` (unknown ERP id, duplicate, empty text, bad key spec or missing approval date stop the import) and wins over research and override names (`packages/catalogue-import/src/copy.ts`, `merge.ts`). The report counts the products with own copy.
4. **Loader:** works before or after the first server import. A new product gets the text on creation. An existing one gets it on re-import while its name and text are still what the loader last wrote (`metadata.import_copy`, a hash); text staff have edited is kept (report note `kept: staff copy`) and that product **stays noindex**, because its page does not show the approved words. To put the approved text over a staff edit, run the loader with `force-copy` (note `copy replaced staff text`). Otherwise the noindex lifts on the same run.

Checked on 12 Dec 2026 with a trial file of 9 approved rows (removed afterwards): 9 products took the text, 2 became indexable (the other 6 published ones have no photo yet).
