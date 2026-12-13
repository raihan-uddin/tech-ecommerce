import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hasCategoryIcon } from "../src/components/CategoryIcon.tsx";

// The category strip shows each category's admin icon. Every icon a client's category import
// names must exist in the icon set, or its tile silently falls back to the generic grid.
const clients = join(new URL("../../../", import.meta.url).pathname, "clients");

describe("category icons in the client imports", () => {
  for (const id of readdirSync(clients)) {
    let csv: string;
    try {
      csv = readFileSync(join(clients, id, "import/categories.csv"), "utf8");
    } catch {
      continue;
    }
    it(`${id}: every named icon exists`, () => {
      // handle,parent,name_en,name_bn,menu_group,icon,rank
      const rows = csv
        .trim()
        .split("\n")
        .slice(1)
        .map((l) => l.split(","));
      const named = rows.map((f) => f.at(-2)!.trim()).filter(Boolean);
      expect(named.length).toBeGreaterThan(0);
      expect(named.filter((n) => !hasCategoryIcon(n))).toEqual([]);
    });
  }
});
