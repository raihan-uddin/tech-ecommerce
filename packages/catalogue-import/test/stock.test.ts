import { describe, expect, it } from "vitest";
import type { MergedProduct } from "../src/merge.ts";
import { bigDifferences, countSheetRows, SHEET_COLUMNS, validateCount } from "../src/stock.ts";

const p = (erp_id: number, over: Partial<MergedProduct> = {}): MergedProduct =>
  ({
    erp_id,
    sku: `SKU-${erp_id}`,
    name: `Product ${erp_id}`,
    model_number: `M${erp_id}`,
    brand: { name: "Brand", handle: "brand", source: "research" },
    published: true,
    category: { handle: "nvr", path: "recorder/nvr" },
    stock: { erp_raw: 10, erp_clamped: 10, trusted: false },
    prices: { cash: 98765, cash_erp: 98765, card: null, cost: 87654 },
    metadata: {},
    ...over,
  }) as MergedProduct;

describe("count sheet (#79)", () => {
  const products = [
    p(1, { category: { handle: "nvr", path: "recorder/nvr" } as MergedProduct["category"] }),
    p(2, {
      category: { handle: "ip-camera", path: "cctv-camera/ip-camera" } as MergedProduct["category"],
    }),
    p(3, { brand: null }),
    p(4, { published: false }),
  ];

  it("lists published products only, in category-tree order, unbranded last", () => {
    const rows = countSheetRows(products, ["ip-camera", "nvr"], "showroom");
    expect(rows.map((r) => r.sku)).toEqual(["SKU-2", "SKU-1", "SKU-3"]);
    expect(rows[0]).toMatchObject({
      location: "showroom",
      quantity: "",
      category: "cctv-camera/ip-camera",
    });
  });

  it("is a blind count with the upload columns first and no prices or stock", () => {
    expect(SHEET_COLUMNS.slice(0, 3)).toEqual(["sku", "location", "quantity"]);
    const text = JSON.stringify(countSheetRows(products, [], "showroom"));
    for (const secret of ["98765", "87654", "erp_raw", "erp_clamped"])
      expect(text).not.toContain(secret);
  });
});

describe("count import (#629)", () => {
  const products = [p(1), p(2), p(3), p(4, { published: false })];
  const row = (line: number, sku: string, quantity: string, location = "showroom") => ({
    line,
    sku,
    location,
    quantity,
  });

  it("rejects bad rows as problems (never a silent 0) and sets uncounted products to 0", () => {
    const r = validateCount(
      [
        row(2, "SKU-1", "5"),
        row(3, "SKU-2", "-1"),
        row(4, "SKU-1", "6"),
        row(5, "SKU-4", "2"),
        row(6, "NEW-THING", "3"),
        row(7, "SKU-3", "1.5"),
        row(8, "", "9"),
      ],
      [...products, p(5)],
      "showroom",
    );
    expect(r.issues.map((i) => [i.line, i.problem])).toEqual([
      [2, "duplicate_sku"],
      [3, "negative"],
      [4, "duplicate_sku"],
      [5, "not_published"],
      [6, "unknown_sku"],
      [7, "not_a_whole_number"],
    ]);
    expect(r.levels).toEqual([
      {
        sku: "SKU-1",
        erp_id: 1,
        location: "showroom",
        status: "problem",
        quantity: null,
        unpublish: false,
      },
      {
        sku: "SKU-2",
        erp_id: 2,
        location: "showroom",
        status: "problem",
        quantity: null,
        unpublish: false,
      },
      {
        sku: "SKU-3",
        erp_id: 3,
        location: "showroom",
        status: "problem",
        quantity: null,
        unpublish: false,
      },
      {
        sku: "SKU-5",
        erp_id: 5,
        location: "showroom",
        status: "not_counted",
        quantity: 0,
        unpublish: false,
      },
    ]);
    expect(r.recount).toEqual(["SKU-1", "SKU-2", "SKU-3"]);
    expect(r.notCounted).toEqual(["SKU-5"]);
  });

  it("ignores blank rows when detecting duplicates (blank then filled counts once)", () => {
    const r = validateCount([row(2, "SKU-1", ""), row(3, "SKU-1", "4")], products, "showroom");
    expect(r.issues).toEqual([]);
    expect(r.levels[0]).toMatchObject({ sku: "SKU-1", status: "counted", quantity: 4 });
  });

  it("accepts digits only", () => {
    const r = validateCount(
      [row(2, "SKU-1", "1e2"), row(3, "SKU-2", " 7 "), row(4, "SKU-3", "+3")],
      products,
      "showroom",
    );
    expect(r.levels.map((l) => l.status)).toEqual(["problem", "counted", "problem"]);
  });

  it("treats blanks as not counted, rejects another location, and is repeatable", () => {
    const rows = [row(2, "SKU-1", ""), row(3, "SKU-2", "4", "warehouse"), row(4, "SKU-3", "0")];
    const a = validateCount(rows, products, "Showroom");
    expect(a.issues).toEqual([
      { line: 3, sku: "SKU-2", problem: "wrong_location", value: "warehouse" },
    ]);
    expect(a.levels.map((l) => [l.sku, l.status, l.quantity])).toEqual([
      ["SKU-1", "not_counted", 0],
      ["SKU-2", "problem", null],
      ["SKU-3", "counted", 0],
    ]);
    expect(validateCount(rows, products, "Showroom")).toEqual(a);
  });

  it("unpublishes discontinued products at 0 stock, never in-stock or unknown ones (lead, 3 Dec)", () => {
    const disc = { metadata: { manufacturer_discontinued: true as const } };
    const list = [p(1, disc), p(2, disc), p(3, disc), p(4, disc), p(5)];
    const r = validateCount(
      [row(2, "SKU-1", "0"), row(3, "SKU-2", "3"), row(4, "SKU-4", "x"), row(5, "SKU-5", "0")],
      list,
      "showroom",
    );
    // 1 counted 0, 3 not counted (0): unpublish. 2 in stock, 4 a problem, 5 not discontinued: keep.
    expect(r.levels.map((l) => [l.sku, l.unpublish])).toEqual([
      ["SKU-1", true],
      ["SKU-2", false],
      ["SKU-3", true],
      ["SKU-4", false],
      ["SKU-5", false],
    ]);
    expect(r.unpublishDiscontinued).toEqual(["SKU-1", "SKU-3"]);
  });

  it("flags counts that differ from ERP stock by more than 20%", () => {
    const r = validateCount([row(2, "SKU-1", "12"), row(3, "SKU-2", "13")], products, "showroom");
    expect(bigDifferences(r, products)).toEqual([{ sku: "SKU-2", counted: 13, erp: 10 }]);
  });
});
