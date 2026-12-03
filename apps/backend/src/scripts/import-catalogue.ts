import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { loadClient } from "../lib/client";
import {
  importCatalogue,
  reportCsv,
  type ImportCategory,
  type ImportProduct,
} from "../lib/import-catalogue";

const repoRoot = path.resolve(__dirname, "../../../..");

/**
 * `CLIENT=<id> pnpm --filter @technova/backend import:catalogue [dry-run] [file=<path>]`
 * (#64; `medusa exec` takes positional arguments only). Reads clients/<id>/import/categories.csv and the data engineer's catalogue_merged.json
 * (default: `<outDir>/catalogue_merged.json` from clients/<id>/import/import.json), loads them
 * into Medusa, and writes `<outDir>/import-report-<date>.csv` (git-ignored: it sits next to the
 * merged file, which holds prices and cost).
 */
export default async function importCatalogueScript({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const client = await loadClient();
  const dryRun = args.includes("dry-run");
  const fileArg = args.find((a) => a.startsWith("file="))?.slice("file=".length);

  const importDir = path.join(repoRoot, "clients", client.id, "import");
  const cfg = JSON.parse(readFileSync(path.join(importDir, "import.json"), "utf8")) as {
    outDir: string;
  };
  const outDir = path.resolve(repoRoot, cfg.outDir);
  const file = fileArg ? path.resolve(fileArg) : path.join(outDir, "catalogue_merged.json");

  // The data engineer's CSV parser (TypeScript ESM, loaded natively by Node 26).
  const csvModule: string = path.join(repoRoot, "packages/catalogue-import/src/csv.ts");
  const { parseCsv } = (await import(csvModule)) as {
    parseCsv(text: string): Record<string, string>[];
  };
  const categories: ImportCategory[] = parseCsv(
    readFileSync(path.join(importDir, "categories.csv"), "utf8"),
  ).map((r) => ({
    handle: r.handle!,
    parent: r.parent || null,
    name: r.name_en!,
    name_bn: r.name_bn?.trim() || undefined,
  }));
  const { products } = JSON.parse(readFileSync(file, "utf8")) as { products: ImportProduct[] };

  const started = Date.now();
  const result = await importCatalogue(container, { categories, products }, { dryRun });
  const { counts } = result;
  logger.info(
    `${dryRun ? "[dry run] " : ""}${products.length} products: ${counts.create} create, ` +
      `${counts.update} update, ${counts.unchanged} unchanged, ${counts.skip} skip; ` +
      `${counts.categories} new categories, ${counts.brands} new brands, ` +
      `${counts.shipping_profiles} given the default shipping profile ` +
      `(${Math.round((Date.now() - started) / 1000)} s)`,
  );

  mkdirSync(outDir, { recursive: true });
  const report = path.join(
    outDir,
    `import-report-${new Date().toISOString().slice(0, 10)}${dryRun ? "-dry-run" : ""}.csv`,
  );
  writeFileSync(report, reportCsv(result.rows));
  logger.info(`Report: ${path.relative(repoRoot, report)}`);
}
