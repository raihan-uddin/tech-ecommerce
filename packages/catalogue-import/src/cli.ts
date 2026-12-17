// One-time catalogue import, steps #60–#63: ERP extract → category map → research merge → handles → report.
// Usage: pnpm --filter @technova/catalogue-import run import --client <id> [--dry-run] [--from-snapshot]
//        [--photo-dir <dir> …]
// Reads MySQL with SELECT only, inside a READ ONLY transaction. Writes JSON to the client's outDir
// (git-ignored: it holds prices and cost) and the counts-only report into clients/<id>/import/.
// A client with `catalogueFrom` gets the other client's catalogue without its cost and stock.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveImport } from "@technova/clients/import-config";
import { loadAttributeFixes } from "./attribute-fixes.ts";
import { loadBrands } from "./brand.ts";
import { loadCategoryConfig, unmappedErpCategories } from "./category.ts";
import { loadOwnCopy, type OwnCopy } from "./copy.ts";
import { parseCsv, parseTsv } from "./csv.ts";
import { liveCashPrices, readErp } from "./erp.ts";
import {
  buildSnapshot,
  ERP_QUERY,
  excludeParam,
  withoutCostAndStock,
  type ErpRow,
  type Snapshot,
} from "./extract.ts";
import {
  BOOLEAN_FIX_ATTRS,
  mergeCatalogue,
  NUMBER_ATTRS,
  TEXT_ATTR_FORMATS,
  type Research,
} from "./merge.ts";
import { layerOverrides, loadOverrides } from "./overrides.ts";
import { blockedHostsOf, readSources } from "./photos.ts";
import { renderReport, spotCheckSample, type SpotCheck } from "./report.ts";

type ImportConfig = {
  erpDatabase: string;
  excludeItemIds: number[];
  placeholderCodePattern: string;
  excludeErpCategories: string[];
  metreNamePattern: string;
  metreWholeAmount?: { namePattern: string; below: number };
  codeTypoPattern: string | null;
  skuFallbackPrefix: string;
  /** Placeholder SKU prefix → this shop's own prefix (a shop selling another shop's catalogue). */
  skuPrefix?: Record<string, string>;
  publishRequiresPhoto: boolean;
  copyApproved?: boolean;
  /** This shop writes its own copy (`copy.csv` in its own folder); see merge.ts StorePolicy. */
  ownCopy?: boolean;
  rawExport: string;
  research: string;
  attributes: string;
  photoDirs: string[];
  neverFetchHosts?: string[];
  attributesNotFor?: Record<string, string[]>;
  attributesByCategory?: Record<string, Record<string, string>>;
  /** Category handle → product type added to ERP names that lack one (issue 765). */
  nameTypes?: Record<string, string>;
  outDir: string;
  report: string;
};

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));
const read = (p: string) => readFileSync(abs(p), "utf8");

