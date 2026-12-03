// Owner decision: Latin digits everywhere, /bn included. next-intl formats numbers and dates with
// the locale (Bangla digits on bn), so storefront code must use formatPrice / formatNumber /
// formatDate from @technova/ui, and messages must not let ICU format a number.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import bn from "../messages/bn.json" with { type: "json" };

const src = fileURLToPath(new URL("../src/", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}

function strings(tree: unknown, prefix = ""): [string, string][] {
  if (typeof tree === "string") return [[prefix, tree]];
  return Object.entries(tree as Record<string, unknown>).flatMap(([k, v]) =>
    strings(v, prefix ? `${prefix}.${k}` : k),
  );
}

describe("Latin digits (no locale number formatting)", () => {
  it("storefront code does not use next-intl's number/date formatter", () => {
    const offenders = files(src).filter((f) =>
      /\b(useFormatter|getFormatter)\b|\bformat\.(number|dateTime|relativeTime)\(/.test(
        readFileSync(f, "utf8"),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("Bangla messages do not format numbers via ICU (# or {n, number} without latn)", () => {
    for (const [key, msg] of strings(bn)) {
      // `#` inside plural prints the count in the locale's digits; use {count} instead.
      expect(msg, key).not.toMatch(/\{\s*\w+\s*,\s*(plural|selectordinal)[^]*#/);
      expect(msg, key).not.toMatch(/\{\s*\w+\s*,\s*(number|date|time)\s*\}/);
    }
  });
});
