# Duplicate and identity audit: summary

12 Dec 2026. Source: `catalogue_merged.json` (1,232 products, TMEBD ERP extract of 4 Dec) checked against the local ERP copy. Detail: `duplicates-audit.csv` (103 groups, 243 products). Nothing was merged or changed; every row is a proposal for the owner, with an empty "your answer" column.

## Counts per action

| Suggested action | Products | High | Medium | Low |
| --- | ---: | ---: | ---: | ---: |
| merge into another SKU (row is dropped) | 31 | 13 | 18 | 0 |
| keep (merge target) | 31 | 13 | 18 | 0 |
| keep both as variants | 8 | 0 | 8 | 0 |
| exclude? (not a sellable item) | 32 | 6 | 17 | 9 |
| ask | 130 | 0 | 54 | 76 |
| keep (listed for comparison only) | 7 | 0 | 5 | 2 |
| already excluded by the import | 4 | 4 | 0 | 0 |

Groups by main action: 31 merge (13 high, 18 medium), 3 variants, 9 exclude (4 high, 4 medium, 1 low), 60 ask (26 medium, 34 low).

How to read confidence:
- **High merge**: identical manufacturer code after a typo or spacing fix, and prices within 10%, or the second row has no price, stock or sales.
- **Medium merge**: same code or same generic spec, but the prices differ or the item is unbranded. The owner should confirm which price stands.
- **Ask**: same size or spec with clearly different prices (the six rack pairs), revision suffixes with stock on both rows (-DL / -DL2), rows naming two codes, and unbranded cables, baluns and adaptors.

## Effect on the description backlog

832 products have no written description yet. 5 of them are already excluded by the import (ERP ids 53, 54, 71, 74, 1231), so 827 really remain.

| If accepted | Unwritten products that drop out | Remaining |
| --- | ---: | ---: |
| High-confidence proposals only | 18 (12 merges, 6 excludes) | 809 |
| High and medium | 50 (18 + 32) | 777 |
| High, medium and low excludes | 59 | 768 |

- One high-confidence merge drops a row that is already written: DS-2CE76G0T-LPFS/S, merged into DS-2CE76GOT-LPFS (also written). Three medium merges also drop written rows (TME-0175, TME-0237, TME-0228).
- A further 67 unwritten products sit in "ask" groups. Writing them should wait for the owner's answers, because the answer decides whether the row survives and what it is.
- The saving is modest. The duplicates are concentrated in rows that are already written (batches 1 to 4 cover the best sellers), so the main benefit is a cleaner store, not fewer descriptions.

## How the import would apply the answers

**Excludes: the mechanism exists.** One line per row in `clients/<id>/import/overrides.csv`:

```
erp_id,field,value,reason
677,exclude,yes,"Service line (rack dismantling), not a product (duplicates audit, 12 Dec)"
```

`packages/catalogue-import/src/merge.ts` gives the row the status `excluded` and the backend loader skips it. A reason is required, and the import fails on an ERP id that is not in the extract.

**Merges: there is no merge mechanism.** `overrides.csv` supports `exclude`, `discontinued`, `call_for_price`, `category`, `name` and `model_number` only. Two ways to apply a merge:

1. **No code change (works today):** exclude the dropped row with a reason naming the surviving SKU. Because there is no ERP sync and stock comes from the go-live count, nothing else has to move. Add a `name` or `model_number` row for the survivor where its ERP text carries the typo.
2. **Smallest code change (recommended if more than a handful are accepted):** a `merge_into` field whose value is the surviving ERP id. It would behave as `exclude`, plus: fail if the target is missing, excluded or itself merged; add a `merged_into` flag; list the merges in `REPORT.md`. About 25 lines in `overrides.ts` and `merge.ts`, plus tests. It keeps the audit trail in one place and stops a later edit from excluding the survivor by mistake.

Limits that apply to both:
- **Prices cannot be overridden** (the overrides file carries no prices by design). The survivor keeps its own ERP price, so each merge target in the CSV is the row whose price should stand. Where the owner prefers the other row's price, swap the target or correct the price in the ERP before the import.
- **The SKU stays the ERP code.** A survivor such as DS-2CE76GOT-LPFS keeps the letter O in its SKU; the existing `model_number` override already shows the correct code to customers.
- **Stock count:** the count sheet lists published products only, so a dropped SKU is not on it. Staff count its units under the surviving SKU. Nine rows proposed for merging hold ERP stock today (ERP ids 1682, 1477, 835, 864 at high confidence; 427, 584, 1591, 1182, 1180 at medium).
- **Stores that are already loaded** (staging): the loader skips an excluded row but does not remove a product it created earlier. Unpublish those in admin, or reinstall. A fresh production install is clean.
- **"Keep both as variants"** has no import support: the import creates one product with one variant per ERP row. The three variant groups would stay as separate products at launch and be combined in admin afterwards, or be left as they are.
- **Arvex:** `clients/arvex/import/` does not exist yet. The `arvex` ERP copy uses the same ERP ids but lacks 56 of the newest TMEBD rows; 11 products in this audit are not in it (ERP ids 1633, 1638, 1639, 1645, 1657, 1661, 1669, 1681, 1682, 1684, 1686). An Arvex overrides file must leave those out, or the import stops on the unknown id.

## Method

- Model codes normalised (upper case, O→0, I→1, spaces, hyphens and slashes removed) and compared exactly, by prefix (suffixes such as /S, -L, -D, DL2) and by one-character edits. 218 one-character pairs were reviewed; nearly all are real model families (dome / bullet, lens, channel count) and are not listed.
- ERP names compared by token overlap within each top category after unifying units (m / meter, inch / inchi, port, GB, U).
- All 538 products without a model code were read in category order for repeated generic items (HDMI cables, stands, baluns, adaptors, racks, disks).
- Rows naming two codes: a slash or "||" between codes, a two-lens code such as F28(40), or an ERP code that disagrees with the researched model.
- Non-sellable rows: service and labour wording, bundles, one-word names, rows with no brand, model, price, stock or sales, and a ৳1 price.
- Not verified against manufacturer pages: this audit used the catalogue and ERP only. Where a code's existence matters (for example IPC3641LB vs IPC3614LB), the row is medium, not high.
