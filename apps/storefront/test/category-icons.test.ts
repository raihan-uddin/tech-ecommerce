import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hasCategoryIcon } from "../src/components/CategoryIcon.tsx";

// The category strip shows each category's admin icon. Every icon a client's category import
// names must exist in the icon set, or its tile silently falls back to the generic grid.
const clients = join(new URL("../../../", import.meta.url).pathname, "clients");

/** Minimal CSV: commas inside "double quotes" stay in the field; "" is a quote. */
function parseCsv(text: string): string[][] {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const out: string[] = [];
      let cur = "";
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i]!;
        if (quoted) {
          if (c === '"' && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else if (c === '"') quoted = false;
          else cur += c;
        } else if (c === '"') quoted = true;
        else if (c === ",") {
          out.push(cur);
          cur = "";
        } else cur += c;
      }
      out.push(cur);
      return out;
    });
}

describe("category icons in the client imports", () => {
  for (const id of readdirSync(clients)) {
    let csv: string;
    try {
      csv = readFileSync(join(clients, id, "import/categories.csv"), "utf8");
    } catch {
      continue;
    }
    it(`${id}: every named icon exists`, () => {
      const [header, ...rows] = parseCsv(csv);
      const col = header!.indexOf("icon");
      expect(col).toBeGreaterThan(-1);
      const named = rows.map((r) => (r[col] ?? "").trim()).filter(Boolean);
      expect(named.length).toBeGreaterThan(0);
      expect(named.filter((n) => !hasCategoryIcon(n))).toEqual([]);
    });
  }
});
