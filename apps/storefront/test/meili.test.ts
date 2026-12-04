import { describe, expect, it } from "vitest";
import { facetGroups } from "../src/lib/catalog/facet-groups.ts";
import {
  filterEntries,
  hasFilters,
  parseFilters,
  withoutValue,
} from "../src/lib/catalog/filters.ts";
import { DEFAULT_STATE } from "../src/lib/catalog/listing.ts";
import {
  facetQueries,
  hitToCard,
  lowestPrice,
  lowestPriceQueries,
  NO_FILTERS,
  quote,
  searchBody,
  toIndexResult,
} from "../src/lib/catalog/meili.ts";

describe("searchBody (modules-and-apis §2.1)", () => {
  it("relevance: q, page/hitsPerPage, no sort, no filter", () => {
    const body = searchBody({ q: "dahua", state: DEFAULT_STATE, filters: NO_FILTERS, facets: [] });
    expect(body).toMatchObject({ q: "dahua", page: 1, hitsPerPage: 20 });
    expect(body).not.toHaveProperty("sort");
    expect(body).not.toHaveProperty("filter");
    // Never asks for anything that is not in the index contract.
    expect(body.attributesToRetrieve).not.toContain("inventory_quantity");
  });

  it("sorts keep out of stock last", () => {
    const sort = (s: typeof DEFAULT_STATE.sort) =>
      searchBody({ state: { ...DEFAULT_STATE, sort: s }, filters: NO_FILTERS, facets: [] }).sort;
    expect(sort("price_asc")).toEqual(["in_stock:desc", "price:asc"]);
    expect(sort("price_desc")).toEqual(["in_stock:desc", "price:desc"]);
    expect(sort("newest")).toEqual(["in_stock:desc", "created_at:desc"]);
  });

  it("filters: in stock, category, brands (OR), attrs (quoted; numbers unquoted)", () => {
    const body = searchBody({
      state: { ...DEFAULT_STATE, inStock: true, page: 2, limit: 40 },
      category: "ip-camera",
      filters: {
        brands: ["dahua", "uniview"],
        attrs: { lens: ["2.8 mm"], resolution_mp: ["4", "x"] },
      },
      numericAttrs: new Set(["resolution_mp"]),
      facets: ["brand_handle", "attrs.lens"],
    });
    expect(body).toMatchObject({
      page: 2,
      hitsPerPage: 40,
      facets: ["brand_handle", "attrs.lens"],
    });
    expect(body.filter).toEqual([
      "in_stock = true",
      'category_handles = "ip-camera"',
      'brand_handle IN ["dahua", "uniview"]',
      'attrs.lens IN ["2.8 mm"]',
      // "x" is not a number: dropped, never sent unquoted.
      "attrs.resolution_mp IN [4]",
    ]);
  });

  it("escapes quotes and backslashes; unsafe attribute keys never reach a filter", () => {
    expect(quote('a"b\\c')).toBe('"a\\"b\\\\c"');
    const body = searchBody({
      state: DEFAULT_STATE,
      filters: { brands: [], attrs: { "bad key]": ["v"], ok: ['x" OR in_stock = false'] } },
      facets: [],
    });
    expect(body.filter).toEqual(['attrs.ok IN ["x\\" OR in_stock = false"]']);
  });
});

describe("facetQueries (disjunctive counts)", () => {
  it("one facet-only query per applied group, without that group's own filter", () => {
    const qs = facetQueries({
      state: { ...DEFAULT_STATE, inStock: true },
      category: "ip-camera",
      filters: { brands: ["dahua"], attrs: { audio: ["true"], lens: ["2.8 mm"] } },
      facets: ["brand_handle", "attrs.audio"],
    });
    // lens is applied but not a requested facet: no extra query for it.
    expect(qs.map((q) => q.facet)).toEqual(["brand_handle", "attrs.audio"]);
    expect(qs[0]!.body).toMatchObject({ hitsPerPage: 0, facets: ["brand_handle"] });
    expect(qs[0]!.body.filter).toEqual([
      "in_stock = true",
      'category_handles = "ip-camera"',
      'attrs.audio IN ["true"]',
      'attrs.lens IN ["2.8 mm"]',
    ]);
    expect(qs[1]!.body.filter).toContain('brand_handle IN ["dahua"]');
    expect(qs[1]!.body.filter).not.toContain('attrs.audio IN ["true"]');
  });

  it("no applied filters: no extra queries", () => {
    expect(
      facetQueries({ state: DEFAULT_STATE, filters: NO_FILTERS, facets: ["brand_handle"] }),
    ).toEqual([]);
  });
});

