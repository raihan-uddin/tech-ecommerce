# Catalogue import config (shared catalogue)

Owner decision, 12 Dec 2026: this shop sells the same catalogue as the client named in `import.json` (`catalogueFrom`), built from that client's ERP data. Nothing of the catalogue is copied here.

| File            | What                                                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import.json`   | `catalogueFrom`: the client whose catalogue this shop sells. `outDir` and `report`: this shop's own output (both required, so the two shops' outputs never mix). `skuPrefix`: this shop's prefix for the catalogue's placeholder SKUs |
| `overrides.csv` | Optional, not there today. This shop's own product decisions, laid over the shared `overrides.csv`: same columns and rules (`erp_id,field,value,reason`)                                                                              |
| `copy.csv`      | **Not built yet.** The place for this shop's own approved product descriptions (see "Own product copy" below)                                                                                                                         |

## How it resolves

`resolveImport()` in `packages/clients/src/import-config.ts`, used by every import command and by the backend loader:

- **`import.json`:** the shared catalogue's file, with the keys set here laid over it. Today only `outDir`, `report` and `skuPrefix` differ (`packages/clients/test/import-config.test.ts` fails if anything else does). To change a rule for this shop only, set that key here and add it to that test on purpose.
- **Catalogue files** (`categories.csv`, `category-map.csv`, `category-rules.csv`, `brands.csv`, `attribute-fixes.csv`, `category-facets.csv`, `photo-sources.csv`, the shared `overrides.csv`): read from the shared catalogue's folder. A correction made there reaches both shops on their next import.
- **`overrides.csv` here:** read after the shared one. A row here wins for that product and field; the other fields of the product keep the shared value. Use it for a product this shop does not sell (`exclude`). A shared `exclude` cannot be undone from here: an item both shops should not exclude does not belong in the shared file.
- **From this client, never from the catalogue:** brand, theme, domain, contact details and home sections (`../client.json`, `../theme.json`, `../brand/`), info pages (`../content/`), and filter landing pages (`../filter-pages.json`; there is none, so the shop starts with no such pages).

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

## Own product copy (not built yet)

The owner approves this shop's own descriptions in batches (`data/arvex/review/`, untracked). When they are ready:

1. **File:** `clients/arvex/import/copy.csv`, approved rows only, one row per product: `erp_id` plus the approved text columns (name, short description, description, SEO title and description). No prices.
2. **Merge:** `packages/catalogue-import/src/cli.ts` already knows this folder (`source.ownDir`, where the own `overrides.csv` is read). Read `copy.csv` there and pass it to `mergeCatalogue` as a layer over the research copy, the same way overrides are passed: a row replaces `name` and `content` for that product; a product without a row keeps the shared copy. Fail on an unknown ERP id, as the overrides do.
3. **Loader:** `apps/backend/src/lib/import-catalogue.ts` writes the name and description only when it **creates** a product, so that staff edits survive a re-import. Either load the copy before the first import of the server, or add an explicit copy refresh to the loader (a mode that updates text only where staff have not changed it). Decide this before the first batch is imported.
