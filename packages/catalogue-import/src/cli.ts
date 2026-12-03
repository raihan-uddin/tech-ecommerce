// One-time catalogue import, steps #60–#63: ERP extract → category map → research merge → handles → report.
// Usage: pnpm --filter @technova/catalogue-import run import --client <id> [--dry-run] [--from-snapshot]
//        [--photo-dir <dir> …]
// Reads MySQL with SELECT only, inside a READ ONLY transaction. Writes JSON to the client's outDir
// (git-ignored: it holds prices and cost) and the counts-only report into clients/<id>/import/.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadBrands } from "./brand.ts";
import { loadCategoryConfig, unmappedErpCategories } from "./category.ts";
import { parseCsv, parseTsv } from "./csv.ts";
import { buildSnapshot, ERP_QUERY, excludeParam, type ErpRow, type Snapshot } from "./extract.ts";
import { mergeCatalogue, type Research } from "./merge.ts";
import { loadOverrides } from "./overrides.ts";
import { renderReport, spotCheckSample, type SpotCheck } from "./report.ts";

type ImportConfig = {
  erpDatabase: string;
  excludeItemIds: number[];
  placeholderCodePattern: string;
  excludeErpCategories: string[];
  metreNamePattern: string;
  codeTypoPattern: string | null;
  skuFallbackPrefix: string;
  publishRequiresPhoto: boolean;
  rawExport: string;
  research: string;
  attributes: string;
  photoDirs: string[];
  outDir: string;
  report: string;
};

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));
const read = (p: string) => readFileSync(abs(p), "utf8");

/** One SELECT inside a READ ONLY transaction. */
async function readErp<T>(cfg: ImportConfig, sql: string, params: unknown[]): Promise<T[]> {
  const mysql = await import("mysql2/promise");
  const db = await mysql.createConnection({
    host: process.env.ERP_DB_HOST ?? "127.0.0.1",
    port: Number(process.env.ERP_DB_PORT ?? 3306),
    user: process.env.ERP_DB_USER ?? "root",
    password: process.env.ERP_DB_PASSWORD ?? "",
    database: process.env.ERP_DB_NAME ?? cfg.erpDatabase,
  });
  try {
    await db.query("START TRANSACTION READ ONLY");
    const [rows] = await db.query(sql, params);
    await db.query("ROLLBACK");
    return rows as T[];
  } finally {
    await db.end();
  }
}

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
  const importDir = `clients/${client}/import`;
  const cfg = JSON.parse(read(`${importDir}/import.json`)) as ImportConfig;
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
    const rows = await readErp<ErpRow>(cfg, ERP_QUERY, [excludeParam(cfg.excludeItemIds ?? [])]);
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
      `Unmapped ERP categories (add them to ${importDir}/category-map.csv):\n  ${unmapped.join("\n  ")}`,
    );
  }
  if (!values["from-snapshot"])
    write(snapshotPath, JSON.stringify(snapshot, null, 1) + "\n", dryRun);

  // Product-owner overrides (optional file): fail on any row that cannot be applied exactly.
  const overridesPath = `${importDir}/overrides.csv`;
  const overrides = existsSync(abs(overridesPath))
    ? loadOverrides(
        parseCsv(read(overridesPath)),
        categories,
        new Set(snapshot.products.map((p) => p.erp_id)),
      )
    : new Map();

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
    policy: {
      skuFallbackPrefix: cfg.skuFallbackPrefix,
      excludeErpCategories: cfg.excludeErpCategories.map((c) => c.trim().toUpperCase()),
      metreName: new RegExp(cfg.metreNamePattern, "i"),
      codeTypo: cfg.codeTypoPattern ? new RegExp(cfg.codeTypoPattern) : null,
      publishRequiresPhoto: cfg.publishRequiresPhoto,
    },
  });
  const handles = new Set(merged.map((m) => m.handle));
  if (handles.size !== merged.length)
    throw new Error("Duplicate handles: this is a bug in assignHandles");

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
    const live = await readErp<{ id: number; sell_price: string | null }>(
      cfg,
      "SELECT id, sell_price FROM prod_models WHERE id IN (?)",
      [sample.length ? sample.map((m) => m.erp_id) : [-1]],
    );
    // Compare what we import: the live ERP price rounded up to whole taka. Re-run at #67.
    const erp = new Map(
      live.map((r) => [
        r.id,
        Number(r.sell_price ?? 0) > 0 ? Math.ceil(Number(r.sell_price)) : null,
      ]),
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
