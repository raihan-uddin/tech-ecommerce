import { categoryGaps } from "../promotion-categories";

const categories = [
  { id: "cam", name: "Cameras", parent_category_id: null },
  { id: "dome", name: "Dome", parent_category_id: "cam" },
  { id: "mini", name: "Mini dome", parent_category_id: "dome" },
  { id: "nvr", name: "NVR", parent_category_id: null },
];
const rule = (attribute: string, ...values: string[]) => ({
  id: "r1",
  attribute,
  operator: "in",
  values: values.map((value) => ({ value })),
});
const CATEGORY = "items.product.categories.id";

describe("categoryGaps", () => {
  it("names every subcategory at any depth, and gives the condition with them added", () => {
    const gaps = categoryGaps([rule(CATEGORY, "cam", "nvr")], categories);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.ruleId).toBe("r1");
    expect(gaps[0]!.missing.map((c) => c.name)).toEqual(["Dome", "Mini dome"]);
    expect(gaps[0]!.values).toEqual(["cam", "nvr", "dome", "mini"]);
  });

  it("says nothing when all are chosen, there are none, or the condition is about something else", () => {
    expect(categoryGaps([rule(CATEGORY, "cam", "dome", "mini")], categories)).toEqual([]);
    expect(categoryGaps([rule(CATEGORY, "nvr", "gone")], categories)).toEqual([]);
    expect(categoryGaps([rule("items.product.id", "cam")], categories)).toEqual([]);
    expect(categoryGaps([], categories)).toEqual([]);
  });

  it("leaves a 'Not In' condition alone: products of its subcategories do get the discount", () => {
    expect(categoryGaps([{ ...rule(CATEGORY, "cam"), operator: "ne" }], categories)).toEqual([]);
    expect(categoryGaps([{ ...rule(CATEGORY, "cam"), operator: "eq" }], categories)).toHaveLength(
      1,
    );
  });
});
