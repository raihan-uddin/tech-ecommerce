// #1874: no product text promises fire doors, a safe exit, or says fail-safe / fail-secure.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadOwnCopy } from "../src/copy.ts";
import { draftRowProblems } from "../src/copy-drafts.ts";
import { parseCsv } from "../src/csv.ts";
import { researchProblems } from "../src/research.ts";
import { safetyWording } from "../src/safety-wording.ts";
import { research } from "./fixtures.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

describe("safetyWording", () => {
  it.each([
    "Behaviour: Fail-safe, releases when power is removed",
    "Electromagnetic lock (fail secure)",
    "A failsafe lock",
    "Door types: Wood, metal, fire-rated",
    "Door types: Wood, metal, fireproof",
    "Works with wood, metal, glass and fire doors",
    "Works with fire and metal doors",
    "Releases when power is cut for safe exits",
    "Operation for safe emergency exit",
    "Fast release in an emergency",
    "এটি ফেইল-সেফ, বিদ্যুৎ গেলে দরজা খুলে যায়।",
    "কাঠ, ধাতু ও ফায়ার ডোরে ব্যবহার করা যায়।",
    "জরুরি বহির্গমনের জন্য",
    "জরুরি অবস্থায় দরজা খুলে যায়।",
  ])("flags %s", (text) => {
    expect(safetyWording(text)).not.toBeNull();
    expect(safetyWording(text.normalize("NFD"))).not.toBeNull();
  });

  it.each([
    "The lock opens when the power is cut.",
    "Holds the door shut while powered",
    "বিদ্যুৎ গেলে লক খুলে যায়।",
    "Press the exit button to release the door",
    "Fire rating: CPR Eca",
    "LSZH jacket for buildings with fire-safety rules",
    "Flame-retardant ABS panel",
    "Hardware firewall with VPN",
    "Alarm input for a fire alarm panel",
    "Keeps the router on in power cuts and emergencies",
    "lock_fail_mode: fail_safe",
  ])("allows %s", (text) => {
    expect(safetyWording(text)).toBeNull();
  });
});

describe("text with a safety promise does not enter the repo", () => {
  const short_description = "A magnetic lock for fire doors.";

  it("in a shop's own copy", () => {
    const row = {
      erp_id: "7",
      name: "",
      short_description,
      key_specs: "",
      features: "",
      approved: "2026-12-13",
    };
    expect(() => loadOwnCopy([row], new Set([7]))).toThrow(/safety promise/);
  });

  it("in a draft", () => {
    expect(draftRowProblems({ short_description }, new Set([7])).join()).toContain(
      'short_description has a safety promise ("fire doors")',
    );
  });

  it("in a research batch", () => {
    const row = { ...research({ id: 7 }), key_specs: { Mode: "Fail-safe" } };
    expect(researchProblems(row, [])).toContain('text has a safety promise ("Fail-safe")');
  });
});

/** Every client's import folder, never named here (packages/clients no-client-names test). */
const importDirs = readdirSync(join(repoRoot, "clients"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => join(repoRoot, "clients", d.name, "import"))
  .filter((d) => existsSync(join(d, "import.json")));

it("finds the clients' product texts", () => {
  expect(importDirs.length).toBeGreaterThan(1);
});

describe.each(importDirs.map((d) => [d.slice(repoRoot.length), d]))("%s", (_label, dir) => {
  it("no sheet has a safety promise", () => {
    const bad = readdirSync(dir)
      .filter((f) => f.endsWith(".csv"))
      .flatMap((f) =>
        parseCsv(readFileSync(join(dir, f), "utf8")).flatMap((row) =>
          Object.entries(row)
            .filter(([, text]) => safetyWording(text))
            .map(([column, text]) => `${f} ERP ${row.erp_id} ${column}: ${text}`),
        ),
      );
    expect(bad).toEqual([]);
  });

  it("the researched catalogue has no safety promise", () => {
    const { research: file } = JSON.parse(readFileSync(join(dir, "import.json"), "utf8")) as {
      research?: string;
    };
    if (!file) return;
    const rows = JSON.parse(readFileSync(join(repoRoot, file), "utf8")) as Record<
      string,
      unknown
    >[];
    expect(rows.length).toBeGreaterThan(0);
    const bad = rows.flatMap((r) =>
      ["name", "short_description", "key_specs", "features"]
        .filter((k) => safetyWording(JSON.stringify(r[k] ?? "")))
        .map((k) => `#${r.id} ${k}: ${JSON.stringify(r[k])}`),
    );
    expect(bad).toEqual([]);
  });
});
