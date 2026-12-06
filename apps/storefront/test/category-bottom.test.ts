import { describe, expect, it } from "vitest";
import {
  CATEGORY_FAQ_CAP,
  CATEGORY_PRICE_ROWS,
  categoryBottom,
  categoryFaqs,
  categoryPriceRows,
  localeText,
} from "../src/lib/catalog/category-bottom.ts";

describe("localeText", () => {
  it("reads only the asked language", () => {
    const value = { en: " English ", bn: "বাংলা" };
    expect(localeText(value, "en")).toBe("English");
    expect(localeText(value, "bn")).toBe("বাংলা");
    expect(localeText({ en: "English" }, "bn")).toBe("");
    expect(localeText("English", "en")).toBe("");
    expect(localeText(null, "en")).toBe("");
  });
});

describe("categoryBottom", () => {
  const metadata = {
    bottom_heading: { en: "About", bn: "" },
    bottom_text: { en: "Body", bn: "বাংলা লেখা" },
  };

  it("needs both a heading and a body in that language", () => {
    expect(categoryBottom(metadata, "en")).toEqual({ heading: "About", body: "Body" });
    expect(categoryBottom(metadata, "bn")).toBeNull();
    expect(categoryBottom({}, "en")).toBeNull();
    expect(categoryBottom(null, "en")).toBeNull();
  });
});

describe("categoryFaqs", () => {
  it("skips a row that is missing a question or an answer, and caps the list", () => {
    const complete = (n: number) => ({
      q: { en: `Q${n}`, bn: n === 1 ? "" : `প্রশ্ন ${n}` },
      a: { en: `A${n}`, bn: `উত্তর ${n}` },
    });
    const faqs = [
      { q: { en: "Only English" }, a: { en: "Answer" } },
      { q: { en: "" }, a: { en: "No question" } },
      null,
      "nope",
      ...Array.from({ length: CATEGORY_FAQ_CAP + 1 }, (_, i) => complete(i + 1)),
    ];
    expect(categoryFaqs({ faqs }, "en").map((row) => row.question)).toEqual([
      "Only English",
      ...Array.from({ length: CATEGORY_FAQ_CAP - 1 }, (_, i) => `Q${i + 1}`),
    ]);
    expect(categoryFaqs({ faqs }, "bn")).toHaveLength(CATEGORY_FAQ_CAP);
    expect(categoryFaqs({ faqs }, "bn")[0]).toEqual({ question: "প্রশ্ন 2", answer: "উত্তর 2" });
    expect(categoryFaqs({}, "en")).toEqual([]);
    expect(categoryFaqs({ faqs: { q: { en: "Q" } } }, "en")).toEqual([]);
  });
});

describe("categoryPriceRows", () => {
  it("keeps a priced same-origin product, and drops another host's path and a call-for-price row", () => {
    const rows = categoryPriceRows([
      { title: "Relative", path: "camera", price: 100 },
      { title: "Protocol relative", path: "//cdn.example/a", price: 50 },
      { title: "Call for price", path: "/call", price: null },
      { title: "Negative", path: "/neg", price: -1 },
      { title: "  ", path: "/blank", price: 10 },
      { title: "Allowed", path: "/allowed", price: 1500 },
      { title: "Zero", path: "/zero", price: 0 },
    ]);
    expect(rows).toEqual([
      { title: "Zero", path: "/zero", price: 0, perMetre: false },
      { title: "Allowed", path: "/allowed", price: 1500, perMetre: false },
    ]);
  });

  it("sorts cheapest first, keeps the lower price when the path repeats, and stops at 10", () => {
    const products = [
      { title: "B", path: "/b", price: 20 },
      { title: "A dear", path: "/a", price: 30 },
      { title: "A", path: "/a", price: 10 },
      { title: "C", path: "/c", price: 10 },
      ...Array.from({ length: 12 }, (_, i) => ({
        title: `P${i}`,
        path: `/p${i}`,
        price: 100 + i,
      })),
    ];
    const rows = categoryPriceRows(products);
    expect(rows).toHaveLength(CATEGORY_PRICE_ROWS);
    expect(rows.slice(0, 3)).toEqual([
      { title: "A", path: "/a", price: 10, perMetre: false },
      { title: "C", path: "/c", price: 10, perMetre: false },
      { title: "B", path: "/b", price: 20, perMetre: false },
    ]);
  });

  it("keeps the per-metre flag, so the row can show the unit (a per-metre price is not a piece price)", () => {
    const rows = categoryPriceRows([
      { title: "Cable", path: "/cable", price: 45, perMetre: true },
      { title: "Box", path: "/box", price: 900 },
    ]);
    expect(rows).toEqual([
      { title: "Cable", path: "/cable", price: 45, perMetre: true },
      { title: "Box", path: "/box", price: 900, perMetre: false },
    ]);
  });
});