function write(path: string, content: string, dryRun: boolean) {
  const rel = relative(repoRoot, abs(path));
  if (dryRun) {
    console.log(`[dry-run] would write ${rel} (${content.length} bytes)`);
    return;
  }
  mkdirSync(dirname(abs(path)), { recursive: true });
  writeFileSync(abs(path), content);
  console.log(`wrote ${rel}`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      client: { type: "string", default: process.env.CLIENT },
      "dry-run": { type: "boolean", default: false },
      "from-snapshot": { type: "boolean", default: false },
      "photo-dir": { type: "string", multiple: true },
    },
  });
  const client = values.client;
  if (!client) throw new Error("Pass --client <id> (or set CLIENT)");
  const dryRun = values["dry-run"];
  // The catalogue config folder: the client's own, or the one named by `catalogueFrom`.
  const source = resolveImport(client);
  const importDir = source.dir;
  const cfg = source.config as ImportConfig;
  const snapshotPath = `${cfg.outDir}/erp_snapshot.json`;

  // Category config first: an unmapped ERP category must fail before anything is written.
  const categories = loadCategoryConfig(
    parseCsv(read(`${importDir}/categories.csv`)),
    parseCsv(read(`${importDir}/category-map.csv`)),
    parseCsv(read(`${importDir}/category-rules.csv`)),
  );

  // #60 extract
  let snapshot: Snapshot;
  if (values["from-snapshot"]) {
    snapshot = JSON.parse(read(snapshotPath)) as Snapshot;
  } else {
    const rows = await readErp<ErpRow>(cfg.erpDatabase, ERP_QUERY, [
      excludeParam(cfg.excludeItemIds ?? []),
    ]);
    snapshot = buildSnapshot(rows, {
      database: process.env.ERP_DB_NAME ?? cfg.erpDatabase,
      placeholder: new RegExp(cfg.placeholderCodePattern),
      rawRows: existsSync(abs(cfg.rawExport)) ? parseTsv(read(cfg.rawExport)) : null,
      now: new Date(),
    });
  }
  const unmapped = unmappedErpCategories(
    categories,
    snapshot.products.map((p) => p.erp_category),
  );
  if (unmapped.length > 0) {
    throw new Error(
      `Unmapped ERP categories (add them to ${relative(repoRoot, importDir)}/category-map.csv):\n  ${unmapped.join("\n  ")}`,
    );
  }
  // Another client's catalogue comes without that client's cost and stock (owner, 12 Dec 2026):
  // removed here, before the snapshot or anything made from it is written.
  if (source.dir !== source.ownDir) snapshot = withoutCostAndStock(snapshot);
  if (!values["from-snapshot"])
    write(snapshotPath, JSON.stringify(snapshot, null, 1) + "\n", dryRun);

  // Product-owner overrides (optional files): fail on any row that cannot be applied exactly.
  // A client selling another client's catalogue adds its own file on top of the shared one.
  const erpIds = new Set(snapshot.products.map((p) => p.erp_id));
  const overrides = layerOverrides(
    [...new Set([importDir, source.ownDir])]
      .map((dir) => `${dir}/overrides.csv`)
      .filter((file) => existsSync(file))
      .map((file) =>
        loadOverrides(parseCsv(read(file)), categories, erpIds, relative(repoRoot, file)),
      ),
  );

  // This shop's own approved text (owner, 12 Dec 2026): only from the client's own folder, never
  // the shared one. With `ownCopy`, a missing file means no product has approved copy yet.
  const copyPath = `${source.ownDir}/copy.csv`;
  if (existsSync(copyPath) && cfg.ownCopy !== true)
    throw new Error(
      `${relative(repoRoot, copyPath)} is there, but import.json has no "ownCopy": true`,
    );
  const ownCopy: Map<number, OwnCopy> =
    cfg.ownCopy === true && existsSync(copyPath)
      ? loadOwnCopy(parseCsv(read(copyPath)), erpIds, relative(repoRoot, copyPath))
      : new Map();

  // Reviewed attribute corrections (optional file), checked as strictly as the overrides.
  const fixesPath = `${importDir}/attribute-fixes.csv`;
  const attributeFixes = existsSync(abs(fixesPath))
    ? loadAttributeFixes(
        parseCsv(read(fixesPath)),
        NUMBER_ATTRS,
        erpIds,
        TEXT_ATTR_FORMATS,
        BOOLEAN_FIX_ATTRS,
      )
    : new Map();
  for (const [key, map] of [
    ["attributesNotFor", cfg.attributesNotFor],
    ["attributesByCategory", cfg.attributesByCategory],
    ["nameTypes", cfg.nameTypes],
  ] as const) {
    const unknownCategory = Object.keys(map ?? {}).find((handle) => !categories.tree.has(handle));
    if (unknownCategory)
      throw new Error(`import.json ${key}: unknown category "${unknownCategory}"`);
  }

  for (const [handle, values] of Object.entries(cfg.attributesByCategory ?? {})) {
    for (const [key, value] of Object.entries(values)) {
      const format = TEXT_ATTR_FORMATS[key];
      if (!format || typeof value !== "string" || !format.test(value))
        throw new Error(
          `import.json attributesByCategory.${handle}: "${key}" = "${value}" is not allowed`,
        );
    }
  }

  const skuPrefix = cfg.skuPrefix ?? {};
  if (
    typeof skuPrefix !== "object" ||
    Array.isArray(skuPrefix) ||
    Object.entries(skuPrefix).some(([from, to]) => !from || typeof to !== "string" || !to)
  )
    throw new Error('import.json skuPrefix: expected { "<prefix>": "<new prefix>" }');

  // #61–#63 merge, categories, handles
  const photos = (values["photo-dir"] ?? cfg.photoDirs).map((dir) => ({
    dir,
    files: existsSync(abs(dir)) ? readdirSync(abs(dir)).sort() : [],
    found: existsSync(abs(dir)),
  }));
  const merged = mergeCatalogue({
    products: snapshot.products,
    research: JSON.parse(read(cfg.research)) as Research[],
    attributes: parseCsv(read(cfg.attributes)),
    brands: loadBrands(parseCsv(read(`${importDir}/brands.csv`))),
    categories,
    photos,
    overrides,
    attributeFixes,
    ownCopy,
    policy: {
      attributesNotFor: cfg.attributesNotFor ?? {},
      attributesByCategory: cfg.attributesByCategory ?? {},
      nameTypes: cfg.nameTypes ?? {},
      skuFallbackPrefix: cfg.skuFallbackPrefix,
      skuPrefix,
      excludeErpCategories: cfg.excludeErpCategories.map((c) => c.trim().toUpperCase()),
      metreName: new RegExp(cfg.metreNamePattern, "i"),
      ...(cfg.metreWholeAmount
        ? {
            metreWhole: {
              name: new RegExp(cfg.metreWholeAmount.namePattern, "i"),
              below: cfg.metreWholeAmount.below,
            },
          }
        : {}),
      codeTypo: cfg.codeTypoPattern ? new RegExp(cfg.codeTypoPattern) : null,
      publishRequiresPhoto: cfg.publishRequiresPhoto,
      copyApproved: cfg.copyApproved === true,
      ownCopy: cfg.ownCopy === true,
      blockedImageHosts: blockedHostsOf(
        existsSync(abs(`${importDir}/photo-sources.csv`))
          ? readSources(read(`${importDir}/photo-sources.csv`))
          : [],
        cfg.neverFetchHosts ?? [],
      ),
    },
  });
  const handles = new Set(merged.map((m) => m.handle));
  if (handles.size !== merged.length)
    throw new Error("Duplicate handles: this is a bug in assignHandles");
  // The SKU is the key of the stock count sheet and of the variant in the store.
  const skuCount = new Map<string, number>();
  for (const m of merged) skuCount.set(m.sku, (skuCount.get(m.sku) ?? 0) + 1);
  const duplicateSkus = [...skuCount].filter(([, n]) => n > 1).map(([sku]) => sku);
  if (duplicateSkus.length > 0)
    throw new Error(
      `Duplicate SKUs (fix the ERP code, or the import.json "skuPrefix" that made them): ${duplicateSkus.join(", ")}`,
    );

  write(
    `${cfg.outDir}/catalogue_merged.json`,
    JSON.stringify({ extractedAt: snapshot.extractedAt, products: merged }, null, 1) + "\n",
    dryRun,
  );
  // #66 spot check: re-read the cash price of a fixed sample of published products from the ERP.
  let spotCheck: SpotCheck | null = null;
  if (!values["from-snapshot"]) {
    const sample = spotCheckSample(
      merged.filter((m) => m.published),
      20,
    );
    // Compare what we import: the live ERP price rounded up to whole taka. Re-run at #67.
    const erp = await liveCashPrices(
      cfg.erpDatabase,
      sample.map((m) => m.erp_id),
    );
    spotCheck = {
      checked: sample.length,
      mismatches: sample.filter((m) => erp.get(m.erp_id) !== m.prices.cash).map((m) => m.erp_id),
    };
  }

  // Format with the repo's Prettier config so `pnpm format:check` passes on the committed report.
  const prettier = await import("prettier");
  // Folder names only (from the last `data/` segment), so the report is the same on every machine.
  const photoSummary = photos.map((p) => ({
    dir: p.dir.includes("data/") ? p.dir.slice(p.dir.lastIndexOf("data/")) : p.dir,
    found: p.found,
    files: p.files.length,
  }));
  const report = await prettier.format(
    renderReport(snapshot, merged, categories, photoSummary, spotCheck),
    {
      ...(await prettier.resolveConfig(abs(cfg.report))),
      filepath: abs(cfg.report),
    },
  );
  write(cfg.report, report, dryRun);

  const by = (s: string) => merged.filter((m) => m.status === s).length;
  console.log(
    `${merged.length} products: ${merged.filter((m) => m.published).length} published at launch; ` +
      `${by("published")} priced, ${by("call_for_price")} call for price, ${by("draft")} draft, ` +
      `${by("excluded")} excluded; ` +
      `${merged.filter((m) => m.metadata.manufacturer_discontinued).length} discontinued by the maker`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
