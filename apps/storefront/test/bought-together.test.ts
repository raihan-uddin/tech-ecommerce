import { describe, expect, it } from "vitest";
import { bundleItems, bundleTotal } from "../src/lib/catalog/bought-together.ts";
import type { CardProduct } from "../src/lib/catalog/products.ts";

// Frequently Bought Together (issue 907): only products one tap can really add.
const card = (id: string, over: Record<string, unknown> = {}): CardProduct =>
  ({
    id,
    variantId: `var_${id}`,
    path: `/${id}`,
    title: `Product ${id}`,
    image: null,
    price: 1000,
    stock: "in_stock",
    specs: [],
    noindex: false,
    perMetre: false,
    featured: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as CardProduct;

describe("bundleItems", () => {
  it("keeps sellable products in the order staff listed them", () => {
    const rows = bundleItems([card("b"), card("a", { stock: "low_stock" })], "self");
    expect(rows.map((r) => r.id)).toEqual(["b", "a"]);
    expect(rows[0]).toMatchObject({ variantId: "var_b", price: 1000, path: "/b" });
  });

  it("leaves out a cable with a minimum length: one tap adds one of each (issue 840)", () => {
    const rows = bundleItems(
      [card("reel", { perMetre: true, minQuantity: 5 }), card("patch", { perMetre: true })],
      "self",
    );
    expect(rows.map((r) => r.id)).toEqual(["patch"]);
  });

  it("leaves out what cannot be added as it is", () => {
    const rows = bundleItems(
      [
        card("self"),
        card("unknown", { stock: null }),
        card("cfp", { price: null }),
        card("options", { variantId: undefined, hasOptions: true }),
        card("gone", { discontinued: true }),
        card("ok"),
        card("ok"),
      ],
      "self",
    );
    expect(rows.map((r) => r.id)).toEqual(["ok"]);
  });

  it("keeps an out-of-stock pick, marked, in its place (issue 175)", () => {
    const rows = bundleItems(
      [card("a"), card("out", { stock: "out_of_stock" }), card("b", { stock: "low_stock" })],
      "self",
    );
    expect(rows.map((r) => [r.id, r.outOfStock ?? false])).toEqual([
      ["a", false],
      ["out", true],
      ["b", false],
    ]);
  });

  it("still leaves out an out-of-stock pick that could not be added anyway", () => {
    const out = { stock: "out_of_stock" };
    const rows = bundleItems(
      [
        card("gone", { ...out, discontinued: true }),
        card("cfp", { ...out, price: null }),
        card("options", { ...out, variantId: undefined, hasOptions: true }),
        card("reel", { ...out, minQuantity: 5 }),
      ],
      "self",
    );
    expect(rows).toEqual([]);
  });

  it("keeps per-metre products (one metre is added)", () => {
    expect(bundleItems([card("cable", { perMetre: true, price: 23 })], "self")[0]).toMatchObject({
      perMetre: true,
      price: 23,
    });
  });
});

describe("bundleTotal", () => {
  it("is this product plus the ticked rows", () => {
    expect(bundleTotal(2850, [{ price: 5300 }, { price: 23 }, { price: 1900 }])).toBe(10073);
    expect(bundleTotal(2850, [])).toBe(2850);
  });
});
