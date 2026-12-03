// Guardrail (#662): prices and costs live only in the git-ignored ERP extract and import output.
// Fails when any tracked data file has a price or cost key (JSON) or column (CSV/TSV).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const PRICE_KEY = /price|cost/i;

const tracked = execFileSync("git", ["ls-files", "--", "data", "clients"], {
  cwd: repoRoot,
  encoding: "utf8",
})
  .split("\n")
  .filter((f) => /\.(json|csv|tsv)$/.test(f));

function priceKeys(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => priceKeys(v, `${path}[${i}]`));
  if (value && typeof value === "object") {
    // A price is a number (or a numeric string); flags such as `quantityPrices: true` are config.
    const isAmount = (v: unknown) =>
      typeof v === "number" || (typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v));
    return Object.entries(value).flatMap(([k, v]) => [
      ...(PRICE_KEY.test(k) && isAmount(v) ? [`${path}.${k}`] : []),
      ...priceKeys(v, `${path}.${k}`),
    ]);
  }
  return [];
}

describe("tracked data has no prices or costs", () => {
  it("finds the tracked data files", () => {
    expect(tracked.some((f) => f.endsWith("/catalogue_researched.json"))).toBe(true);
  });

  it.each(tracked)("%s", (file) => {
    const text = readFileSync(join(repoRoot, file), "utf8");
    const found = file.endsWith(".json")
      ? priceKeys(JSON.parse(text))
      : (text.split(/\r?\n/)[0] ?? "")
          .split(file.endsWith(".tsv") ? "\t" : ",")
          .filter((h) => PRICE_KEY.test(h));
    expect(found.slice(0, 5)).toEqual([]);
  });
});
