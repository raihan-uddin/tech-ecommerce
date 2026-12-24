# First catalogue import on a server

Source: `apps/backend/README.md` "Catalogue import", `apps/backend/src/scripts/import-catalogue.ts`, `clients/<id>/import/README.md`, issue #113. Owner of this step: the data engineer. Written for Arvex's first installation; the steps are the same for any client (change `arvex`).

The server has no ERP database and no checkout of the data. The catalogue reaches it as **one file**, `catalogue_merged.json`, built on the data engineer's machine and copied over SSH. The file holds prices, and for a client with its own catalogue also cost: it is git-ignored, never committed, never put in a bucket.

**A client that sells another client's catalogue** (`catalogueFrom` in its `import.json`, as Arvex does) gets that catalogue **without the other client's cost prices and stock** (owner, 12 Dec 2026): its file has no `prices.cost` and no `stock`. The loader then writes no cost, so cost stays empty until the shop's staff enter their own, and stock is 0 until the shop's own go-live count. Its placeholder SKUs carry its own prefix (`skuPrefix` in its `import.json`: `TME-0353` is `ARX-0353` for Arvex). Details: `clients/arvex/import/README.md`.

**Status, 12 Dec 2026.** Run end to end twice on arm64: first in a locally built backend image against a scratch Postgres (#113), then in the full production Compose stack built from the Dockerfiles (`infra/README.md` §8, #110): migrate, first admin, seed, dry run, load (1,221 products created, 11 excluded rows skipped), second run (1,221 unchanged), search reindex (1,162 indexed), and the shop showing Arvex's products. **Unverified: the same on a real host** (the bind mount's file permissions, step 4). Fix this runbook in the same sitting if a step turns out different.

**`medusa db:migrate` and "Knex: Timeout acquiring a connection" (solved).** The cause is a `DATABASE_URL` without `?sslmode=disable`. The migration connects with Medusa's default driver options, which turn TLS on for every host except `localhost`; Postgres (no TLS, never published) refuses, and Medusa's pool hides that error behind the timeout. The running server and `medusa exec` (seed, loader) do not use TLS either way, which is why they worked on the same URL. `production.env.example` has the parameter, and `deploy.sh` now refuses an env file without it.

## Before you start
- The installation is deployed with `--first-install` and healthy (`infra/README.md` §2, [deploy.md](deploy.md)), on a release **tagged after #113 was merged**: older images have no `clients/arvex/import/` and a loader that only works in a checkout.
- The first admin user exists (`BOOTSTRAP_ADMIN_*` at first install), so the seed can give it the Owner role.

## 1. Build the file (data engineer's machine)
Needs the local ERP copy (MySQL, read with SELECT only) and the git-ignored inputs under `data/` (`clients/tmebd/import/README.md`). A client with `catalogueFrom` in its `import.json` sells another client's catalogue: the command is the same, the output folder is its own.

```sh
export PATH=/opt/homebrew/bin:$PATH
pnpm --filter @technova/catalogue-import run import --client arvex --dry-run   # nothing written
pnpm --filter @technova/catalogue-import run import --client arvex             # data/arvex/.out/catalogue_merged.json
```

It ends with one line of counts (12 Dec: `1232 products: 1162 published at launch; 1033 priced, 129 call for price, 59 draft, 11 excluded`). Check it against the report (`data/arvex/.out/REPORT.md`) before going on.

For a shared catalogue, check the file before it leaves the machine. All three must print `0` (12 Dec: the same count for `"sku": "ARX-` gives 588):

```sh
grep -c '"cost"' data/arvex/.out/catalogue_merged.json
grep -c '"stock"' data/arvex/.out/catalogue_merged.json
grep -c '"sku": "TME-' data/arvex/.out/catalogue_merged.json
```

## 2. Copy the file to the server
```sh
ssh deploy@<host> 'mkdir -p /srv/arvex-prod/import && chmod 700 /srv/arvex-prod/import'
scp data/arvex/.out/catalogue_merged.json deploy@<host>:/srv/arvex-prod/import/
```

Each installation gets the file built for **its own** client id. Never copy one installation's file to another: the catalogue owner's file holds its cost prices and its own SKU prefix.

## 3. The store is seeded (on the host, as the deploy user)
`deploy.sh --first-install` has already done this (`infra/README.md` §2); go on with step 4. Only an installation made before that change needs it by hand. With the `dc` helper from [README.md](README.md) (`P=arvex-prod`):

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/seed-store.js
```

It creates the sales channel, region, showroom, delivery options, roles and settings from `clients/arvex/client.json`, and prints the publishable key for the storefront. Put it into the env file (`MEDUSA_PUBLISHABLE_KEY`) and the vault, then run the same `deploy.sh` again so the storefront gets it (until then the shop shows no catalogue). A second run prints "nothing to do". The catalogue loader stops with a clear message if the seed has not run.

## 4. Dry run, then load
The folder is mounted into a one-off backend container; the loader writes its report next to the file.

```sh
imp() { dc run --rm --no-deps -v /srv/$P/import:/import medusa-server \
  medusa exec ./src/scripts/import-catalogue.js "$@" file=/import/catalogue_merged.json; }

imp dry-run        # writes nothing in the database
```

Read `/srv/arvex-prod/import/import-report-<date>T<time>-dry-run.csv`: one row per product (create / skip, notes). The log line must match step 1: `1232 products: 1221 create, 0 update, 0 unchanged, 11 skip; 33 new categories, … 100 new brands`. Arvex has no `filter-pages.json`, so `0 new filter landing pages` is right.

```sh
~/tech-ecommerce/infra/scripts/backup.sh /srv/arvex-prod manual
imp                # load
imp                # again: must report 0 create and 1221 unchanged
```

**Unverified (file permissions).** The container runs as user `node` (uid 1000). If the dry run cannot read the file or write the report (`EACCES`), the deploy user has another uid: give that one folder to uid 1000 (`sudo chown -R 1000 /srv/arvex-prod/import`) and run it again. Expect this on Oracle's Ubuntu image, where the default `ubuntu` user already has uid 1000, so `deploy` gets another one (check with `id deploy`). The local check could not show it: Docker Desktop maps file ownership. The load itself does not depend on the report: if only the report fails after `imp`, the products are in.

## 5. After the load
1. **Search:** [search-reindex.md](search-reindex.md).
2. **Check in the admin:** 1,221 products (1,162 published), 33 categories, the store name and showroom are Arvex's. On the shop: a category page with filters, one priced product, one call-for-price product.
3. **Stock:** every product starts at 0 (ERP stock is not trusted, and a shared catalogue's file has none). Levels come from the shop's own go-live count (`clients/tmebd/import/README.md`, "Go-live stock count", with this client's id).
   **Cost (shared catalogue):** empty for every product. Staff enter the shop's own costs in the admin; a later load keeps them. Check one product in the admin: no cost, SKU `ARX-…` for a product without a model code.
4. **Photos** are a separate step (`media build`, `media upload`, `import:images`; `apps/backend/README.md`). **Unverified on a server.**
5. **Remove the file** when the load is signed off: `rm -r /srv/arvex-prod/import`. It holds the price list (and cost, for a client with its own catalogue); the nightly backup has the loaded data.

## Loading again later
The loader is safe to run again, but it treats the file as the truth for prices, cost and call for price on existing products, and it never changes a name, description or SKU it already created. A product with no cost in the file keeps the cost it has in the store, so a shared catalogue's file never overwrites a cost staff entered. A database loaded before the SKU prefix rule keeps its `TME-…` SKUs: start from a fresh database instead. Read [catalogue-reimport.md](catalogue-reimport.md) first. Arvex's own product descriptions are a later step with their own import (`clients/arvex/import/README.md`, "Own product copy").
