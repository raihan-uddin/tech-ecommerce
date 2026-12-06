import { describe, expect, it } from "vitest";
import {
  crossSellCategoryIds,
  pickCrossSell,
  type CrossSellCandidate,
} from "../src/lib/cross-sell.ts";

const item = (
  id: string,
  price: number | null,
  stock: CrossSellCandidate["stock"],
): CrossSellCandidate => ({ id, price, stock });

describe("crossSellCategoryIds", () => {
  it("uses each line's category and that category's parent", () => {
    expect(
      crossSellCategoryIds([
        { categories: [{ id: "ip", parentId: "cctv" }] },
        { categories: [{ id: "nvr", parentId: "recorder" }] },
      ]),
    ).toEqual(["ip", "cctv", "nvr", "recorder"]);
  });

  it("skips a missing parent and repeats a category once", () => {
    expect(
      crossSellCategoryIds([
        { categories: [{ id: "cable", parentId: null }] },
        { categories: [{ id: "cable", parentId: null }] },
      ]),
    ).toEqual(["cable"]);
  });

  it("is empty when the lines have no category", () => {
    expect(crossSellCategoryIds([{ categories: [] }])).toEqual([]);
  });
});

describe("pickCrossSell", () => {
  const list = [
    item("out", 100, "out_of_stock"),
    item("unknown", 100, null),
    item("ask", null, "in_stock"),
    item("in-cart", 100, "in_stock"),
    item("low", 80, "low_stock"),
    item("a", 90, "in_stock"),
    item("a", 90, "in_stock"),
    item("b", 70, "in_stock"),
    item("c", 60, "in_stock"),
  ];

  it("keeps three in-stock priced products that are not already in the cart", () => {
    expect(pickCrossSell(list, new Set(["in-cart"])).map((p) => p.id)).toEqual(["low", "a", "b"]);
  });

  it("returns nothing when every candidate is excluded", () => {
    expect(pickCrossSell([item("only", 10, "in_stock")], new Set(["only"]))).toEqual([]);
  });
});
