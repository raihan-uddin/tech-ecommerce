import { describe, expect, it } from "vitest";
import {
  COMPARE_MAX,
  compareRow,
  comparePath,
  mixesCategories,
  parseCompareIds,
  parseStoredCompare,
  specTable,
  toggleCompare,
  withoutUnknown,
} from "../src/lib/compare.ts";

describe("compare list (issue 193)", () => {
  it("?ids= keeps unique safe ids, at most 4, in order", () => {
    expect(parseCompareIds(undefined)).toEqual([]);
    expect(parseCompareIds("prod_1, prod_2,prod_1,,<x>")).toEqual(["prod_1", "prod_2"]);
    expect(parseCompareIds(["a,b", "c", "d", "e"])).toEqual(["a", "b", "c", "d"]);
  });

  it("the share link reproduces the list, and an empty list is the bare page", () => {
    const ids = ["prod_1", "prod_2", "prod_3"];
    const path = comparePath(ids);
    expect(path).toBe("/compare?ids=prod_1,prod_2,prod_3");
    expect(parseCompareIds(new URL(path, "https://x.test").searchParams.get("ids")!)).toEqual(ids);
    expect(comparePath([])).toBe("/compare");
  });

  it("storage holds a JSON array; anything else is empty", () => {
    expect(parseStoredCompare('["a","b"]')).toEqual(["a", "b"]);
    expect(parseStoredCompare("nope")).toEqual([]);
    expect(parseStoredCompare('{"a":1}')).toEqual([]);
  });

  it("a tap adds last or removes; a fifth is refused", () => {
    expect(toggleCompare(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleCompare(["a", "b"], "a")).toEqual(["b"]);
    const full = Array.from({ length: COMPARE_MAX }, (_, i) => `p${i}`);
    expect(toggleCompare(full, "new")).toBeNull();
    expect(toggleCompare(full, "p0")).toHaveLength(COMPARE_MAX - 1);
  });
});

describe("spec rows", () => {
  it("the union of labels in first-seen order, a gap where a product does not say", () => {
    const rows = specTable([
      [
        { label: "Resolution", value: "2MP" },
        { label: "Lens", value: "2.8 mm" },
      ],
      [
        { label: "resolution", value: "2mp" },
        { label: "Audio", value: "Built-in mic" },
      ],
    ]);
    expect(rows).toEqual([
      { label: "Resolution", values: ["2MP", "2mp"], differs: false },
      { label: "Lens", values: ["2.8 mm", null], differs: true },
      { label: "Audio", values: [null, "Built-in mic"], differs: true },
    ]);
  });

  it("one product: nothing differs", () => {
    expect(compareRow("Brand", ["Dahua"]).differs).toBe(false);
    expect(compareRow("Brand", ["Dahua", "Uniview"]).differs).toBe(true);
  });

  // Issue 193 (Figma check 16 Dec): a product's own "Brand" or "Model" spec duplicated the
  // table's rows; the labels the table already shows are left out, whatever their case.
  it("leaves out excluded labels in any case and keeps the rest in order", () => {
    const rows = specTable(
      [
        [
          { label: "Resolution", value: "2 MP" },
          { label: "Brand", value: "Dahua" },
          { label: "Model", value: "IPC2100" },
        ],
        [
          { label: "brand", value: "Uniview" },
          { label: "Lens", value: "2.8 mm" },
          { label: "Warranty", value: "1 year" },
        ],
      ],
      ["Brand", "Warranty", "model"],
    );
    expect(rows.map((r) => r.label)).toEqual(["Resolution", "Lens"]);
  });
});

describe("compare tray: mixed categories (issue 152)", () => {
  it("warns only when two or more products share no category", () => {
    expect(mixesCategories([])).toBe(false);
    expect(mixesCategories([["ip"]])).toBe(false);
    expect(
      mixesCategories([
        ["ip", "cctv"],
        ["cctv", "analog"],
      ]),
    ).toBe(false);
    expect(mixesCategories([["ip"], ["ip"], ["ip", "dome"]])).toBe(false);
    expect(mixesCategories([["ip"], ["router"]])).toBe(true);
    expect(mixesCategories([["ip"], ["ip"], ["hdd"]])).toBe(true);
  });

  it("ids the lookup did not find leave the list; others, and later adds, stay in order", () => {
    expect(withoutUnknown(["a", "gone", "b"], ["a", "gone", "b"], ["b", "a"])).toEqual(["a", "b"]);
    // "c" was added while "gone" was being looked up.
    expect(withoutUnknown(["a", "gone", "c"], ["gone"], [])).toEqual(["a", "c"]);
    expect(withoutUnknown(["a"], ["a"], ["a"])).toEqual(["a"]);
  });

  it("a product without a category is left out of the check", () => {
    expect(mixesCategories([["ip"], []])).toBe(false);
    expect(mixesCategories([[], ["ip"], ["router"]])).toBe(true);
  });
});
