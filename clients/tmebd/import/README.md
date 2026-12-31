# Catalogue import config

Reviewable config for the one-time ERP import (#57: #60–#63), read by `packages/catalogue-import`. No prices or business secrets live here; the import output with prices and cost goes to `data/tmebd/.out/` (git-ignored).

| File                  | What                                                                                                                                                                                                                                                                                                     | Issue      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `import.json`         | ERP database name, placeholder-code pattern, input and output paths; `attributesNotFor` (see Attributes below)                                                                                                                                                                                           | #60        |
| `categories.csv`      | The launch category tree: handle, parent, English name, Bangla name (`name_bn`, see `docs/l10n/glossary.md`), which research category lands on each leaf, and the `icon` (a name from `packages/ui/src/icons`) shown on home tiles and in the mobile menu                                                | #61        |
| `category-map.csv`    | Every ERP category (`prod_brands.brand_name`) → a store category; `refine=yes` marks mixed ERP buckets                                                                                                                                                                                                   | #61        |
| `category-rules.csv`  | Ordered keyword rules (first match wins) that pick the leaf inside a mixed ERP bucket                                                                                                                                                                                                                    | #61        |
| `brands.csv`          | Curated brand list: canonical name, aliases found in `model_name`, and model-number prefixes                                                                                                                                                                                                             | #59, #62   |
| `category-facets.csv` | Spec filters per category: `category,attribute,rank,display` (`checkbox`, `range` or `chip`). `chip` draws the values as pills. The backend loader links them once (`category_attribute`); re-runs add only new pairs, existing links are kept. Optional: without it a client gets the brand filter only | #759, #969 |
| `attribute-fixes.csv` | Reviewed corrections to the attribute sheet: `erp_id,attribute,value,source` (see Attributes below)                                                                                                                                                                                                      | #775       |
| `overrides.csv`       | Product-owner decisions per ERP id: exclude, discontinued, call for price, no photo, category, name, model number (no prices)                                                                                                                                                                            | #73        |
| `REPORT.md`           | Generated data-quality report (counts and ERP ids only)                                                                                                                                                                                                                                                  | #60–#63    |
| `copy-drafts.csv`     | Draft product descriptions and Bangla summaries waiting for staff approval (see "Draft copy" below). **Not read by the import or the loader**: only rows staff approve leave it, through `copy-approve`                                                                                                  | #76, #77   |
| `page-content.json`   | Approved page text for `import-page-content`: the 20 category intros (see "Category intros" below); `copy-approve` adds product notes here. This shop's own text: a shop that shares the catalogue does not get it                                                                                       | #553       |

## Category intros (#553)

`page-content.json` holds the English and Bangla intro of 20 categories (`description`, `description_bn`), approved by the owner on 27 Dec 2026. A deploy does not put them on the shop. After the catalogue load, write them once:

```sh
medusa exec ./src/scripts/import-page-content.js file=<absolute path of clients/tmebd/import/page-content.json> dry-run
```

then the same without `dry-run` (`pnpm --filter @technova/backend import:page-content` locally). The dry run must report 20 categories, 0 refused and 0 not in the store. After that staff edit the text in the admin ("Category page text"). A second run overwrites what they changed, so do not repeat it without checking. Product notes added later by copy-approve are in the same file: import them from a copy without "categories", or the intros go back to this text.

`test/page-content-files.test.ts` in `packages/catalogue-import` checks the file: known categories, both languages, the admin's own limits, Latin digits, no price or phone number, no safety promise, and no sentence of another shop.

## Shared catalogue (#113)

Another client can sell this catalogue: its `clients/<id>/import/import.json` names this folder's client in `catalogueFrom` and sets its own `outDir` and `report`. Every file in the table above except `page-content.json` is then read from here for both shops, and that client's own optional `overrides.csv` is laid over this one (`clients/arvex/import/README.md`, `packages/clients/src/import-config.ts`). So a row in this folder decides for every shop that sells the catalogue: keep shop-only decisions out of it. That shop's files never hold this shop's cost prices or stock (owner, 12 Dec 2026): the import removes them for every `catalogueFrom`, and its placeholder SKUs can take another prefix (`skuPrefix` in its own `import.json`).

## Run

```sh
export PATH=/opt/homebrew/bin:$PATH
pnpm --filter @technova/catalogue-import run import --client tmebd --dry-run   # nothing written
pnpm --filter @technova/catalogue-import run import --client tmebd             # writes .out/ + REPORT.md
```

- MySQL defaults: `127.0.0.1`, user `root`, no password, database from `import.json`. Override with `ERP_DB_HOST`, `ERP_DB_PORT`, `ERP_DB_USER`, `ERP_DB_PASSWORD`, `ERP_DB_NAME`. The script runs one SELECT inside a `READ ONLY` transaction.
- Recommended: on any shared or copied ERP database, use a dedicated user with SELECT only, e.g. `CREATE USER 'import_ro'@'localhost' IDENTIFIED BY '…'; GRANT SELECT ON tmebd_prod.* TO 'import_ro'@'localhost';` and pass it via `ERP_DB_USER` / `ERP_DB_PASSWORD`. Root without a password is only for the local copy.
- `--from-snapshot` re-runs the merge from the last `erp_snapshot.json` without MySQL.
- `--photo-dir <dir>` (repeatable) overrides `photoDirs`, e.g. when the git-ignored `data/tmebd/web/` lives in another checkout.
- Re-running on the same data gives the same output (only `extractedAt` and the 120-day sales window move). Use it again for the pre-launch price refresh (#67).

## Pre-launch price check (#67)

One read-only command, run **before** re-importing:

```sh
pnpm --filter @technova/catalogue-import run price-check --client tmebd
```

- It compares every published product in the last import (`catalogue_merged.json`, what the store was loaded with) with the live ERP cash price, rounded up the same way the import rounds.
- It prints counts only:
  - checked and changed
  - up and down
  - newly priced (call for price → a price) and no longer priced
  - missing from the ERP
  - inactive in the ERP (`status` ≠ 1): the shop may have retired the product, so decide whether it stays on sale
- The details go to `<outDir>/price-check-<date>.csv`: ERP id, SKU, name, imported price, ERP price now, missing, inactive. The file is git-ignored because it holds prices. The owner signs off on this file.
- After sign-off, re-run `import` (the report's 20-product spot check runs again).
- Then run the backend loader as a **dry run first**: `CLIENT=tmebd pnpm --filter @technova/backend import:catalogue dry-run`. Review its `import-report-<date>T<time>-dry-run.csv`: every `price X → Y` note must match the signed-off price check. Only then run it for real. On existing products the loader refreshes prices, cost, call for price and specs (also a spec staff changed), and the name and text staff have not edited: `docs/runbooks/catalogue-reimport.md`.
- Dry run on 3 Dec 2026: 960 published checked, 0 changed.

## Category tree

**Category tree approved by product owner (lead), 3 Dec 2026.**

Nine top-level groups as in ADR 0008 §1. The research categories (`RESEARCH_BRIEF.md`) are the leaves, so researched products drop straight in.

| Top level                           | Leaves                                                                | Why                                                                                                                       |
| ----------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `cctv-camera` CCTV Camera           | ip-camera, hd-analog-camera, wifi-camera, 4g-solar-camera, ptz-camera | The core range; shoppers choose by camera technology first                                                                |
| `recorder` Recorder (NVR / DVR)     | nvr, dvr-xvr                                                          | NVR goes with IP cameras, DVR/XVR with HD analog                                                                          |
| `network` Network                   | poe-switch, network-switch, router-wifi                               | PoE switches are a CCTV purchase, so they get their own leaf                                                              |
| `storage` Storage                   | hard-disk-storage                                                     | Surveillance HDDs, SSDs, memory cards, pen drives                                                                         |
| `power` Power                       | ups-power                                                             | UPS, IPS, batteries, adapters, power strips                                                                               |
| `access-intercom` Access & Intercom | access-control, intercom-telephone                                    | Research "Intercom & Doorbell" is mostly PABX and telephones in this catalogue, so the leaf is named Intercom & Telephone |
| `display-media` Display & Media     | monitor, smart-tv-media, projector, pa-sound-system                   | Screens and sound sold alongside installations                                                                            |
| `office` Office & Computer          | computer-accessories, printer-toner, laptop-desktop                   | The small IT range; laptop-desktop has no research category (4 ERP items)                                                 |
| `accessories` Accessories           | cctv-accessories, cable-connectors, other                             | Install material: racks, pipes, baluns, cables, connectors                                                                |

Rules for resolving a product's category (in this order):

1. Research category, when research confidence is **high or medium**.
2. For an ERP category marked `refine=yes` (CCTV, IP CAMERA, POE, NETWORKING, COMPUTER ACCESSORIES, CCTV ACCESSORIES …): the first matching rule in `category-rules.csv`.
3. Otherwise the ERP category's default in `category-map.csv`.

A product that ends on a top-level group (no leaf found) is flagged `category_not_leaf` and stays a draft. An ERP category missing from the map stops the import with a list.

## Attributes (#775)

The attribute sheet (`builder_attributes.csv`) is not in git because it carries ERP prices, so its corrections live in two reviewable places:

- **`attributesNotFor` in `import.json`:** category handle → attribute keys that are dropped for that category and everything under it. `network` drops the camera and recorder attributes, so a switch never gets a resolution.
- **`attribute-fixes.csv`:** one row per product and attribute: a number attribute, or the text filters `lens` (`2.8 mm`, `2.8-12 mm`) and `ip_rating` (`IP67`), and the builder attribute `signal` (`ip`, `hd_analog`, `hybrid`), the door access attributes of the Security builder (issue 606; from the maker's datasheet for that exact model, else left empty) `door_part` (what the product is on a door: `exit_button`, `lock`, `bracket`, `power_supply`, `backup_battery`), `lock_fail_mode` (`fail_safe`, `fail_secure`), `bracket_type` (`u`, `l`, `z`, `zl`), `terminal_functions` (`access`, `attendance`, `access/attendance`) and yes/no `door_relay` (the terminal drives a door lock), and the yes/no attribute `hdd_surveillance` (`true` or `false`: a disk its maker sells for recorders, from the maker's page or an ERP name that says Surveillance; never guessed, so a disk with no value is not claimed). A value sets it (also for a product with no sheet row, which is how researched filter values are added); an empty value removes a wrong one. `source` is required and says where the value comes from. The import stops on an unknown ERP id, a non-number attribute, a repeated pair or a missing source.

**Power (issue 74):** the sheet's `power` column may name one input or several (`PoE/12V`, `12V/PoE`, `poe + 12v`, `12V, PoE`); they become one value in a fixed order (`12v/poe`), which the store keeps as a list, so the product matches the PoE filter and the 12 V filter. Known inputs: `12v`, `poe`, `ac`, `solar`, `battery`, `usb_5v`. An input the import does not know leaves the product's power empty and is named, with the ERP ids, under "Attributes" in `REPORT.md`. The Package Builder plans a cabled IP camera on PoE whatever its power says; `12v` only matters for a Wi-Fi or 4G camera's adapter.

Rule for PoE ports and PoE budget: fill only from data in this repo, and only with two things that agree or one that is explicit:

1. checked research (`key_specs` at high or medium confidence) states it;
2. the ERP name counts the PoE ports apart from the uplinks ("8POE+2UPLINK", "4\*10/100MBPS POE PORT") or states the budget ("- 120W");
3. the ERP name gives a port count and the model number confirms it is the PoE count, by a pattern that checked research shows for the same maker (BDCOM `-8P`, Dahua `-4ET-36`, Hikvision and Uniview models whose own number is the larger total).

A plain "8 PORT POE SWITCH" with no model number is left empty: the 8 may be the total. Nothing is looked up on a website for this.

The category icons are loaded by the backend loader (`import:catalogue`) into category metadata `icon`. Like the Bangla names, an icon is only filled where it is missing: one changed in the admin is kept.

## Merge rules (#62)

- **ERP wins** for prices (cash = `prod_models.sell_price`), cost (`purchase_price`), code (= SKU) and stock (kept, but `trusted: false`).
- **Research wins** for copy and specs. For name, brand, model number and category only at high/medium confidence. Low confidence means inferred (`RESEARCH_BRIEF.md`), so its `key_specs` are **dropped** and never reach a page (lead, 3 Dec).
- Brand: research brand (canonicalised through `brands.csv`), else the earliest curated alias in `model_name`, else a curated model prefix (`DH-` = Dahua). Unknown brands are reported, never guessed. Research "Generic" = no brand.
- Conflicts (brand, model number, category) are listed per product and counted in the report. Price drift since research is flagged.
- **Discontinued by the maker** (research `discontinued: true` or an override) is a flag, not a status (lead, 3 Dec): `metadata.manufacturer_discontinued = true`, and the product stays published while TMEBD has stock. After the go-live count, a discontinued product with 0 stock is unpublished (see the stock count below).
- No prices or costs in tracked files: research rows carry none, and `test/tracked-data.test.ts` fails on any price or cost key in a tracked `data/` or `clients/` file (#662).

## Product-owner decisions (lead, 3 Dec 2026)

| Topic                                    | Rule in the import                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Card price                               | Left null; the storefront shows no card price at launch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| No cash price                            | `call_for_price` (`variant_price_info.call_for_price = true`) when the product passes the launch gate below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Decimal prices                           | Rounded up to whole taka (`prices.cash`; ERP value kept as `cash_erp`). Items whose name matches `metreNamePattern` (cables) get `metadata.unit = "m"`, `sell_by_length: true`; other decimal items are listed for a unit check. Whole-taka items are also per metre when the name matches `metreWholeAmount.namePattern` (network and fibre cable, not patch leads or connectors) and the amount is under `metreWholeAmount.below` (৳100: a per-metre rate, never a box).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Rental lines                             | ERP categories in `excludeErpCategories` (projector rent) get status `excluded` and never reach the store.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| SKU                                      | ERP code (`skuFallbackPrefix` + ERP id if the code is ever empty).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Published at launch (#66, revised 3 Dec) | Leaf category + name + (brand, researched generic, or real model number) + (valid price or call for price). No photo needed: `metadata.needs_photo = true`. No photo or no checked (high/medium) copy: `metadata.seo_noindex = true`. Rentals, excluded and nameless rows never publish. `publishRequiresPhoto` in `import.json` turns the photo requirement back on. `copyApproved: true` in `import.json` (owner, 4 Dec: all researched copy approved) counts a description from low-confidence research as checked copy, so those products are noindex only while they have no photo; names, specs and manufacturer images from low-confidence research stay untrusted, and a product with no description stays noindex. Counts (indexed vs noindex) and a 20-product ERP price spot check in `REPORT.md` (compares the live ERP price rounded up with the imported price; re-run at the pre-launch price refresh, #67). A manufacturer image counts as a photo only with high/medium research. |
| Duplicates and O/0 code typos            | Listed in `REPORT.md` for the shop to fix in admin; never merged or renamed automatically (`codeTypoPattern`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Owner overrides (#73)

`overrides.csv` holds product-owner decisions, one row per change: `erp_id,field,value,reason`. They win over ERP and research and are listed in `REPORT.md` ("Owner overrides").

| Field            | Value                             | Effect                                                                                                                                                                                                                                                                              |
| ---------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exclude`        | `yes`                             | Status `excluded`: never reaches the store (ERP placeholders, services).                                                                                                                                                                                                            |
| `discontinued`   | `yes`                             | `metadata.manufacturer_discontinued`: published while in stock, unpublished after the count at 0.                                                                                                                                                                                   |
| `call_for_price` | `yes`                             | Sold as call for price even with an ERP cash price (a price that is wrong for how the item is sold, issue 840). The loader re-applies it on every run: **delete the row once the shop has set the sale unit in admin**, or the next import puts the product back to call for price. |
| `category`       | a leaf handle                     | The store category, whatever the ERP bucket, rules or research say.                                                                                                                                                                                                                 |
| `name`           | the store name (≤ 120 characters) | The name the store shows, over research and ERP; without a model number the handle follows it. **Only when the product is first created**: the loader never renames an existing product, so on an installed store rename it in admin (the slug-change 301 applies there).           |
| `model_number`   | the corrected MPN                 | Model number, handle, and the ERP name (where it repeats the ERP code). **The SKU keeps the ERP code** so the count sheet matches.                                                                                                                                                  |

The import stops on a row it cannot apply exactly: an unknown field, a category that is not a leaf, a field given twice, a missing reason, or an ERP id that is no longer in the extract.

Applied on 12 Dec 2026 (owner, #113): exclude six ERP rows that are service or labour lines and placeholders, not products: 67 (PABX machine with service charge), 677 (rack dismantling), 678 (cabling and installation labour for 98 nodes), 1426 ("Software and centralization"), 676 (a bundle of installation sundries from a quotation) and 70 (placeholder "CAMERA"). Published at launch goes from 1,168 to 1,162.

Applied on 3 Dec 2026 (lead): exclude 71 (ERP placeholder "ACCESSORIES"); discontinued 24 and 1497 (research); categories 658 and 1497 → NVR, 962 → HD analog camera, 1651 → UPS & power; model codes 1503 (`IPC` prefix), 1317 (`CAB-LC3100B-CCA-IN`), 986 (`KX-T7786MX`) and 16 of the 18 letter-O-for-zero typos. Left for TMEBD to check on the box: **1140** (`DS-2CE76DOT` has no suffix; research reads it as `DS-2CE76D0T-EXLPF`) and **1513** (`DS-2CE10FOT-LFS` is probably `DS-2CE10DF0T-LFS`, the same camera as 1686).

## Draft copy (#76, #77, owner 24 Dec 2026)

`copy-drafts.csv` is a **review sheet, not an input**. No import command, loader or page reads it, so a row here publishes nothing, changes no product and makes nothing indexable. Staff approve or correct each row; only then does `copy-approve` take it into the files the importers read (see "Approve step" below).

Batch 1 (24 Dec 2026): 40 products. Order: first the products in the committed top-seller research batches (`data/tmebd/enriched/top100_*.json`, file order) whose maker has a page for the exact model; then IP cameras, HD analog cameras, DVR/XVRs and NVRs of the brands with the most products in those categories (Dahua, then Uniview; Hikvision is on a never-fetch host), lowest ERP id first, at most four per brand and category.

Rules the drafts follow:

- Facts only from the maker's own product or datasheet page for that exact model (`source_url`, read on `retrieved_on` with plain requests, robots.txt respected, never a never-fetch host, never a retailer). Where the page covers several lens or channel versions, only the values of this model's column are used.
- Original wording: no sentence copied from the maker, and none shared with another shop's text for the same product.
- No prices, no warranty promises, no superlatives or claims that cannot be checked. A product with no maker page for its exact model is skipped, not guessed.
- Bangla follows `docs/l10n/glossary.md`: shop Bangla, Latin digits, brand, model and technical terms in English.

| Column              | What                                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `erp_id`            | The product (ERP id, as in `overrides.csv`)                                                                                                                                        |
| `brand`             | For the reviewer; taken from the research file                                                                                                                                     |
| `model_number`      | For the reviewer; taken from the research file                                                                                                                                     |
| `short_description` | English description, two to four sentences, written for a shop that installs CCTV                                                                                                  |
| `key_specs`         | `Label: value; Label: value` (the `copy.csv` format)                                                                                                                               |
| `features`          | `a; b; c` (the `copy.csv` format)                                                                                                                                                  |
| `best_for`          | `a; b`: where the product fits (the product page's "Best for" note)                                                                                                                |
| `cons`              | `a; b`: limits the maker's page states, such as no microphone; empty when it states none                                                                                           |
| `in_box`            | `a; b`: only where the maker's page lists the box contents; otherwise empty                                                                                                        |
| `summary_bn`        | Short Bangla summary for the `/bn` product page (at most 600 characters)                                                                                                           |
| `source_url`        | The maker's page the facts were read from                                                                                                                                          |
| `retrieved_on`      | The day it was read (YYYY-MM-DD)                                                                                                                                                   |
| `status`            | `draft` until a staff member approves the row, then `approved`                                                                                                                     |
| `approved`          | Empty in a draft. On approval: the day it was approved (YYYY-MM-DD)                                                                                                                |
| `approved_by`       | Empty in a draft. On approval: the approver's staff role key (`owner`, `manager`, `content_seo`, … from `packages/permissions`). **Never a name or initials**: this file is in git |

Checks (`pnpm --filter @technova/catalogue-import test`, `test/copy-drafts.test.ts`): the columns above; a known ERP id, once; a `draft` row has `approved` and `approved_by` empty, an `approved` row has a real date and an approver given by staff role key; an https source that is not on a never-fetch host; key specs that parse; Bangla text in NFC with Latin digits and inside the length limit; no internal wording (#112); no safety promise (#1874: fire doors, a safe or emergency exit, fail-safe or fail-secure; `packages/clients/src/safety-wording.ts`, also checked in `copy.csv` and the research file); no price, price claim (cheap, low-cost, affordable, budget; a PoE or power budget is a spec), warranty word or superlative. **Own wording:** against every other shop's `copy.csv` row for the same ERP id, a description may share no whole sentence (four words or more, case and punctuation ignored) and at most 30% of its distinct five-word sequences. Batch 1 measured: 0 shared sentences; five-word overlap 16.4% at most, 0.8% median, 0% for 20 of 40.

### Approve step (`copy-approve`)

```sh
pnpm --filter @technova/catalogue-import run copy-approve --client <id> --dry-run   # prints every change, writes nothing
pnpm --filter @technova/catalogue-import run copy-approve --client <id>             # writes the two files below
pnpm --filter @technova/catalogue-import run copy-approve --client <id> --replace   # also overwrites text approved earlier
pnpm --filter @technova/catalogue-import run copy-approve --client <id> --page-content-only   # page-content.json alone
```

It reads `clients/<id>/import/copy-drafts.csv` and nothing else of the shop: no database, no ERP, no network (`packages/catalogue-import/src/copy-approve.ts`). Rows still `draft` are counted and left alone. For every other row:

- **Where the text goes.** `short_description`, `key_specs`, `features` and the approval date become the product's row in `copy.csv` (the format in "Own product copy" of `clients/arvex/import/README.md`; an existing `name` in that row is kept, a new row has none, so the catalogue's name stays). `best_for`, `cons`, `in_box` (as lists) and `summary_bn` become the product's `content` in `page-content.json`, the file `import-page-content` takes (`{ "products": [{ "external_id": "<ERP id>", "content": { … } }] }`). The importer only changes the keys it is given and takes an empty list as "clear". So a list that is empty in the draft and was never written is left out (what staff typed in the admin stays), and a list written earlier and emptied since is written as `[]` on `--replace`, so the old text leaves the shop on the next `import-page-content` run (the output marks it `emptied`). Other products, other keys of a product (`pros`, `seo`) and the `categories` and `brands` in that file are kept as they are. `approved_by` stays in the drafts file: neither importer has a place for it.
- **Refused** (listed with the reason, nothing written for that product): a row that fails any check above, including an approval without a date or with anything but a staff role key in `approved_by`; a description that repeats the `copy.csv` text of another shop on the same catalogue (same limits: no shared sentence, at most 30% of its five-word sequences); page content the admin's own validation would refuse (`validateContent`, at most 10 items of 200 characters a list); an ERP id given twice.
- **Held** (listed, nothing written): a product that already has a `copy.csv` row or page content with other text. `--replace` overwrites it. To change approved text: correct the row in `copy-drafts.csv`, set the new approval date, and run with `--replace`.
- **Idempotent.** A row whose text is already in both files is `unchanged`; a second run writes no file.
- **Exit code** 1 when a row was refused or held (the other rows are still written), so a script notices.
- **`ownCopy`.** The import stops on a `copy.csv` in a shop without `"ownCopy": true`, so without that key the command only runs with `--dry-run` or with `--page-content-only` (which leaves `copy.csv` alone and writes the Bangla summaries and notes only).

### What `"ownCopy": true` does (an owner decision, not switched on here)

`copy.csv` is only read with `"ownCopy": true` in `import.json`. Switching it on changes the rule for **every** product of the shop, not only the approved ones:

- Only a product with a `copy.csv` row counts as having checked copy. **Every published product without an approved row becomes noindex** (`seo_noindex`, reason `unapproved_copy`), and `copyApproved` (the owner's 4 Dec approval of the researched copy) stops counting. With batch 1 fully approved that is 40 products with own copy and every other published product noindex until its row is approved.
- Those products stay on sale and keep the researched text on their page; only the search-engine flag changes. A photo is still needed for indexing.
- A product whose text staff edited in the admin keeps the staff text and stays noindex until the loader runs with `force-copy` (see "Own product copy" in `clients/arvex/import/README.md`). A `seo_noindex` that staff saved by hand is never changed by the loader.
- `packages/clients/test/import-config.test.ts` lists the keys in which a shop on a shared catalogue differs from the catalogue owner (`ownCopy` is one today). Switching it on for the catalogue owner changes that list: update the test in the same change.

`page-content.json` does not depend on `ownCopy`: `best_for`, `cons`, `in_box` and `summary_bn` are page notes, not the indexed description.

### Recommended order

1. **Review.** Staff read each row of `copy-drafts.csv` against its `source_url`, correct the text in place, and set `status` to `approved`, `approved` to the date and `approved_by` to their staff role key (for example `owner` or `content_seo`), never a name or initials. Commit that on a branch; the package tests check every row.
2. **Plan.** `copy-approve --client <id> --dry-run`. Fix what it refuses.
3. **Owner decision on `ownCopy`.** Either keep it off for now and ship the notes and Bangla summaries only (`--page-content-only`), or switch it on once enough of the range is approved that the rest going noindex is acceptable. Do not switch it on with a handful of rows.
4. **Write.** `copy-approve --client <id>` (with `ownCopy` on) or `--page-content-only`. If `ownCopy` goes on, put `"ownCopy": true`, `copy.csv` and the test change above in **one** PR: the import fails with one and not the other.
5. **Import and loader** (only with `copy.csv`): `import --client <id> --dry-run`, then for real; check the own-copy and noindex counts in the report; then `CLIENT=<id> pnpm --filter @technova/backend import:catalogue dry-run`, then for real, staging before production.
6. **Page text**, after the loader (products are matched by ERP id): `medusa exec ./src/scripts/import-page-content.js file=<absolute path of clients/<id>/import/page-content.json> dry-run` (`pnpm --filter @technova/backend import:page-content` locally), then without `dry-run`. The path is read from the backend folder, so give it in full; `copy-approve` prints it. Every change is audited (actor `system`, `import-page-content`).
7. **Check** a few product pages in English and `/bn`, and the noindex counts in the loader report.

## Handles (#63)

- Handle = brand + model number (no repeat when the model already starts with the brand), else the product name; lowercase, hyphens, ASCII; no ids or query strings.
- Category handles and storefront paths (`brand`, `bn`, `price-list`, `compare`, `guides`) win. A clashing product gets its real ERP code as a suffix, then `-2`, `-3` … in ERP id order (stable across runs).
- Same brand + model on two ERP rows is flagged `possible_duplicate` for the owner to merge or retire.
- **Same model number, different names (issue 73):** `REPORT.md` also lists every pair of published products whose model numbers are equal without case, spaces and hyphens, with both ERP ids and handles. A warning only: nothing is unpublished, merged or renamed. A pair is a variant and is only counted, not listed, when both ERP names state a different capacity, length, colour, line or port count (and the like), or the two have different brands (`src/duplicates.ts`).

## Go-live stock count (#79 sheet, #629 import)

```sh
pnpm --filter @technova/catalogue-import run stock sheet --client tmebd
pnpm --filter @technova/catalogue-import run stock count --client tmebd --file <filled .xlsx or .csv> [--dry-run]
```

- **sheet** writes `data/tmebd/.out/count-sheet.xlsx` (printable A4 landscape, header repeated on every page, a "Guide" tab for staff) and `count-sheet.csv`.
  - One row per **published** product, grouped in category-tree order (shelf order), then brand, then model.
  - The columns are `sku, location, quantity` (the admin stock upload, #318), then category, brand, model, name, and "checked by / notes".
  - It is a **blind count**: no ERP stock and no prices. Location comes from `stockLocation` in `import.json` (`showroom`).
- **count** reads the filled XLSX or CSV and writes `stock_count.json` (one level per published product) and `stock-count-report.md`, both git-ignored.
  - Valid rows are applied.
  - Each level has a `status`:
    - `counted`: load the quantity.
    - `not_counted` (blank or missing row): load **0** (out of stock, Notify me).
    - `problem`: the row was rejected (two or more filled rows for one SKU, a negative, a non-digit quantity, or another location). It is listed as **recount before loading**, and the importer (#629) skips it; it is never a silent 0.
  - **Discontinued with 0 stock** (counted 0 or not counted) gets `unpublish: true` and is listed in the report; the importer (#629) unpublishes it. A `problem` row is never unpublished: its stock is unknown until the recount.
  - Unknown SKUs, and known but unpublished SKUs found on the shelf (`not_published`), are listed and never created.
  - Blank rows are ignored when looking for duplicates. Staff write one row per product with the total of showroom + shelves + store room.
  - The report also lists counts that differ from ERP stock by more than 20% (recount, #80) and has a sign-off line for the stock owner.
  - Re-running the same sheet gives the same result.

## Photo enrichment (#65, daily until launch)

Official images from the manufacturer's or a distributor's **public product page**, matched by exact model number. Never TMEBD's current website, never AI images.

```sh
pnpm --filter @technova/catalogue-import run photos worklist --client tmebd --limit 50
pnpm --filter @technova/catalogue-import run photos fetch --client tmebd --id <erp_id> --page <product page url> [--image <url>] [--note "…"]
pnpm --filter @technova/catalogue-import run photos record --client tmebd --id <erp_id> --status not_found --note "…"
pnpm --filter @technova/catalogue-import run photos research-images --client tmebd [--limit 50]
```

- **What counts as a photo (issue 75):** a file in a photo folder (`photoDirs`, what `media build` uploads). A checked manufacturer image link that was never downloaded is a known source, not a photo: the product keeps `needs_photo` and `seo_noindex`, carries the flag `photo_source_known`, and is counted apart in `REPORT.md`. `research-images` downloads those.
- **Worklist:** published products with `needs_photo` (no photo file yet, whether or not a source is known) and a brand + model number, ordered by ERP sales (120 days), then category leaders (cameras, NVR/DVR, HDD, PoE switches), then the rest.
- **fetch** sends an honest user agent (`technova-catalogue-import/0.1`) and waits 1.5 s between requests.
  - It refuses the client's own website (any host under `client.json` `domains`) and any host already logged as `blocked` (override only with `--retry-blocked-host`), before sending a request.
  - It checks robots.txt (RFC 9309) for every host, including each redirect hop (max 3), on path + query: the most specific user-agent group only; 4xx = allow all; 5xx or network error = disallow all. robots.txt is cached per host, and the 1.5 s pause applies to every request.
  - It stops on any bot challenge (403/429/503, captcha), with no workaround.
  - It requires the exact model number on the page, takes `og:image` or else the image labelled with the model, and saves `<erp_id>.<ext>` to the git-ignored `data/tmebd/web/`.
- **Visual check:** every download is checked by eye before it counts. A wrong picture is deleted and recorded as `no_image` with the reason.
- **`photo-sources.csv`** (in git, no prices) logs every attempt with its status (`downloaded`, `blocked`, `robots_disallowed`, `not_found`, `model_not_on_page`, `no_image`), source page, image URL and date.
- **Sites that cannot be used automatically (3 Dec 2026):**
  - hikvision.com serves a JavaScript captcha challenge.
  - Dahua's image host `material.dahuasecurity.com` disallows all paths in robots.txt.
  - Uniview disallows `/Products/Dedicated/` (the "-A1"/regional models).
- **Never-fetch hosts:** `neverFetchHosts` in `import.json` (Dahua's image hosts, hikvision.com), every host logged `blocked`, and every image host whose robots.txt disallowed an image. Each entry covers the domain and all its subdomains (`hikvision.com` also blocks `assets.hikvision.com`: a brand that blocks bots on its main site is not used through another host, owner 3 Dec). No request goes to them again, not even for robots.txt (`--retry-blocked-host` lifts only the logged ones, never the configured list).
- **research-images** fetches the `image_url` of trusted (high/medium) research for products with no own photo, once per URL: a URL already in `photo-sources.csv` is never tried again. Images on a never-fetch host are logged `blocked` without a request. Every download still gets the visual check.

## Photos to R2 (#65)

```sh
pnpm --filter @technova/catalogue-import run import --client tmebd               # handles first
pnpm --filter @technova/catalogue-import run media build --client tmebd [--dry-run]
pnpm --filter @technova/catalogue-import run media upload --client tmebd --dry-run # once R2 exists: drop --dry-run
```

- **build** reads only photos already in the photo folders (checked by eye). It never downloads anything.
  - Every product the loader creates gets its main photo `<erp_id>.<ext>` (excluded products skipped), then any other angles saved beside it as `<erp_id>-2.<ext>`, `<erp_id>-3.<ext>`… in number order (rank 2, 3…).
  - Each photo is flattened on white and made in AVIF, WebP and JPEG at 400, 800 and 1200 px on the long edge. Sizes are never upscaled, so a 1000 px photo gives 400/800/1000.
  - Files go to `<outDir>/media/`, and `<outDir>/media-manifest.json` is written. Both are git-ignored.
- **Keys** are `products/{handle}-{n}-{hash8}-{width}.{ext}`, where `hash8` is the first 8 hex digits of the SHA-256 of the source photo.
  - The same photo always gives the same key, so re-running makes nothing.
  - A replaced photo gets a new key, so the CDN can cache with `immutable`.
- **upload** sends only the keys the bucket does not have, with `Cache-Control: public, max-age=31536000, immutable`.
  - It uses the server's `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` (environments.md §3.1).
  - Without them, `--dry-run` reports what would upload, and a real run stops.
- **Manifest for the loader** (attach by `external_id` = ERP id). For each image:
  - Medusa `images[].url` = `S3_FILE_URL/` + `url_key` (largest JPEG: works in feeds and order emails).
  - `thumbnail` = `S3_FILE_URL/` + `thumbnail_key` (400 px JPEG).
  - `alt` = brand + model + category name.
  - `files[]` lists every format and width with the real pixel size, for `srcset` and CLS-free dimensions.
