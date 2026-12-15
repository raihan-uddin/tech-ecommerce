// #112: text a shopper reads must not carry our working notes ("per ERP name", "not stated").
import { existsSync, readdirSync, readFileSync } from "node:fs";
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
/**
 * Every client's research file, as its clients/<id>/import/import.json names it (`research`), so
 * shared code never names a client (packages/clients no-client-names test).
 */
const researchFiles = readdirSync(join(repoRoot, "clients"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => join(repoRoot, "clients", d.name, "import", "import.json"))
  .filter((f) => existsSync(f))
  .map((f) => (JSON.parse(readFileSync(f, "utf8")) as { research?: string }).research)
  .filter((r): r is string => typeof r === "string" && existsSync(join(repoRoot, r)));
const rows = [...new Set(researchFiles)].flatMap(
  (r) => JSON.parse(readFileSync(join(repoRoot, r), "utf8")) as Row[],
);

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
    "PoE ports: 24 (per model name)",
    "Length: 5 m (per listing)",
    "An 8-port switch, per the shop listing.",
    "Modes: VLAN (S1500-P series feature)",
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

describe("values that were guesses are not stated (#112 review)", () => {
  const by = new Map(rows.map((r) => [r.id, r]));
  const text = (id: number) => JSON.stringify(shown(by.get(id)!));

  it("Seagate drive: the ERP says 16GB, so no capacity is stated", () => {
    expect(by.get(1551)!.key_specs).not.toHaveProperty("Capacity");
    expect(text(1551)).not.toMatch(/16\s?TB|capacity/i);
  });

  it.each([869, 977])("memory card %i: microSD was assumed, the ERP says memory card", (id) => {
    expect(by.get(id)!.key_specs).not.toHaveProperty("Format");
    expect(text(id)).not.toMatch(/micro\s?SD/i);
  });

  it("Hero A1: no brand or series claim beyond the name", () => {
    expect(text(1157)).not.toMatch(/dahua|series/i);
  });

  it.each([863, 864, 1274, 1331])(
    "camera %i: no lens or resolution read off the model code",
    (id) => {
      const specs = by.get(id)!.key_specs ?? {};
      expect(specs).not.toHaveProperty("Lens");
      if (id !== 1331) expect(specs).not.toHaveProperty("Resolution");
      if (id === 863) expect(text(id)).not.toMatch(/4\s?MP|4(\.0)? ?mm|bullet/i);
      if (id === 1331) expect(text(id)).not.toMatch(/2\.8\s?mm/);
    },
  );

  it.each([686, 427, 428])("camera %i: known only by its code, nothing more is claimed", (id) => {
    expect(Object.keys(by.get(id)!.key_specs ?? {})).toEqual([]);
    expect(text(id)).not.toMatch(/dahua|hdcvi|family|full-colou?r|5MP|microphone/i);
  });
});

describe("series and listing hedges in specs and features (#112 review)", () => {
  it("has no value ending in a '(... series)' note", () => {
    const bad = rows.flatMap((r) =>
      shown(r)
        .filter(
          ([where, text]) =>
            /^(spec|feature)/.test(where as string) && /series\)\s*$/i.test(text as string),
        )
        .map(([where, text]) => `#${r.id} ${where}: ${text}`),
    );
    expect(bad).toEqual([]);
  });

  it("BDCOM S1500-24P2G2S states only what its model code says", () => {
    const r = rows.find((x) => x.id === 1385)!;
    expect(r.key_specs).toEqual({
      "PoE ports": "24 × Gigabit PoE",
      Uplinks: "2 × Gigabit RJ45 + 2 × Gigabit SFP",
    });
  });
});
