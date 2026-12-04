import { describe, expect, it } from "vitest";
import { heroPick } from "../src/lib/catalog/hero.ts";
import type { CardProduct } from "../src/lib/catalog/products.ts";

// Home hero (issue 879): "Starting ৳X" and the product photo of a slide's category.
const card = (over: Partial<CardProduct>) =>
  ({
    id: "p",
    path: "/p",
    title: "P",
    image: "/p.webp",
    price: 1000,
    stock: "in_stock",
    specs: [],
    noindex: false,
    perMetre: false,
    ...over,
  }) as CardProduct;

describe("heroPick", () => {
  it("lowest price of buyable products; photo of the cheapest one that has a photo", () => {
    const pick = heroPick([
      card({ id: "a", price: 2500, image: "/a.webp" }),
      card({ id: "b", price: 1180, image: null }),
      card({ id: "c", price: 1400, image: "/c.webp" }),
    ]);
    expect(pick).toEqual({ from: 1180, photo: "/c.webp" });
  });

  it("ignores out of stock, call for price and per-metre prices", () => {
    const pick = heroPick([
      card({ price: 500, stock: "out_of_stock" }),
      card({ price: null }),
      card({ price: 20, perMetre: true }),
      card({ price: 3000, stock: null, image: "/x.webp" }),
    ]);
    expect(pick).toEqual({ from: 3000, photo: "/x.webp" });
  });

  it("no price and no photo when nothing qualifies", () => {
    expect(heroPick([])).toEqual({ from: null, photo: null });
    expect(heroPick([card({ stock: "out_of_stock", image: "/o.webp" })])).toEqual({
      from: null,
      photo: "/o.webp",
    });
  });
});
