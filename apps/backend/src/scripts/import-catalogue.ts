import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { CATALOGUE_ATTRIBUTES } from "../lib/catalogue-attributes";
import { parseCategoryFacets } from "../lib/category-facets";
import { loadClient, loadCsvParser, loadFilterPages, loadImportSource } from "../lib/client";
import {
  importCatalogue,
  reportCsv,
  type ImportCategory,
  type ImportProduct,
} from "../lib/import-catalogue";

/**
 * `CLIENT=<id> pnpm --filter @technova/backend import:catalogue [dry-run] [file=<path>]`
 * (#64; `medusa exec` takes positional arguments only). Reads categories.csv and the optional
 * category-facets.csv (#759) from the client's catalogue folder (clients/<id>/import/, or the
 * folder of the client named by `catalogueFrom` in its import.json), the client's own optional
 * clients/<id>/filter-pages.json (the starting filter landing pages, #859) and the data
 * engineer's catalogue_merged.json (default: `<outDir>/catalogue_merged.json`), loads them into
 * Medusa, and writes `import-report-<date>T<time>.csv` next to the merged file (git-ignored: both hold
 * prices and cost). On a server the merged file is copied in and passed as `file=<path>`
 * (docs/runbooks/catalogue-first-import.md). `copyApproved: true` in import.json (the owner
 * approved the researched copy) drops the `unchecked_copy` noindex reason, also on re-import.
 * `ownCopy: true` (a shop with its own approved text, clients/<id>/import/copy.csv): only that
 * text counts, and a published product without it stays noindex (`unapproved_copy`), as does
 * one whose staff-edited text is kept instead of the approved text. `force-copy` replaces staff
 * text with the file's (report note `copy replaced staff text`).
 */
export default async function importCatalogueScript({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const client = await loadClient();
  const dryRun = args.includes("dry-run");
  const forceCopy = args.includes("force-copy");
  const fileArg = args.find((a) => a.startsWith("file="))?.slice("file=".length);

  const { root: repoRoot, dir: importDir, config } = await loadImportSource(client.id);
  const cfg = config as { outDir: string; copyApproved?: boolean; ownCopy?: boolean };
  const file = fileArg
    ? path.resolve(fileArg)
    : path.resolve(repoRoot, cfg.outDir, "catalogue_merged.json");
  const outDir = path.dirname(file);

  const parseCsv = await loadCsvParser();
  const categories: ImportCategory[] = parseCsv(
    readFileSync(path.join(importDir, "categories.csv"), "utf8"),
  ).map((r) => ({
    handle: r.handle!,
    parent: r.parent || null,
    name: r.name_en!,
    name_bn: r.name_bn?.trim() || undefined,
    icon: r.icon?.trim() || undefined,
    google_product_category: r.google_product_category?.trim() || undefined,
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
    { dryRun, forceCopy, copyApproved: cfg.copyApproved === true, ownCopy: cfg.ownCopy === true },
  );
  const { counts } = result;
  logger.info(
    `${dryRun ? "[dry run] " : ""}${products.length} products: ${counts.create} create, ` +
      `${counts.update} update, ${counts.unchanged} unchanged, ${counts.skip} skip; ` +
      `${counts.categories} new categories, ${counts.categories_bn} category Bangla names, ` +
      `${counts.categories_icon} category icons, ${counts.brands} new brands, ` +
      `${counts.category_facets} new category facets, ${counts.filter_pages} new filter landing pages, ` +
      `${counts.attributes_bn} attribute Bangla labels, ` +
      `${counts.attribute_options} attribute options added, ` +
      `${counts.shipping_profiles} given the default shipping profile ` +
      `(${Math.round((Date.now() - started) / 1000)} s)`,
  );

  for (const line of result.attributeOptions)
    logger.info(`${dryRun ? "[dry run] would add options " : "added options "}${line}`);

  if (counts.attribute_values_refused)
    logger.warn(
      `${counts.attribute_values_refused} attribute values refused and left out: ` +
        `see "attribute refused" in the report`,
    );
  if (counts.attribute_values_changed)
    logger.warn(
      `${counts.attribute_values_changed} stored spec values ${dryRun ? "would be " : ""}replaced ` +
        `with the file's: see "spec changed" in the report for the old ones`,
    );

  mkdirSync(outDir, { recursive: true });
  const report = path.join(
    outDir,
    `import-report-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}${dryRun ? "-dry-run" : ""}.csv`,
  );
  writeFileSync(report, reportCsv(result.rows));
  logger.info(`Report: ${report}`);
}
