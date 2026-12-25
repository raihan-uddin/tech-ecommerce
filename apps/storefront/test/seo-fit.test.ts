import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { defaultClientsDir, listClients, loadClient } from "@technova/clients";
import { charCount } from "@technova/clients/content-rules";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };
import { monthYearLabel } from "../src/lib/catalog/price-list.ts";
import { excerpt, fitDescription, fitTitle } from "../src/lib/seo-fit.ts";

// Issue 1645: generated titles fit about 60 characters and descriptions about 160.
const shops = listClients().map((id) => loadClient(id).displayName);

/** The clients with an import file, and its rows: `handle,parent,name_en,name_bn`. */
const withCategories = listClients()
  .map((id) => ({ id, file: join(defaultClientsDir, id, "import/categories.csv") }))
  .filter(({ file }) => existsSync(file))
  .map(({ id, file }) => ({
    store: loadClient(id).displayName,
    rows: readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .slice(1)
      .map((row) => row.split(",")),
  }));

const tag = (texts: readonly [string, ...string[]], store: string) => {
  const { title } = fitTitle(texts, store);
  return typeof title === "string"
    ? `${title} | ${store}`
    : (title as { absolute: string }).absolute;
};
const product = (name: string) => [`${name} Price in Bangladesh`, `${name} Price`, name] as const;

describe.each(shops)("titles for %s", (store) => {
  it("leaves out the shop name, then the country, then the word Price", () => {
    expect(tag(product("Dahua X1"), store)).toBe(`Dahua X1 Price in Bangladesh | ${store}`);
    const n = (length: number) => "Dahua ".padEnd(length, "X");
    expect(tag(product(n(40)), store)).toBe(`${n(40)} Price in Bangladesh`);
    expect(tag(product(n(41)), store)).toBe(`${n(41)} Price`);
    expect(tag(product(n(54)), store)).toBe(`${n(54)} Price`);
    expect(tag(product(n(55)), store)).toBe(n(55));
  });

  it("never cuts a name, however long", () => {
    const name = "Hikvision DS-2CE18D0T-LFS ".repeat(4).trim();
    expect(tag(product(name), store)).toBe(name);
  });

  it("keeps a text staff wrote; only the added shop name goes", () => {
    const written = "Dahua IPC-HFW1239TL1 full-colour camera: price and stock"; // 56
    expect(tag([written], store)).toBe(written);
    const long = `${written}, with free delivery`;
    expect(tag([long], store)).toBe(long);
    expect(tag(["Short text"], store)).toBe(`Short text | ${store}`);
  });
});

it("at least one client has categories to check", () => {
  expect(withCategories.length).toBeGreaterThan(0);
});

describe.each(withCategories)("price lists of $store", ({ store, rows }) => {
  it("every category's price list, in the longest month, fits in both languages", () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const [locale, messages, column] of [
      ["en", en, 2],
      ["bn", bn, 3],
    ] as const) {
      const t = createTranslator({ locale, messages, namespace: "priceList" });
      const tCategory = createTranslator({ locale, messages, namespace: "category" });
      const month = monthYearLabel(new Date("2026-09-15T00:00:00Z"), locale);
      for (const row of rows) {
        const category = row[column]!;
        const title = tag(
          [t("title", { category, month }), t("titleShort", { category, month })],
          store,
        );
        expect(charCount(title), title).toBeLessThanOrEqual(60);
        expect(title).toContain(month);
        const count = tCategory("count", { count: 1000, n: "1,000" });
        const text = t("metaDescription", { category, month, store, count });
        expect(charCount(text), text).toBeLessThanOrEqual(160);
      }
    }
  });
});

describe("descriptions", () => {
  it("uses the first text that fits, else the shortest", () => {
    const long = "a".repeat(161);
    expect(fitDescription(["fits", "short"])).toBe("fits");
    expect(fitDescription([long, "short"])).toBe("short");
    expect(fitDescription([long])).toBe(long);
  });

  it("an excerpt ends at a whole word", () => {
    expect(excerpt("Both are  good.")).toBe("Both are good.");
    const words = "Dahua DH-IPC-HFW1239TL1-A-IL, ".repeat(10);
    const text = excerpt(words);
    expect(charCount(text)).toBeLessThanOrEqual(160);
    expect(text).toMatch(/(?:Dahua|DH-IPC-HFW1239TL1-A-IL)…$/);
    // A conjunct counts as one character, so Bangla gets the same room.
    expect(charCount(excerpt("ক্ষমতা ".repeat(100)))).toBeGreaterThan(150);
  });

  it("an excerpt cuts only a first word that is too long by itself", () => {
    expect(excerpt("x".repeat(200))).toBe(`${"x".repeat(159)}…`);
    expect(excerpt(`${"x".repeat(200)} and more`)).toBe(`${"x".repeat(159)}…`);
    expect(charCount(excerpt("ক্ষ".repeat(200)))).toBe(160);
  });
});
