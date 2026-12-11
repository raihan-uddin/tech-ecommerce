import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { CATALOGUE_ATTRIBUTES } from "../lib/catalogue-attributes";
import { parseCategoryFacets } from "../lib/category-facets";
import { loadClient, loadFilterPages } from "../lib/client";
import {
  importCatalogue,
  reportCsv,
  type ImportCategory,
  type ImportProduct,
} from "../lib/import-catalogue";

const repoRoot = path.resolve(__dirname, "../../../..");

/**
 * `CLIENT=<id> pnpm --filter @technova/backend import:catalogue [dry-run] [file=<path>]`
 * (#64; `medusa exec` takes positional arguments only). Reads clients/<id>/import/categories.csv,
 * the optional category-facets.csv (#759), the optional clients/<id>/filter-pages.json (the
 * starting filter landing pages, #859) and the data engineer's catalogue_merged.json
 * (default: `<outDir>/catalogue_merged.json` from clients/<id>/import/import.json), loads them
 * into Medusa, and writes `<outDir>/import-report-<date>.csv` (git-ignored: it sits next to the
 * merged file, which holds prices and cost). `copyApproved: true` in import.json (the owner
 * approved the researched copy) drops the `unchecked_copy` noindex reason, also on re-import.
 */
export default async function importCatalogueScript({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const client = await loadClient();
  const dryRun = args.includes("dry-run");
  const fileArg = args.find((a) => a.startsWith("file="))?.slice("file=".length);

  const importDir = path.join(repoRoot, "clients", client.id, "import");
  const cfg = JSON.parse(readFileSync(path.join(importDir, "import.json"), "utf8")) as {
    outDir: string;
    copyApproved?: boolean;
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
    icon: r.icon?.trim() || undefined,
  }));
  // Spec filters per category (#759); a client without the file gets brand filters only.
  const facetsFile = path.join(importDir, "category-facets.csv");
  const facets = existsSync(facetsFile)
    ? parseCategoryFacets(parseCsv(readFileSync(facetsFile, "utf8")), {
        categories: categories.map((c) => c.handle),
        attributes: CATALOGUE_ATTRIBUTES.map((a) => a.key),
      })
    : [];
  const { products } = JSON.parse(readFileSync(file, "utf8")) as { products: ImportProduct[] };

  const started = Date.now();
  const result = await importCatalogue(
    container,
    { categories, products, facets, filterPages: await loadFilterPages(client.id) },
    { dryRun, copyApproved: cfg.copyApproved === true },
  );
  const { counts } = result;
  logger.info(
    `${dryRun ? "[dry run] " : ""}${products.length} products: ${counts.create} create, ` +
      `${counts.update} update, ${counts.unchanged} unchanged, ${counts.skip} skip; ` +
      `${counts.categories} new categories, ${counts.categories_bn} category Bangla names, ` +
      `${counts.categories_icon} category icons, ${counts.brands} new brands, ` +
      `${counts.category_facets} new category facets, ${counts.filter_pages} new filter landing pages, ` +
      `${counts.attributes_bn} attribute Bangla labels, ` +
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
