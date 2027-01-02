import {
  importMoreText,
  importProblemText,
  importRefusalMessage,
  type ImportProblem,
  type UnknownId,
} from "../product-import-problems";

const website = { id: "sc_456", name: "Web" };
const bdt = { column: "Variant Price BDT", currency: "bdt", amount: 4500 };

const unknown = (what: UnknownId, id: string, canBeEmpty = true): ImportProblem => ({
  kind: "unknown",
  what,
  id,
  row: 3,
  product: "Dome",
  canBeEmpty,
});

const cases: [ImportProblem, string[]][] = [
  [{ kind: "mixed" }, ["Product Id"]],
  [{ kind: "rows", count: 1250 }, ["1,250", "1,000"]],
  [{ kind: "example", row: 2 }, ["2"]],
  [
    { kind: "variants", variants: [{ product: "HDMI / VGA cable", variant: "3 m" }], more: 5 },
    ['"HDMI / VGA cable" (3 m)', "5", "Variant Id"],
  ],
  [
    { kind: "price", row: 3, product: "Dome", sku: "CAM-1", prices: [bdt] },
    ["3", '"Dome" (SKU CAM-1)', "BDT 4500", '"Variant Price BDT"'],
  ],
  [
    {
      kind: "price_column",
      column: "Variant Price BDT",
      products: [{ product: "Dome", currency: "bdt", amount: 4500 }],
      count: 119,
    },
    ["119", '"Dome" (BDT 4500)', "118"],
  ],
  [{ kind: "channel", id: "sc_1", product: "Dome", website }, ["sc_1", "Dome", "sc_456", "Web"]],
  [{ kind: "channel", id: "sc_1", product: "Dome" }, ["sc_1", "Product Sales Channel 1"]],
  [{ kind: "website", product: "Dome", website }, ["Dome", "sc_456", "Web"]],
  [{ kind: "emptied", list: "images", product: "Dome" }, ["Dome", "Product Image 1"]],
  [
    {
      kind: "special_price",
      row: 3,
      product: "Dome",
      sku: "CAM-1",
      prices: [
        { currency: "bdt", amount: 4200 },
        { currency: "bdt", amount: 4000 },
      ],
    },
    ["3", '"Dome" (SKU CAM-1)', "BDT 4200, BDT 4000"],
  ],
  [{ kind: "margin", product: "Dome", sku: "CAM-1" }, ['"Dome" (SKU CAM-1)']],
  [{ kind: "margin", product: "Dome", variant: "Black" }, ['"Dome" (Black)']],
  [{ kind: "profile", product: "Dome", profile: "Heavy" }, ["Dome", "Heavy"]],
  [
    { kind: "open_orders", product: "Dome", sku: "CAM-1", orders: [1023, 1024], more: 3 },
    ['"Dome" (SKU CAM-1)', "#1023, #1024", "3", "Variant Manage Inventory"],
  ],
  [
    { kind: "used", column: "Variant Sku", value: "CAM-2", product: "Dome" },
    ["CAM-2", "Variant Sku", "Dome"],
  ],
  [
    { kind: "address", row: 3, value: "cart", product: "Dome", by: "page" },
    ["3", "cart", "Product Handle", "Dome"],
  ],
  [
    { kind: "address", value: "cameras", product: "Dome", by: "category" },
    ["cameras", "Product Handle", "Dome"],
  ],
  [{ kind: "twice", column: "Variant Barcode", value: "88" }, ["88", "Variant Barcode"]],
  [{ kind: "twice", column: "Product Handle", value: "dome" }, ["dome", "Product Handle"]],
  [
    { kind: "number", row: 3, product: "Dome", sku: "CAM-1", column: bdt.column, value: "5,000" },
    ["3", '"Dome" (SKU CAM-1)', "Variant Price BDT", "5,000"],
  ],
  [
    {
      kind: "damaged",
      row: 3,
      product: "Dome",
      variant: "3 m",
      column: "Variant Barcode",
      what: "number",
      value: "8.80E+12",
    },
    ["3", '"Dome" (3 m)', "Variant Barcode", "8.80E+12"],
  ],
  [
    {
      kind: "damaged",
      row: 3,
      product: "??? 1",
      column: "Product Title",
      what: "text",
      value: "??? 1",
    },
    ["3", "Product Title", '"??? 1"', "CSV UTF-8"],
  ],
  [
    {
      kind: "true_false",
      row: 3,
      product: "Dome",
      column: "Variant Manage Inventory",
      value: "yes",
    },
    ["3", "Dome", '"yes"', '"Variant Manage Inventory"', "TRUE", "FALSE"],
  ],
  [{ kind: "columns", columns: ["Variant Sku"] }, ['"Variant Sku"']],
  [
    {
      kind: "columns",
      columns: ["Variant Price BDT", "Variant Price Dhaka [BDT]", "Variant Price old BDT"],
      wrong: ["Variant Price old BDT"],
      currency: "bdt",
    },
    [
      '"Variant Price BDT", "Variant Price Dhaka [BDT]", "Variant Price old BDT"',
      "BDT",
      // Only this one is to go.
      '"Variant Price old BDT"',
    ],
  ],
  [
    {
      kind: "region_price",
      row: 3,
      product: "Dome",
      column: "Variant Price Dhaka [BDT]",
      currency: "bdt",
    },
    ["3", "Dome", '"Variant Price Dhaka [BDT]"', '"Variant Price BDT"'],
  ],
  [unknown("variant", "variant_1"), ["3", "Dome", "variant_1", "Variant Id"]],
  [
    { kind: "twice", column: "Variant Id", value: "variant_1", rows: [3, 7] },
    ["3, 7", "variant_1", "Variant Id"],
  ],
  [{ kind: "twice", column: "Variant Id", value: "variant_1" }, ["variant_1", "Variant Id"]],
  [{ kind: "tag", row: 3, product: "Dome", tag: "sun" }, ["3", "Dome", "sun"]],
  [
    { kind: "option", product: "Dome", option: "Colour", free: 2, columnsCanGo: true },
    ["Dome", "Colour", "Variant Option 2 Name", "Variant Option 2 Value"],
  ],
  [
    { kind: "value", product: "Dome", option: "Size", value: "C", known: ["A", "B"], more: 5 },
    ["Dome", "Size", '"C"', '"A", "B"', "5"],
  ],
  [unknown("category", "pcat_1"), ["3", "pcat_1", "Product Category 1"]],
  [unknown("collection", "pcol_1"), ["3", "pcol_1", "Product Collection Id"]],
  [unknown("type", "ptyp_1"), ["3", "ptyp_1", "Product Type Id"]],
  [unknown("product", "prod_1"), ["3", "prod_1", "Product Id"]],
];

