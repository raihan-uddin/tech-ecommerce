// Add the owner's approved descriptions to the client's own copy.csv (owner, 12 Dec 2026).
//   pnpm --filter @technova/catalogue-import run copy --client <id> <review.csv> [...] [--dry-run]
// Takes the review rows marked "yes"; lists "fix" rows (write the corrections in first, then mark
// them "yes") and SKUs not in the client's merged catalogue. Needs the client's own import
// (catalogue_merged.json) for the SKU → ERP id lookup. The written file is checked by the import
// exactly as any other copy.csv (copy.ts loadOwnCopy).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveImport } from "@technova/clients/import-config";
import { copyFromReview, layerCopyRows, toCopyCsv, type CopyRow } from "./copy.ts";
import { parseCsv } from "./csv.ts";
import { mapSkuPrefix } from "./merge.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      client: { type: "string", default: process.env.CLIENT },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const client = values.client;
  if (!client) throw new Error("Pass --client <id>");
  if (!positionals.length) throw new Error("Pass one or more review .csv files");
  const source = resolveImport(client);
  const cfg = source.config as {
    outDir: string;
    ownCopy?: boolean;
    skuPrefix?: Record<string, string>;
  };
  if (cfg.ownCopy !== true) throw new Error(`${client}: import.json has no "ownCopy": true`);
  const mergedPath = abs(`${cfg.outDir}/catalogue_merged.json`);
  if (!existsSync(mergedPath))
    throw new Error(`Run the import for ${client} first (${relative(repoRoot, mergedPath)})`);
  const { products } = JSON.parse(readFileSync(mergedPath, "utf8")) as {
    products: { erp_id: number; sku: string }[];
  };
  const erpIdBySku = new Map(products.map((p) => [p.sku, p.erp_id]));
  const today = new Date().toISOString().slice(0, 10);

  const added: CopyRow[] = [];
  for (const file of positionals) {
    const { rows, fix, unknown } = copyFromReview(
      parseCsv(readFileSync(resolve(file), "utf8")),
      erpIdBySku,
      (sku) => mapSkuPrefix(sku, cfg.skuPrefix),
      today,
    );
    console.log(`${file}: ${rows.length} approved`);
    if (fix.length) console.log(`  to fix first (${fix.length}): ${fix.join(", ")}`);
    if (unknown.length)
      console.log(`  not in the catalogue (${unknown.length}): ${unknown.join(", ")}`);
    added.push(...rows);
  }

  const copyPath = `${source.ownDir}/copy.csv`;
  const existing = existsSync(copyPath)
    ? (parseCsv(readFileSync(copyPath, "utf8")) as CopyRow[])
    : [];
  const all = layerCopyRows(existing, added);
  const rel = relative(repoRoot, copyPath);
  if (values["dry-run"]) console.log(`[dry-run] would write ${rel} (${all.length} products)`);
  else {
    writeFileSync(copyPath, toCopyCsv(all));
    console.log(`wrote ${rel} (${all.length} products). Next: run the import, then the loader.`);
  }
}

try {
  main();
} catch (err: unknown) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
