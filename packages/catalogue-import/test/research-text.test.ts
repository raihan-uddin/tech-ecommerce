// #112: text a shopper reads must not carry our working notes ("per ERP name", "not stated").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HEDGED_GUESS, INTERNAL_WORDING, internalWording } from "../src/internal-wording.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

type Row = {
  id: number;
  name: string;
  short_description: string | null;
  key_specs: Record<string, unknown> | null;
  features: string[] | null;
};
const rows = JSON.parse(
  readFileSync(join(repoRoot, "data/tmebd/catalogue_researched.json"), "utf8"),
) as Row[];

/** Every shopper-facing string of a row, labelled. */
const shown = (r: Row) => [
  ["name", r.name],
  ["short_description", r.short_description ?? ""],
  ...Object.entries(r.key_specs ?? {}).map(([k, v]) => [`spec ${k}`, `${k}: ${String(v)}`]),
  ...(r.features ?? []).map((f, i) => [`feature ${i}`, f]),
];

describe("internalWording", () => {
  it.each([
    "Length: 305 m box (per ERP name)",
    "Exact line is not stated in the ERP record.",
    "Resolution: 4MP (inferred from the model code)",
    "Details not confirmed",
    "Specs could not be verified",
  ])("flags %s", (text) => {
    expect(internalWording(text)).not.toBeNull();
  });

  it.each([
    "Ask our team to confirm the lens option before you order.",
    "A source device such as a DVR or NVR.",
  ])("allows %s", (text) => {
    expect(internalWording(text)).toBeNull();
  });
});

describe("catalogue_researched.json shopper text", () => {
  it("has the products", () => {
    expect(rows.length).toBeGreaterThan(1000);
  });

  it("has no internal wording", () => {
    const bad = rows.flatMap((r) =>
      shown(r)
        .filter(([, text]) => INTERNAL_WORDING.test(text as string))
        .map(([where, text]) => `#${r.id} ${where}: ${text}`),
    );
    expect(bad).toEqual([]);
  });

  it("has no guesses written as facts", () => {
    const bad = rows.flatMap((r) =>
      shown(r)
        .filter(([, text]) => HEDGED_GUESS.test(text as string))
        .map(([where, text]) => `#${r.id} ${where}: ${text}`),
    );
    expect(bad).toEqual([]);
  });
});
