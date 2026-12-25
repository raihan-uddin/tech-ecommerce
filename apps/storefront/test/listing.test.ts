import { describe, expect, it } from "vitest";
import { pageAlternates } from "../src/i18n/alternates.ts";
import {
  applyFacetedListing,
  applyListing,
  DEFAULT_STATE,
  listingQuery,
  listingSeo,
  pagedSeo,
  parseListing,
  SORTS,
  type Sort,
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
      upto: 1,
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

  it("every sort option, including newest, on the Store API fallback (issue 741)", () => {
    // Dates and prices are chosen so the four orders cannot pass by accident.
    const rows = [
      p("a", 300, "in_stock", "2026-01-01"),
      p("b", 100, "in_stock", "2026-03-01"),
      p("c", 200, "low_stock", "2026-02-01"),
      p("d", 50, "out_of_stock", "2026-04-01"),
      p("e", null, "in_stock", "2026-05-01"),
    ];
    const expected: Record<Sort, string[]> = {
      recommended: ["a", "b", "c", "e", "d"],
      price_asc: ["b", "c", "a", "e", "d"],
      price_desc: ["a", "c", "b", "e", "d"],
      newest: ["e", "b", "c", "a", "d"],
    };
    expect(Object.keys(expected).sort()).toEqual([...SORTS].sort());
    for (const sort of SORTS) {
      expect(
        applyListing(rows, { ...DEFAULT_STATE, sort }).items.map((item) => item.id),
        sort,
      ).toEqual(expected[sort]);
    }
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

// The Store API fallback (no search index): brand and price filters counted in the app.
describe("applyFacetedListing", () => {
  const all = [
    { card: p("a-cheap", 1000, "in_stock"), brand: "alpha" },
    { card: p("a-dear", 9000, "in_stock"), brand: "alpha" },
    { card: p("b-mid", 4000, "low_stock"), brand: "beta" },
    { card: p("b-out", 2000, "out_of_stock"), brand: "beta" },
    { card: p("c-cfp", null, "in_stock"), brand: "gamma" },
    { card: p("no-brand", 3000, "in_stock") },
  ];
  const ids = (r: { items: CardProduct[] }) => r.items.map((x) => x.id).sort();

  it("no filter: every product, brand counts, the price range and the in-stock count", () => {
    const r = applyFacetedListing(all, DEFAULT_STATE, { brands: [] });
    expect(r.total).toBe(6);
    expect(r.facets).toEqual({
      brand_handle: { alpha: 2, beta: 2, gamma: 1 },
      in_stock: { true: 5 },
    });
    expect(r.priceBounds).toEqual({ min: 1000, max: 9000, step: 100 });
  });

  it("brand filter: only those brands; the other brands keep their counts", () => {
    const r = applyFacetedListing(all, DEFAULT_STATE, { brands: ["beta"] });
    expect(ids(r)).toEqual(["b-mid", "b-out"]);
    expect(r.facets.brand_handle).toEqual({ alpha: 2, beta: 2, gamma: 1 });
    expect(r.facets.in_stock).toEqual({ true: 1 });
    // The slider's ends follow the brand filter.
    expect(r.priceBounds).toEqual({ min: 2000, max: 4000, step: 10 });
  });

  it("price filter: inside the range, never call-for-price; the range keeps its ends", () => {
    const r = applyFacetedListing(all, DEFAULT_STATE, {
      brands: [],
      price: { min: 2000, max: 4000 },
    });
    expect(ids(r)).toEqual(["b-mid", "b-out", "no-brand"]);
    expect(r.facets.brand_handle).toEqual({ beta: 2 });
    expect(r.priceBounds).toEqual({ min: 1000, max: 9000, step: 100 });
    expect(
      ids(applyFacetedListing(all, DEFAULT_STATE, { brands: [], price: { max: 1000 } })),
    ).toEqual(["a-cheap"]);
  });

  it("in stock only: out-of-stock products leave the list, the counts and the range", () => {
    const r = applyFacetedListing(all, { ...DEFAULT_STATE, inStock: true }, { brands: ["beta"] });
    expect(ids(r)).toEqual(["b-mid"]);
    expect(r.facets.brand_handle).toEqual({ alpha: 2, beta: 1, gamma: 1 });
    // One price left: no range to choose from.
    expect(r.priceBounds).toBeNull();
  });

  it("nothing matches: no counts for values nobody has, page 1 of an empty list", () => {
    const r = applyFacetedListing(all, DEFAULT_STATE, { brands: ["delta"] });
    expect(r).toMatchObject({ items: [], total: 0, totalPages: 1 });
    expect(r.facets.in_stock).toBeUndefined();
    expect(applyFacetedListing([], DEFAULT_STATE, { brands: [] })).toMatchObject({
      total: 0,
      facets: { brand_handle: {} },
      priceBounds: null,
    });
  });
});

describe("paginated listing titles (issue 547)", () => {
  const text = {
    titles: ["IP Camera in Bangladesh", "IP Camera"],
    descriptions: ["Buy IP cameras."],
  } as const;

  it("keeps page 1 as it is", () => {
    expect(pagedSeo(text, 1, "Page")).toBe(text);
  });

  it("gives page 2+ its own title and description, in the page's language", () => {
    expect(pagedSeo(text, 2, "Page")).toEqual({
      titles: ["IP Camera in Bangladesh – Page 2", "IP Camera – Page 2"],
      descriptions: ["Buy IP cameras. (Page 2)"],
    });
    expect(pagedSeo(text, 12, "পেজ").titles[0]).toBe("IP Camera in Bangladesh – পেজ 12");
    const titles = [1, 2, 3].map((n) => pagedSeo(text, n, "Page").titles[0]);
    expect(new Set(titles).size).toBe(3);
  });
});

describe("in-stock filter with discontinued products (issue 179)", () => {
  it("excludes discontinued products with no stock while keeping discontinued products that still have stock", () => {
    const discontinuedOut = { ...p("disc-out", 3000, "out_of_stock"), discontinued: true };
    const discontinuedIn = { ...p("disc-in", 3500, "in_stock"), discontinued: true };
    const regularIn = p("reg-in", 4000, "in_stock");

    const filtered = applyListing([discontinuedOut, discontinuedIn, regularIn], {
      ...DEFAULT_STATE,
      inStock: true,
    });
    expect(filtered.items.map((x) => x.id)).toEqual(["disc-in", "reg-in"]);
  });
});
