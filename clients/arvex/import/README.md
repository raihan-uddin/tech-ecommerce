# Catalogue import config (shared catalogue)

Owner decision, 12 Dec 2026: this shop sells the same catalogue as the client named in `import.json` (`catalogueFrom`), built from that client's ERP data. Nothing of the catalogue is copied here.

| File            | What                                                                                                                                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import.json`   | `catalogueFrom`: the client whose catalogue this shop sells. `outDir` and `report`: this shop's own output (both required, so the two shops' outputs never mix) |
| `overrides.csv` | Optional, not there today. This shop's own product decisions, laid over the shared `overrides.csv`: same columns and rules (`erp_id,field,value,reason`)        |
| `copy.csv`      | **Not built yet.** The place for this shop's own approved product descriptions (see "Own product copy" below)                                                   |

## How it resolves

`resolveImport()` in `packages/clients/src/import-config.ts`, used by every import command and by the backend loader:

- **`import.json`:** the shared catalogue's file, with the keys set here laid over it. Today only `outDir` and `report` differ (`packages/clients/test/import-config.test.ts` fails if anything else does). To change a rule for this shop only, set that key here and add it to that test on purpose.
- **Catalogue files** (`categories.csv`, `category-map.csv`, `category-rules.csv`, `brands.csv`, `attribute-fixes.csv`, `category-facets.csv`, `photo-sources.csv`, the shared `overrides.csv`): read from the shared catalogue's folder. A correction made there reaches both shops on their next import.
- **`overrides.csv` here:** read after the shared one. A row here wins for that product and field; the other fields of the product keep the shared value. Use it for a product this shop does not sell (`exclude`). A shared `exclude` cannot be undone from here: an item both shops should not exclude does not belong in the shared file.
- **From this client, never from the catalogue:** brand, theme, domain, contact details and home sections (`../client.json`, `../theme.json`, `../brand/`), info pages (`../content/`), and filter landing pages (`../filter-pages.json`; there is none, so the shop starts with no such pages).

## Run

Same commands as the shared catalogue, with this client's id. The import reads the ERP copy named by the shared `import.json` (local MySQL, SELECT only):

```sh
export PATH=/opt/homebrew/bin:$PATH
pnpm --filter @technova/catalogue-import run import --client arvex --dry-run   # nothing written
pnpm --filter @technova/catalogue-import run import --client arvex             # writes data/arvex/.out/
CLIENT=arvex pnpm --filter @technova/backend import:catalogue dry-run          # plan against the local database
```

The merged file, the ERP snapshot and the report (`data/arvex/.out/`) are git-ignored: they hold prices and cost. The counts-only report in git is the shared catalogue's `REPORT.md`; with no overrides here the two are the same. Loading a server: `docs/runbooks/catalogue-first-import.md`.

Checked on 12 Dec 2026: both clients give the same 1,232 rows (1,162 published, 59 draft, 11 excluded), and the loader created 1,221 products for each in a scratch database.

## Own product copy (not built yet)

The owner approves this shop's own descriptions in batches (`data/arvex/review/`, untracked). When they are ready:

1. **File:** `clients/arvex/import/copy.csv`, approved rows only, one row per product: `erp_id` plus the approved text columns (name, short description, description, SEO title and description). No prices.
2. **Merge:** `packages/catalogue-import/src/cli.ts` already knows this folder (`source.ownDir`, where the own `overrides.csv` is read). Read `copy.csv` there and pass it to `mergeCatalogue` as a layer over the research copy, the same way overrides are passed: a row replaces `name` and `content` for that product; a product without a row keeps the shared copy. Fail on an unknown ERP id, as the overrides do.
3. **Loader:** `apps/backend/src/lib/import-catalogue.ts` writes the name and description only when it **creates** a product, so that staff edits survive a re-import. Either load the copy before the first import of the server, or add an explicit copy refresh to the loader (a mode that updates text only where staff have not changed it). Decide this before the first batch is imported.

## Open question for the owner

The ERP gives 588 of the 1,232 rows a placeholder code such as `TME-0353`, and the code is the SKU (541 of them are published). This shop shows those SKUs as they are, on the product page and on invoices. If it should not, that needs a small SKU rule in the import, set in this folder's `import.json`; nothing is changed until the owner decides.
