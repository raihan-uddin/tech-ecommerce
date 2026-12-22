import { describe, expect, it } from "vitest";
import {
  applyFacetedListing,
  applyListing,
  DEFAULT_STATE,
  outOfStockMode,
  type ListingState,
} from "../src/lib/catalog/listing.ts";
import { facetQueries, NO_FILTERS, searchBody } from "../src/lib/catalog/meili.ts";
import type { CardProduct } from "../src/lib/catalog/products.ts";

// Where listings put sold-out products (admin Settings → Stock, issue 817).

const p = (id: string, price: number, stock: CardProduct["stock"], createdAt = "2026-01-01") =>
  ({
    id,
    path: `/${id}`,
    title: id,
    image: null,
    price,
    stock,
    specs: [],
    noindex: false,
    perMetre: false,
    featured: false,
    createdAt,
  }) satisfies CardProduct;

const all = [
  p("out-cheap", 100, "out_of_stock"),
  p("in-mid", 500, "in_stock"),
  p("low-dear", 900, "low_stock"),
];
const ids = (r: { items: CardProduct[] }) => r.items.map((x) => x.id);
const asc: ListingState = { ...DEFAULT_STATE, sort: "price_asc" };

describe("outOfStockMode", () => {
  it("last unless the shop chose natural or hide", () => {
    expect(outOfStockMode(undefined)).toBe("last");
    expect(outOfStockMode({})).toBe("last");
    expect(outOfStockMode({ out_of_stock: "natural" })).toBe("natural");
    expect(outOfStockMode({ out_of_stock: "hide" })).toBe("hide");
    expect(outOfStockMode({ out_of_stock: "other" })).toBe("last");
  });
});

describe("index query", () => {
  const body = (outOfStock?: "last" | "natural" | "hide", state = asc) =>
    searchBody({
      state,
      filters: NO_FILTERS,
      facets: ["in_stock"],
      ...(outOfStock ? { outOfStock } : {}),
    });

  it("last (the default): sold out after the rest, nothing hidden", () => {
    expect(body().sort).toEqual(["in_stock:desc", "price:asc"]);
    expect(body("last")).toEqual(body());
    expect(body()).not.toHaveProperty("filter");
  });

  it("natural: the sort alone, nothing hidden", () => {
    expect(body("natural").sort).toEqual(["price:asc"]);
    expect(body("natural", { ...DEFAULT_STATE, sort: "newest" }).sort).toEqual(["created_at:desc"]);
    expect(body("natural")).not.toHaveProperty("filter");
    expect(body("natural", DEFAULT_STATE)).not.toHaveProperty("sort"); // relevance: index rules
  });

  it("hide: the hits and every count leave sold-out products out", () => {
    expect(body("hide").filter).toEqual(["in_stock = true"]);
    // Once, even with the shopper's own in-stock filter.
    expect(body("hide", { ...asc, inStock: true }).filter).toEqual(["in_stock = true"]);
    // The disjunctive facet queries carry it too, so their counts are exact.
    const extra = facetQueries({
      state: asc,
      filters: { brands: ["alpha"], attrs: {} },
      facets: ["brand_handle"],
      outOfStock: "hide",
    });
    expect(extra.length).toBeGreaterThan(0);
    for (const e of extra) expect(e.body.filter).toContain("in_stock = true");
  });
});

describe("Store API fallback", () => {
  it("last: sold out after the rest", () => {
    expect(ids(applyListing(all, asc))).toEqual(["in-mid", "low-dear", "out-cheap"]);
  });

  it("natural: the sort alone", () => {
    expect(ids(applyListing(all, asc, "natural"))).toEqual(["out-cheap", "in-mid", "low-dear"]);
  });

  it("hide: left out of the items, the total and the pages", () => {
    const r = applyListing(all, { ...asc, limit: 1 }, "hide");
    expect(r.total).toBe(2);
    expect(r.totalPages).toBe(2);
    expect(ids(r)).toEqual(["in-mid"]);
  });

  it("hide with facets: no brand or price count includes a hidden product", () => {
    const rows = [
      { card: p("a-out", 100, "out_of_stock"), brand: "alpha" },
      { card: p("a-in", 500, "in_stock"), brand: "alpha" },
      { card: p("b-in", 900, "in_stock"), brand: "beta" },
    ];
    const r = applyFacetedListing(rows, asc, { brands: [] }, "hide");
    expect(r.total).toBe(2);
    expect(r.facets.brand_handle).toEqual({ alpha: 1, beta: 1 });
    expect(r.priceBounds?.min).toBe(500); // the hidden ৳100 product is not the low end
    expect(applyFacetedListing(rows, asc, { brands: [] }).total).toBe(3);
  });
});
