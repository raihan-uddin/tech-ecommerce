// Dry-run report of product names (issue 765), read-only, no database or ERP access:
//   pnpm --filter @technova/catalogue-import run names-report --client <id> [--snapshot <file>] [--out <file>]
// Joins the live store snapshot (<outDir>/snapshot.json: handle, title, external_id) with the last
// merged catalogue (<outDir>/catalogue_merged.json) and writes handle, current name, proposed
// name, changed?. Nothing is applied; the CSV belongs in a scratch folder, not in git.
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveImport } from "@technova/clients/import-config";
import { loadBrands } from "./brand.ts";
import { parseCsv } from "./csv.ts";
import type { MergedProduct } from "./merge.ts";
import { nameReport, nameReportCsv, type NameInput } from "./names-report.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));

const { values } = parseArgs({
  options: {
    client: { type: "string", default: process.env.CLIENT },
    snapshot: { type: "string" },
    out: { type: "string" },
  },
});
if (!values.client) throw new Error("Pass --client <id>");
const source = resolveImport(values.client);
const cfg = source.config as {
  outDir: string;
};
const snapshot = JSON.parse(
  readFileSync(abs(values.snapshot ?? `${cfg.outDir}/snapshot.json`), "utf8"),
) as { external_id: string; handle: string; title: string }[];
const { products } = JSON.parse(
  readFileSync(abs(`${cfg.outDir}/catalogue_merged.json`), "utf8"),
) as { products: MergedProduct[] };
const brands = loadBrands(parseCsv(readFileSync(abs(`${source.dir}/brands.csv`), "utf8")));
const merged = new Map(products.map((p) => [p.external_id, p]));

const inputs: NameInput[] = snapshot.flatMap((s) => {
  const m = merged.get(s.external_id);
  if (!m) return [];
  return [
    {
      handle: s.handle,
      current: s.title,
      brand: m.brand
        ? {
            name: m.brand.name,
            aliases: brands.find((b) => b.name === m.brand!.name)?.aliases ?? [],
          }
        : null,
      loaderName: m.name,
    },
  ];
});
const rows = nameReport(inputs);
if (values.out) writeFileSync(abs(values.out), nameReportCsv(rows));
const changed = rows.filter((r) => r.changed).length;
const flagged = rows.filter((r) => r.unresolved).length;
console.log(
  `${rows.length} products, ${changed} would change, ${flagged} need the owner` +
    `, ${snapshot.length - inputs.length} not in the merged catalogue`,
);