describe("the texts of a refused product file (issue 1964)", () => {
  it.each(cases)("%j names everything in both languages", (problem, words) => {
    const { en, bn } = importProblemText(problem);
    for (const word of words) {
      expect(en).toContain(word);
      expect(bn).toContain(word);
    }
    expect(bn).toMatch(/[\u0980-\u09FF]/);
    expect(en).not.toMatch(/[\u0980-\u09FF]|undefined/);
    expect(bn).not.toContain("undefined");
  });

  it("says one and many right", () => {
    const usd = { column: "Variant Price USD", currency: "usd", amount: 40 };
    const two = importProblemText({ kind: "price", product: "Dome", prices: [bdt, usd] }).en;
    expect(two).toMatch(/^"Dome": .*BDT 4500, USD 40\. Type each price under its own column/);
    const one = importProblemText({
      kind: "price_column",
      column: "Variant Price BDT",
      products: [{ product: "Dome", currency: "bdt", amount: 4500 }],
      count: 1,
    }).en;
    expect(one).toContain("the price of 1 product:");
    expect(one).not.toContain("more");
    const order = importProblemText({
      kind: "open_orders",
      product: "Dome",
      orders: [1023],
      more: 0,
    }).en;
    expect(order).toContain("order #1023 was placed while it was off and holds no stock");
    expect(importMoreText(1).en).toContain("1 more problem.");
    expect(importMoreText(5).en).toContain("5 more problems.");
  });

  it("only offers a way that works for this product", () => {
    const option = { kind: "option", product: "Dome", option: "Colour", free: 2 } as const;
    const easy = "delete all columns that start with";
    expect(importProblemText({ ...option, columnsCanGo: true }).en).toContain(easy);
    const other = importProblemText({ ...option, columnsCanGo: false }).en;
    expect(other).not.toContain(easy);
    expect(other).toContain("from this product. Add the option in every row");
    const empty = "Or leave the cell empty.";
    expect(importProblemText(unknown("category", "pcat_1")).en).toContain(empty);
    expect(importProblemText(unknown("category", "pcat_1", false)).en).not.toContain(empty);
  });

  it("the server's own message counts all problems and names the first", () => {
    const problems: ImportProblem[] = [{ kind: "example", row: 2 }];
    expect(importRefusalMessage({ problems, more: 0 })).toBe(
      "Nothing was imported. The file has a problem: Row 2 is still the example row of the template. Delete the whole row.",
    );
    expect(importRefusalMessage({ problems, more: 4 })).toMatch(
      /^Nothing was imported\. The file has 5 problems\. The first one: Row 2 /,
    );
  });
});
