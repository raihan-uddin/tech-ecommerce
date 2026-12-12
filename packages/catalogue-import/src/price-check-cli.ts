// Pre-launch price refresh check (#67), one command, read-only:
//   pnpm --filter @technova/catalogue-import run price-check --client <id>
// Compares every published product in the last import (<outDir>/catalogue_merged.json) with the
// live ERP cash price (rounded up as the import does). Run it BEFORE re-running the import: it
// shows what the refresh will change. Writes <outDir>/price-check-<date>.csv (git-ignored: it
// holds prices) and prints counts only.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveImport } from "@technova/clients/import-config";
import { liveErpPrices } from "./erp.ts";
import type { MergedProduct } from "./merge.ts";
import { priceChanges, summarise } from "./price-check.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));
const cell = (v: string | number | boolean | null) => {
  const s = v === null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function main() {
  const { values } = parseArgs({
    options: { client: { type: "string", default: process.env.CLIENT } },
  });
  if (!values.client) throw new Error("Pass --client <id>");
  const cfg = resolveImport(values.client).config as { erpDatabase: string; outDir: string };
  const { extractedAt, products } = JSON.parse(
    readFileSync(abs(`${cfg.outDir}/catalogue_merged.json`), "utf8"),
  ) as { extractedAt: string; products: MergedProduct[] };
  const published = products.filter((p) => p.published);
  const live = await liveErpPrices(
    cfg.erpDatabase,
    published.map((p) => p.erp_id),
  );
  const changes = priceChanges(products, live);
  const s = summarise(published.length, changes);

  const date = new Date().toISOString().slice(0, 10);
  const out = abs(`${cfg.outDir}/price-check-${date}.csv`);
  mkdirSync(abs(cfg.outDir), { recursive: true });
  const cols = [
    "erp_id",
    "sku",
    "name",
    "imported",
    "erp_now",
    "missing_in_erp",
    "inactive_in_erp",
  ] as const;
  writeFileSync(
    out,
    [cols.join(","), ...changes.map((c) => cols.map((k) => cell(c[k])).join(","))].join("\n") +
      "\n",
  );
  console.log(
    `Import of ${extractedAt.slice(0, 10)} vs ERP now: ${s.checked} published products checked, ` +
      `${s.changed} changed (${s.up} up, ${s.down} down, ${s.now_priced} newly priced, ` +
      `${s.now_unpriced} no longer priced, ${s.missing_in_erp} missing in the ERP, ${s.inactive_in_erp} inactive in the ERP).\n` +
      `Details: ${relative(repoRoot, out)}`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
