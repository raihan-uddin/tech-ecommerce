import { describe, expect, it } from "vitest";
import {
  batches,
  MERGE_BATCH,
  parseGuestList,
  priceDropPercent,
  toggleGuest,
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

describe("priceDropPercent (the wishlist's Price ↓ N%)", () => {
  it("only when the price fell since it was saved", () => {
    expect(priceDropPercent(5000, 4500)).toBe(10);
    expect(priceDropPercent(5000, 5000)).toBe(0);
    expect(priceDropPercent(5000, 5500)).toBe(0);
    expect(priceDropPercent(null, 4500)).toBe(0);
    expect(priceDropPercent(5000, null)).toBe(0);
    expect(priceDropPercent(100000, 99900)).toBe(0);
  });
});
