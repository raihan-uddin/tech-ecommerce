import { descendantCategoryIds, maxPriceUpdatedAt } from "../category-prices-updated";

describe("descendantCategoryIds", () => {
  const tree = [
    { id: "cat_root", parent_category_id: null },
    { id: "cat_child", parent_category_id: "cat_root" },
    { id: "cat_grand", parent_category_id: "cat_child" },
    { id: "cat_other", parent_category_id: null },
  ];

  it("collects the category and all nested descendants", () => {
    expect(descendantCategoryIds(tree, "cat_root")).toEqual(["cat_root", "cat_child", "cat_grand"]);
    expect(descendantCategoryIds(tree, "cat_child")).toEqual(["cat_child", "cat_grand"]);
    expect(descendantCategoryIds(tree, "cat_other")).toEqual(["cat_other"]);
  });
});

describe("maxPriceUpdatedAt", () => {
  it("returns the latest valid timestamp across strings and Dates", () => {
    const iso = maxPriceUpdatedAt([
      "2026-12-01T10:00:00.000Z",
      new Date("2026-12-05T08:30:00.000Z"),
      "2026-12-03T12:00:00.000Z",
      null,
      undefined,
    ]);
    expect(iso).toBe("2026-12-05T08:30:00.000Z");
  });

  it("returns null when no valid timestamps exist", () => {
    expect(maxPriceUpdatedAt([])).toBeNull();
    expect(maxPriceUpdatedAt([null, undefined, "not-a-date"])).toBeNull();
  });
});
