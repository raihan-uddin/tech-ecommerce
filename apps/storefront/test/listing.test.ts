import { describe, expect, it } from "vitest";
import { pageAlternates } from "../src/i18n/alternates.ts";
import {
  applyListing,
  DEFAULT_STATE,
  listingQuery,
  listingSeo,
  parseListing,
} from "../src/lib/catalog/listing.ts";
import type { CardProduct } from "../src/lib/catalog/products.ts";

const p = (
  id: string,
  price: number | null,
  stock: CardProduct["stock"],
  createdAt = "2026-01-01",
): CardProduct => ({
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
});

describe("parseListing (allowlisted keys and values only)", () => {
  it("defaults", () => expect(parseListing({})).toEqual(DEFAULT_STATE));

  it("view (issue 888): list or the default grid; kept in links, never in the canonical", () => {
    expect(parseListing({ view: "list" })?.view).toBe("list");
    expect(parseListing({ view: "table" })?.view).toBe("grid");
    expect(parseListing({ view: ["list", "grid"] })?.view).toBe("list");
    expect(listingQuery({ ...DEFAULT_STATE, view: "list" })).toBe("view=list");
    expect(listingQuery(DEFAULT_STATE)).toBe("");
    expect(listingSeo({ ...DEFAULT_STATE, view: "list" })).toEqual({
      canonicalQuery: "",
      noindex: false,
    });
  });

  it("reads page, sort, limit and the in-stock filter", () => {
    expect(parseListing({ page: "3", sort: "price_desc", limit: "40", in_stock: "1" })).toEqual({
      page: 3,
      sort: "price_desc",
      limit: 40,
      inStock: true,
      view: "grid",
    });
  });

  it("ignores unknown sort/limit values and unknown keys", () => {
    expect(parseListing({ sort: "<script>", limit: "1000", utm_source: "x" })).toEqual(
      DEFAULT_STATE,
    );
  });

  it.each(["0", "-1", "abc", "1.5", "01"])("invalid page %s -> null (404)", (page) => {
    expect(parseListing({ page })).toBeNull();
  });
});

describe("links and indexing", () => {
  it("listingQuery keeps only non-default allowlisted params and never the page", () => {
    expect(listingQuery(DEFAULT_STATE)).toBe("");
    expect(listingQuery({ sort: "newest", limit: 60, inStock: true })).toBe(
      "in_stock=1&sort=newest&limit=60",
    );
  });

  it("?page=2 is self-canonical; sort and limit are canonical to the plain URL", () => {
    expect(listingSeo({ ...DEFAULT_STATE, page: 2, sort: "price_asc", limit: 60 })).toEqual({
      canonicalQuery: "page=2",
      noindex: false,
    });
    expect(listingSeo({ ...DEFAULT_STATE, sort: "newest" }).canonicalQuery).toBe("");
  });

  it("a filter makes the page noindex,follow", () => {
    expect(listingSeo({ ...DEFAULT_STATE, inStock: true }).noindex).toBe(true);
  });

  it("canonical and hreflang carry the page query in every locale", () => {
    const a = pageAlternates("/cctv-camera", "bn", "https://shop.test", ["en", "bn"], "page=2");
    expect(a?.canonical).toBe("https://shop.test/bn/cctv-camera?page=2");
    expect(a?.languages).toEqual({
      en: "https://shop.test/cctv-camera?page=2",
      bn: "https://shop.test/bn/cctv-camera?page=2",
      "x-default": "https://shop.test/cctv-camera?page=2",
    });
  });
});

describe("applyListing", () => {
  const all = [
    p("out-cheap", 100, "out_of_stock"),
    p("in-dear", 900, "in_stock", "2026-03-01"),
    p("cfp", null, "in_stock", "2026-02-01"),
    p("low-mid", 500, "low_stock"),
  ];

  it("sorts by price with out of stock last and call-for-price after priced", () => {
    const asc = applyListing(all, { ...DEFAULT_STATE, sort: "price_asc" }).items.map((x) => x.id);
    expect(asc).toEqual(["low-mid", "in-dear", "cfp", "out-cheap"]);
    const desc = applyListing(all, { ...DEFAULT_STATE, sort: "price_desc" }).items.map((x) => x.id);
    expect(desc).toEqual(["in-dear", "low-mid", "cfp", "out-cheap"]);
  });

  it("newest first, out of stock still last", () => {
    expect(applyListing(all, { ...DEFAULT_STATE, sort: "newest" }).items.map((x) => x.id)).toEqual([
      "in-dear",
      "cfp",
      "low-mid",
      "out-cheap",
    ]);
  });

  it("in-stock filter drops only out-of-stock products", () => {
    expect(applyListing(all, { ...DEFAULT_STATE, inStock: true }).total).toBe(3);
  });

  it("pages after sorting the whole category", () => {
    const many = Array.from({ length: 45 }, (_, i) =>
      p(`p${i}`, i, i < 5 ? "out_of_stock" : "in_stock"),
    );
    const page3 = applyListing(many, { ...DEFAULT_STATE, page: 3 });
    expect(page3).toMatchObject({ total: 45, totalPages: 3, from: 41 });
    expect(page3.items.map((x) => x.stock)).toEqual(Array(5).fill("out_of_stock"));
  });
});
