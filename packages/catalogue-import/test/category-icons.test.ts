// Guardrail (#775): every category icon in a client's import config is one the storefront can
// draw. An unknown name would silently fall back to the generic grid icon.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/csv.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
// The storefront's CategoryIcon reads "network-switch" as the icon set's "networkSwitch".
const norm = (name: string) => name.replace(/[-_\s]/g, "").toLowerCase();
const iconSet = new Set(
  Object.keys(
    (
      JSON.parse(readFileSync(join(repoRoot, "packages/ui/src/icons/icons.json"), "utf8")) as {
        icons: Record<string, unknown>;
      }
    ).icons,
  ).map(norm),
);
const files = readdirSync(join(repoRoot, "clients"))
  .map((id) => `clients/${id}/import/categories.csv`)
  .filter((f) => existsSync(join(repoRoot, f)));

describe("category icons exist in the icon set", () => {
  it("finds a categories file and the icon set", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(iconSet.has("camera")).toBe(true);
  });

  it.each(files)("%s", (file) => {
    const rows = parseCsv(readFileSync(join(repoRoot, file), "utf8"));
    const unknown = rows
      .filter((r) => r.icon?.trim() && !iconSet.has(norm(r.icon)))
      .map((r) => `${r.handle}: ${r.icon}`);
    expect(unknown).toEqual([]);
    // Top-level categories are the home tiles and the mobile menu: each needs its own icon.
    const top = rows.filter((r) => !r.parent?.trim()).map((r) => r.icon?.trim() ?? "");
    expect(top.filter((icon) => !icon)).toEqual([]);
    expect(new Set(top).size).toBe(top.length);
    // Categories under one parent can be home tiles together (issue 880): no repeated icon.
    const repeats = Object.entries(Object.groupBy(rows, (r) => r.parent?.trim() ?? ""))
      .filter(([parent]) => parent)
      .flatMap(([parent, kids]) => {
        const icons = (kids ?? []).map((r) => r.icon?.trim()).filter(Boolean);
        return icons.length === new Set(icons).size ? [] : [parent];
      });
    expect(repeats).toEqual([]);
  });
});