describe("hits and results", () => {
  it("maps a hit to a card: stock_state, call for price, noindex; no counts", () => {
    expect(
      hitToCard({
        id: "p1",
        handle: "h",
        title: "T",
        price: 900,
        stock_state: "low",
        seo_noindex: true,
      }),
    ).toMatchObject({ path: "/h", price: 900, stock: "low_stock", noindex: true, image: null });
    expect(
      hitToCard({ id: "p", handle: "h", title: "T", price: 900, call_for_price: true }).price,
    ).toBeNull();
    expect(hitToCard({ id: "p", handle: "h", title: "T" }).stock).toBeNull();
  });

  it("per metre: asked for and mapped; a document without the field shows no unit", () => {
    const body = searchBody({ state: DEFAULT_STATE, filters: NO_FILTERS, facets: [] });
    expect(body.attributesToRetrieve).toContain("per_metre");
    const hit = { id: "p", handle: "h", title: "T", price: 59 };
    expect(hitToCard({ ...hit, per_metre: true }).perMetre).toBe(true);
    expect(hitToCard(hit).perMetre).toBe(false);
  });

  it("page-based totals and facet counts", () => {
    const r = toIndexResult(
      { hits: [], totalHits: 45, totalPages: 3, facetDistribution: { brand_handle: { dahua: 4 } } },
      { ...DEFAULT_STATE, page: 2 },
    );
    expect(r).toMatchObject({
      total: 45,
      totalPages: 3,
      from: 21,
      facets: { brand_handle: { dahua: 4 } },
    });
  });
});

describe("URL filters (issues 156, 159)", () => {
  it("reads brands and only the allowlisted attribute keys; drops junk", () => {
    const f = parseFilters(
      { brand: ["dahua", "Bad Brand!", "dahua"], attr_lens: "2.8 mm", attr_other: "x", page: "2" },
      ["lens"],
    );
    expect(f).toEqual({ brands: ["dahua"], attrs: { lens: ["2.8 mm"] } });
    expect(hasFilters(f)).toBe(true);
    expect(hasFilters(parseFilters({}))).toBe(false);
  });

  it("entries round-trip; removing one value keeps the rest", () => {
    const f = { brands: ["dahua", "uniview"], attrs: { lens: ["2.8 mm"] } };
    expect(filterEntries(f)).toEqual([
      ["brand", "dahua"],
      ["brand", "uniview"],
      ["attr_lens", "2.8 mm"],
    ]);
    expect(withoutValue(f, "brand", "dahua").brands).toEqual(["uniview"]);
    expect(withoutValue(f, "attr_lens", "2.8 mm").attrs).toEqual({});
  });
});

describe("facetGroups", () => {
  const labels = { brand: "Brand", yes: "Yes", no: "No" };

  it("brand names, option labels (bn), units; empty values dropped unless applied", () => {
    const groups = facetGroups({
      facets: {
        brand_handle: { dahua: 5, uniview: 2 },
        "attrs.signal": { ip: 4, hd_analog: 0 },
        "attrs.resolution_mp": { "4": 3 },
        "attrs.audio": { true: 2, false: 1 },
      },
      definitions: [
        {
          key: "signal",
          label: { en: "Signal", bn: "সিগন্যাল" },
          type: "enum",
          display: "checkbox",
          options: [{ value: "ip", label: { en: "IP", bn: "IP" } }],
        },
        {
          key: "resolution_mp",
          label: { en: "Resolution" },
          type: "number",
          unit: "MP",
          display: "checkbox",
        },
        { key: "audio", label: { en: "Audio" }, type: "boolean", display: "checkbox" },
      ],
      brands: [{ handle: "dahua", name: "Dahua" }],
      filters: { brands: ["hikvision"], attrs: {} },
      locale: "bn",
      labels,
    });
    expect(groups.map((g) => [g.param, g.label])).toEqual([
      ["brand", "Brand"],
      ["attr_signal", "সিগন্যাল"],
      ["attr_resolution_mp", "Resolution"],
      ["attr_audio", "Audio"],
    ]);
    expect(groups[0]!.options.map((o) => [o.label, o.count, o.checked])).toEqual([
      ["Dahua", 5, false],
      ["uniview", 2, false],
      // applied but no longer matching: kept so it can be removed
      ["hikvision", 0, true],
    ]);
    expect(groups[1]!.options.map((o) => o.label)).toEqual(["IP"]);
    expect(groups[2]!.options[0]!.label).toBe("4 MP");
    expect(groups[3]!.options.map((o) => o.label)).toEqual(["Yes", "No"]);
  });
});

describe("lowestPriceQueries (home hero, issue 879)", () => {
  it("one query per category: buyable now, cheapest first, one hit", () => {
    expect(lowestPriceQueries(["ip-camera", 'we"ird'], "products")).toEqual([
      {
        indexUid: "products",
        q: "",
        filter: 'category_handles = "ip-camera" AND in_stock = true AND call_for_price = false',
        sort: ["price:asc"],
        hitsPerPage: 10,
        attributesToRetrieve: ["price", "per_metre"],
      },
      expect.objectContaining({
        filter: 'category_handles = "we\\"ird" AND in_stock = true AND call_for_price = false',
      }),
    ]);
  });
});

// Review of PR 948: a per-metre cheapest hit is skipped.
describe("lowestPrice (home hero, issue 879)", () => {
  it("skips products sold by the metre; null when none qualifies", () => {
    expect(lowestPrice([{ price: 23, per_metre: true }, { price: 1180 }, { price: 1500 }])).toBe(
      1180,
    );
    expect(lowestPrice([{ price: 23, per_metre: true }])).toBeNull();
    expect(lowestPrice([])).toBeNull();
  });
});
