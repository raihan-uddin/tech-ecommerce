import { describe, expect, it } from "vitest";
import {
  batches,
  MERGE_BATCH,
  parseGuestList,
  priceDropAmount,
  toggleGuest,
  wishlistCartPlan,
  WISHLIST_MAX,
} from "../src/lib/wishlist.ts";

describe("guest wishlist in localStorage (issue 196)", () => {
  it("reads only an array of safe ids, unique, capped", () => {
    expect(parseGuestList(null)).toEqual([]);
    expect(parseGuestList("not json")).toEqual([]);
    expect(parseGuestList('{"a":1}')).toEqual([]);
    expect(parseGuestList('["variant_1","variant_1",3,"<script>","variant_2"]')).toEqual([
      "variant_1",
      "variant_2",
    ]);
    const many = JSON.stringify(Array.from({ length: 150 }, (_, i) => `v${i}`));
    expect(parseGuestList(many)).toHaveLength(WISHLIST_MAX);
  });

  it("a tap adds first or removes; full or unsafe ids are refused", () => {
    expect(toggleGuest(["a"], "b")).toEqual(["b", "a"]);
    expect(toggleGuest(["b", "a"], "b")).toEqual(["a"]);
    expect(toggleGuest([], "bad id")).toBeNull();
    const full = Array.from({ length: WISHLIST_MAX }, (_, i) => `v${i}`);
    expect(toggleGuest(full, "new")).toBeNull();
    // Removing from a full list still works.
    expect(toggleGuest(full, "v0")).toHaveLength(WISHLIST_MAX - 1);
  });

  it("merges at sign-in in batches the backend accepts", () => {
    const ids = Array.from({ length: 120 }, (_, i) => `v${i}`);
    expect(batches(ids).map((b) => b.length)).toEqual([MERGE_BATCH, MERGE_BATCH, 20]);
    expect(batches([])).toEqual([]);
  });
});

describe("priceDropAmount (the wishlist's ↓ ৳X since added)", () => {
  it("only when the price fell since it was saved, in whole taka", () => {
    expect(priceDropAmount(5000, 4500)).toBe(500);
    expect(priceDropAmount(118500, 116500)).toBe(2000);
    expect(priceDropAmount(5000, 5000)).toBe(0);
    expect(priceDropAmount(5000, 5500)).toBe(0);
    expect(priceDropAmount(null, 4500)).toBe(0);
    expect(priceDropAmount(5000, null)).toBe(0);
  });
});

describe("wishlistCartPlan (Add All to Cart)", () => {
  const card = (
    id: string,
    over: Partial<Parameters<typeof wishlistCartPlan>[1][number]> = {},
  ) => ({
    id,
    title: `Product ${id}`,
    price: 1000,
    stock: "in_stock" as const,
    ...over,
  });

  it("adds the saved variant of what can be bought now, names the rest", () => {
    const plan = wishlistCartPlan(
      [
        { product_id: "a", variant_id: "va" },
        { product_id: "b", variant_id: "vb" },
        { product_id: "c", variant_id: "vc" },
        { product_id: "d", variant_id: "vd" },
        { product_id: "gone", variant_id: "vg" },
      ],
      [
        card("a"),
        card("b", { stock: "out_of_stock" }),
        card("c", { price: null }),
        card("d", { stock: "low_stock", minQuantity: 5 }),
      ],
    );
    expect(plan.lines).toEqual([
      { variant_id: "va", quantity: 1, title: "Product a" },
      { variant_id: "vd", quantity: 5, title: "Product d" },
    ]);
    expect(plan.skipped).toEqual(["Product b", "Product c"]);
  });

  it("one line per product even when two variants of it are saved; unknown stock is sellable", () => {
    const plan = wishlistCartPlan(
      [
        { product_id: "a", variant_id: "va1" },
        { product_id: "a", variant_id: "va2" },
      ],
      [card("a", { stock: null })],
    );
    expect(plan.lines.map((l) => l.variant_id)).toEqual(["va1"]);
    expect(plan.skipped).toEqual([]);
  });
});
