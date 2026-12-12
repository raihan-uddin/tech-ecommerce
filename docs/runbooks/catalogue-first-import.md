# First catalogue import on a server

Source: `apps/backend/README.md` "Catalogue import", `apps/backend/src/scripts/import-catalogue.ts`, `clients/<id>/import/README.md`, issue #113. Owner of this step: the data engineer. Written for Arvex's first installation; the steps are the same for any client (change `arvex`).

The server has no ERP database and no checkout of the data. The catalogue reaches it as **one file**, `catalogue_merged.json`, built on the data engineer's machine and copied over SSH. The file holds prices and cost: it is git-ignored, never committed, never put in a bucket.

**Status, 12 Dec 2026.** Run end to end in a locally built backend image (arm64, with the Compose hardening flags, `NODE_ENV=production`, the file on a bind mount) against a scratch Postgres: seed, dry run, load (1,221 products created, 11 excluded rows skipped), second run (nothing to create). **Unverified: the same on a real host** (the bind mount's file permissions, step 4). Fix this runbook in the same sitting if a step turns out different.

**Found while testing, for the deploy itself:** in that local image `medusa db:migrate` (the step `deploy.sh` runs) failed three times out of three with Medusa's database connection check (`Knex: Timeout acquiring a connection`), over the Docker network too; the same migration from a checkout worked, and seed and load in the image worked on the migrated database. Not investigated further; it may be the local Docker set-up. Try the first deploy on staging before production.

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

## 2. Copy the file to the server
```sh
ssh deploy@<host> 'mkdir -p /srv/arvex-prod/import && chmod 700 /srv/arvex-prod/import'
scp data/arvex/.out/catalogue_merged.json deploy@<host>:/srv/arvex-prod/import/
```

Each installation gets the file built for **its own** client id. Never copy one installation's file to another.

## 3. Seed the store (on the host, as the deploy user)
With the `dc` helper from [README.md](README.md) (`P=arvex-prod`):

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/seed-store.js
```

It creates the sales channel, region, showroom, delivery options, roles and settings from `clients/arvex/client.json`, and prints the publishable key for the storefront (`MEDUSA_PUBLISHABLE_KEY` in the env file). A second run prints "nothing to do". The catalogue loader stops with a clear message if the seed has not run.

## 4. Dry run, then load
The folder is mounted into a one-off backend container; the loader writes its report next to the file.

```sh
imp() { dc run --rm --no-deps -v /srv/$P/import:/import medusa-server \
  medusa exec ./src/scripts/import-catalogue.js "$@" file=/import/catalogue_merged.json; }

imp dry-run        # writes nothing in the database
```

Read `/srv/arvex-prod/import/import-report-<date>-dry-run.csv`: one row per product (create / skip, notes). The log line must match step 1: `1232 products: 1221 create, 0 update, 0 unchanged, 11 skip; 33 new categories, … 100 new brands`. Arvex has no `filter-pages.json`, so `0 new filter landing pages` is right.

```sh
~/tech-ecommerce/infra/scripts/backup.sh /srv/arvex-prod manual
imp                # load
imp                # again: must report 0 create and 1221 unchanged
```

**Unverified (file permissions).** The container runs as user `node` (uid 1000). If the dry run cannot read the file or write the report (`EACCES`), the deploy user has another uid: give that one folder to uid 1000 (`sudo chown -R 1000 /srv/arvex-prod/import`) and run it again. The load itself does not depend on the report: if only the report fails after `imp`, the products are in.

## 5. After the load
1. **Search:** [search-reindex.md](search-reindex.md).
2. **Check in the admin:** 1,221 products (1,162 published), 33 categories, the store name and showroom are Arvex's. On the shop: a category page with filters, one priced product, one call-for-price product.
3. **Stock:** every product starts at 0 (ERP stock is not trusted). Levels come from the go-live count (`clients/tmebd/import/README.md`, "Go-live stock count").
4. **Photos** are a separate step (`media build`, `media upload`, `import:images`; `apps/backend/README.md`). **Unverified on a server.**
5. **Remove the file** when the load is signed off: `rm -r /srv/arvex-prod/import`. It holds cost prices; the nightly backup has the loaded data.

## Loading again later
The loader is safe to run again, but it treats the file as the truth for prices, cost and call for price on existing products, and it never changes a name or description it already created. Read [catalogue-reimport.md](catalogue-reimport.md) first. Arvex's own product descriptions are a later step with their own import (`clients/arvex/import/README.md`, "Own product copy").
