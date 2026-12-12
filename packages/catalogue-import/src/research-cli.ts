// Add research batches to the client's research file.
//   node packages/catalogue-import/src/research-cli.ts --client <id> <batch.json> [...] [--dry-run]
// Each batch is validated against RESEARCH_BRIEF.md (schema, categories, no price fields, never the
// client's own website). Rows replace same-id rows unless they would lower the confidence.
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveImport } from "@technova/clients/import-config";
import type { Research } from "./merge.ts";
import { addResearch, researchProblems } from "./research.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      client: { type: "string", default: process.env.CLIENT },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const client = values.client;
  if (!client) throw new Error("Pass --client <id>");
  if (!positionals.length) throw new Error("Pass one or more batch .json files");
  const cfg = resolveImport(client).config as { research: string };
  const domains = (
    JSON.parse(readFileSync(abs(`clients/${client}/client.json`), "utf8")) as { domains: string[] }
  ).domains;
  let rows = JSON.parse(readFileSync(abs(cfg.research), "utf8")) as Research[];
  let failed = false;
  for (const file of positionals) {
    const batch = JSON.parse(readFileSync(resolve(file), "utf8")) as Record<string, unknown>[];
    const bad = batch
      .map((r, i) => ({ i, id: r.id, problems: researchProblems(r, domains) }))
      .filter((b) => b.problems.length);
    if (bad.length) {
      failed = true;
      for (const b of bad)
        console.error(`${file} row ${b.i} (id ${String(b.id)}): ${b.problems.join("; ")}`);
      continue;
    }
    const result = addResearch(rows, batch as unknown as Research[]);
    rows = result.rows;
    console.log(
      `${file}: ${result.added} added, ${result.replaced} replaced, ${result.kept} kept (lower confidence)`,
    );
  }
  if (failed) throw new Error("Some batches were rejected; nothing written");
  if (values["dry-run"]) console.log(`[dry-run] would write ${cfg.research} (${rows.length} rows)`);
  else {
    writeFileSync(abs(cfg.research), JSON.stringify(rows, null, 1) + "\n");
    console.log(`wrote ${cfg.research} (${rows.length} rows)`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
