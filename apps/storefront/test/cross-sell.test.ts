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
  noindex = false,
): CrossSellCandidate => ({ id, price, stock, noindex });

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
    item("hidden", 100, "in_stock", true),
    item("in-cart", 100, "in_stock"),
    item("low", 80, "low_stock"),
    item("a", 90, "in_stock"),
    item("a", 90, "in_stock"),
    item("b", 70, "in_stock"),
    item("c", 60, "in_stock"),
  ];
  const ids = (pools: CrossSellCandidate[][], inCart: string[] = []) =>
    pickCrossSell(pools, new Set(inCart)).map((p) => p.id);

  it("keeps three in-stock priced products that are not already in the cart", () => {
    expect(ids([list], ["in-cart"])).toEqual(["low", "a", "b"]);
  });

  it("leaves out noindex products", () => {
    expect(ids([[item("hidden", 100, "in_stock", true), item("shown", 100, "in_stock")]])).toEqual([
      "shown",
    ]);
  });

  it("returns nothing when every candidate is excluded", () => {
    expect(ids([[item("only", 10, "in_stock")]], ["only"])).toEqual([]);
  });

  it("takes from each category in turn, so one cannot crowd out the others", () => {
    const cameras = ["c1", "c2", "c3", "c4"].map((id) => item(id, 10, "in_stock"));
    const recorders = [item("r1", 10, "in_stock")];
    const cables = [item("k1", 10, "in_stock")];
    expect(ids([cameras, recorders, cables])).toEqual(["c1", "r1", "k1"]);
  });

  it("still fills when a category starts with out-of-stock and call-for-price products", () => {
    const cameras = [
      ...Array.from({ length: 40 }, (_, i) => item(`out${i}`, 10, "out_of_stock")),
      ...Array.from({ length: 10 }, (_, i) => item(`ask${i}`, null, "in_stock")),
      item("c1", 10, "in_stock"),
      item("c2", 10, "low_stock"),
    ];
    const recorders = [item("r0", 10, "out_of_stock"), item("r1", 10, "in_stock")];
    expect(ids([cameras, recorders])).toEqual(["c1", "r1", "c2"]);
  });

  it("offers a product once when two categories return it", () => {
    const shared = item("s", 10, "in_stock");
    expect(
      ids([
        [shared, item("a", 10, "in_stock")],
        [shared, item("b", 10, "in_stock")],
      ]),
    ).toEqual(["s", "b", "a"]);
  });
});
