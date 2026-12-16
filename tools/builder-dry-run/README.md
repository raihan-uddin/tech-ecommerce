# Builder dry run (#1347)

Runs the shared builder engine (`packages/clients/src/builder-engine.ts`) over a matrix of answers
on a real catalogue snapshot: place (home, shop, office, warehouse) × cameras (2, 4, 8, 16, 32) ×
signal (analog, IP), the Quick quote defaults and the ready-made packages. Pure and offline: no
database, no network, no write.

```
node tools/builder-dry-run/run.ts --snapshot <snapshot.json> [--after <catalogue_merged.json>]
     [--accessories <acc.json>] [--drop-categories wifi-camera,4g-solar-camera] [--rank]
     [--label name] [--out dir]
```

- **Snapshot:** one JSON row per published variant (see `snapshot.sql`): ids, handle, title, brand,
  base price, call-for-price flag, whether stock is tracked and the inventory levels, cost, builder
  attributes and category handles. Catalogue data only: no customers, no orders. Run it read-only
  against the installation's Postgres and keep the result out of git.
- **`--after`:** replaces the snapshot's attributes with those of a catalogue build, to see the
  store as it will be once an import is loaded.
- **`--accessories`:** `{ "balun": <erp id>, "balun_units_per_camera": 2, "power_adapter_12v": …,
"cat6_per_m": …, "coax_per_m": null, "conduit_per_m": … }`: the products the shop would choose in
  Admin → Builder rules. Without it the engine adds no accessories (the live shop has none set).
- **`--drop-categories`:** what-if: removes the builder attributes of products filed under these
  category handles.
- **`--rank`:** what-if ranking of products whose missing data would change the most builds (fills
  a plausible value, repeats the run; nothing is stored).
- **Output:** `<label>.md` (table, reasons, anomalies, parts chosen), `<label>-cases.json`, and
  `<label>-rank.md` with `--rank`.

Installation is priced with the default bands (it does not change which parts are chosen).
