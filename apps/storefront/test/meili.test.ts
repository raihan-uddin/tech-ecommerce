import { describe, expect, it } from "vitest";
import { facetGroups } from "../src/lib/catalog/facet-groups.ts";
import {
  filterEntries,
  hasFilters,
  parseFilters,
  withoutValue,
} from "../src/lib/catalog/filters.ts";
import { DEFAULT_STATE, SORTS, type Sort } from "../src/lib/catalog/listing.ts";
import {
  facetQueries,
  hitToCard,
  heroPickQueries,
  indexHeroPick,
  NO_FILTERS,
  priceBounds,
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

  it("every sort option, including newest, on the index (issue 741)", () => {
    const indexSort: Record<Sort, string[] | undefined> = {
      recommended: undefined,
      price_asc: ["in_stock:desc", "price:asc"],
      price_desc: ["in_stock:desc", "price:desc"],
      newest: ["in_stock:desc", "created_at:desc"],
    };
    expect(Object.keys(indexSort).sort()).toEqual([...SORTS].sort());
    for (const sort of SORTS) {
      const body = searchBody({
        state: { ...DEFAULT_STATE, sort },
        filters: NO_FILTERS,
        facets: [],
      });
      if (indexSort[sort] === undefined) expect(body, sort).not.toHaveProperty("sort");
      else expect(body.sort, sort).toEqual(indexSort[sort]);
    }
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

  it("price range (issue 887): either end, as numbers", () => {
    const filter = (price: { min?: number; max?: number }) =>
      searchBody({ state: DEFAULT_STATE, filters: { ...NO_FILTERS, price }, facets: [] }).filter;
    expect(filter({ min: 1000, max: 5000 })).toEqual(["price >= 1000", "price <= 5000"]);
    expect(filter({ min: 0 })).toEqual(["price >= 0"]);
    expect(filter({ max: 5000 })).toEqual(["price <= 5000"]);
  });
});

describe("search category tabs (issue 891)", () => {
  it("counts every category without the picked one; the other filters stay", () => {
    const query = {
      q: "camera",
      state: DEFAULT_STATE,
      filters: { brands: ["dahua"], attrs: {} },
      facets: ["brand_handle", "category_handles"],
    };
    expect(facetQueries(query).some((x) => x.facet === "category_handles")).toBe(false);
    const all = facetQueries({ ...query, category: "cctv-camera" }).find(
      (x) => x.facet === "category_handles",
    )!;
    expect(all.body).toMatchObject({
      q: "camera",
      facets: ["category_handles"],
      hitsPerPage: 0,
      filter: ['brand_handle IN ["dahua"]'],
    });
  });
});

describe("price slider (issue 887)", () => {
  it("ends from facetStats, widened to whole steps; no range = no slider", () => {
    expect(priceBounds({ min: 1180, max: 27150 })).toEqual({ min: 1100, max: 27200, step: 100 });
    expect(priceBounds({ min: 120, max: 980 })).toEqual({ min: 120, max: 980, step: 10 });
    expect(priceBounds({ min: 59, max: 75 })).toEqual({ min: 59, max: 75, step: 1 });
    expect(priceBounds({ min: 900, max: 900 })).toBeNull();
    expect(priceBounds(undefined)).toBeNull();
    const r = toIndexResult(
      { hits: [], facetStats: { price: { min: 1500, max: 27000 } } },
      DEFAULT_STATE,
    );
    expect(r.priceBounds).toEqual({ min: 1500, max: 27000, step: 100 });
    expect(toIndexResult({ hits: [] }, DEFAULT_STATE).priceBounds).toBeNull();
  });

  it("the ends are asked without the price filter itself", () => {
    const queries = facetQueries({
      state: DEFAULT_STATE,
      category: "ip-camera",
      filters: { brands: ["dahua"], attrs: {}, price: { min: 2000 } },
      facets: ["brand_handle", "in_stock", "price"],
    });
    const price = queries.find((q) => q.facet === "price")!;
    expect(price.body).toMatchObject({
      facets: ["price"],
      hitsPerPage: 0,
      filter: ['category_handles = "ip-camera"', 'brand_handle IN ["dahua"]'],
    });
    // The brand counts keep the price range.
    expect(queries.find((q) => q.facet === "brand_handle")!.body.filter).toEqual([
      'category_handles = "ip-camera"',
      "price >= 2000",
    ]);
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

  it("Bangla name: asked for and mapped; none, no field (issue 1714)", () => {
    const body = searchBody({ state: DEFAULT_STATE, filters: NO_FILTERS, facets: [] });
    expect(body.attributesToRetrieve).toContain("title_bn");
    const hit = { id: "p", handle: "h", title: "Camera" };
    expect(hitToCard({ ...hit, title_bn: "ক্যামেরা" })).toMatchObject({
      title: "Camera",
      titleBn: "ক্যামেরা",
    });
    expect(hitToCard(hit)).not.toHaveProperty("titleBn");
  });

  it("discontinued: asked for and mapped, so the card offers no Notify me (issue 1015)", () => {
    const body = searchBody({ state: DEFAULT_STATE, filters: NO_FILTERS, facets: [] });
    expect(body.attributesToRetrieve).toContain("discontinued");
    const hit = { id: "p", handle: "h", title: "T", price: 59 };
    expect(hitToCard({ ...hit, discontinued: true }).discontinued).toBe(true);
    expect(hitToCard(hit).discontinued).toBeUndefined();
  });

  it("key specs, warranty and variant id: asked for and mapped (issue 939)", () => {
    const body = searchBody({ state: DEFAULT_STATE, filters: NO_FILTERS, facets: [] });
    expect(body.attributesToRetrieve).toEqual(
      expect.arrayContaining(["key_specs", "warranty_months", "variant_id"]),
    );
    const hit = { id: "p", handle: "h", title: "T", price: 59 };
    expect(
      hitToCard({
        ...hit,
        key_specs: ["Resolution: 4MP", "Lens: 2.8 mm"],
        warranty_months: 12,
        variant_id: "variant_1",
      }),
    ).toMatchObject({
      specs: ["Resolution: 4MP", "Lens: 2.8 mm"],
      warranty: true,
      variantId: "variant_1",
    });
    // Indexed before the fields existed, or a product with several variants and no warranty.
    for (const old of [hit, { ...hit, warranty_months: null }]) {
      const card = hitToCard(old);
      expect(card.specs).toEqual([]);
      expect(card.warranty).toBeUndefined();
      expect(card.variantId).toBeUndefined();
    }
  });

  it("has options: asked for and mapped, so a card with several variants never adds one", () => {
    const body = searchBody({ state: DEFAULT_STATE, filters: NO_FILTERS, facets: [] });
    expect(body.attributesToRetrieve).toContain("has_options");
    const hit = { id: "p", handle: "h", title: "T", price: 59 };
    const card = hitToCard({ ...hit, has_options: true });
    expect(card.hasOptions).toBe(true);
    expect(card.variantId).toBeUndefined();
    // One variant, or indexed before the field existed.
    expect(hitToCard({ ...hit, has_options: false }).hasOptions).toBeUndefined();
    expect(hitToCard(hit).hasOptions).toBeUndefined();
  });

  it("former price and needs-photo: asked for and mapped as the Store API card does", () => {
    const body = searchBody({ state: DEFAULT_STATE, filters: NO_FILTERS, facets: [] });
    expect(body.attributesToRetrieve).toContain("compare_at");
    expect(body.attributesToRetrieve).toContain("needs_photo");
    const hit = { id: "p", handle: "h", title: "T", price: 3200, thumbnail: "/a.jpg" };
    expect(hitToCard({ ...hit, compare_at: 3600 }).compareAt).toBe(3600);
    // Not above the price, or call for price: no strike-through.
    expect(hitToCard({ ...hit, compare_at: 3200 }).compareAt).toBeUndefined();
    expect(hitToCard({ ...hit, compare_at: 3600, call_for_price: true }).compareAt).toBeUndefined();
    expect(hitToCard({ ...hit, needs_photo: true }).image).toBeNull();
    // Indexed before the fields existed: as before.
    expect(hitToCard(hit).compareAt).toBeUndefined();
    expect(hitToCard(hit).image).toBe("/a.jpg");
  });

  it("per metre: asked for and mapped; a document without the field shows no unit", () => {
    const body = searchBody({ state: DEFAULT_STATE, filters: NO_FILTERS, facets: [] });
    expect(body.attributesToRetrieve).toContain("per_metre");
    const hit = { id: "p", handle: "h", title: "T", price: 59 };
    expect(hitToCard({ ...hit, per_metre: true }).perMetre).toBe(true);
    expect(hitToCard(hit).perMetre).toBe(false);
    // The least the card's variant sells and its step (issue 840); 1 adds nothing to the card.
    expect(body.attributesToRetrieve).toEqual(
      expect.arrayContaining(["min_quantity", "quantity_step"]),
    );
    const reel = hitToCard({ ...hit, per_metre: true, min_quantity: 5, quantity_step: 5 });
    expect(reel).toMatchObject({ minQuantity: 5, quantityStep: 5 });
    const plain = hitToCard({ ...hit, per_metre: true, min_quantity: 1, quantity_step: 1 });
    expect(plain).not.toHaveProperty("minQuantity");
    expect(hitToCard(hit)).not.toHaveProperty("quantityStep");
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

  it("price range (issue 887): whole taka only; junk and an upside-down range are ignored", () => {
    expect(parseFilters({ price_min: "1000", price_max: "5000" }).price).toEqual({
      min: 1000,
      max: 5000,
    });
    expect(parseFilters({ price_min: "0" }).price).toEqual({ min: 0 });
    expect(parseFilters({ price_max: ["900", "1"] }).price).toEqual({ max: 900 });
    for (const junk of ["-5", "1e3", "12.5", " 10", "1234567890", ""]) {
      expect(parseFilters({ price_min: junk })).toEqual(NO_FILTERS);
    }
    expect(parseFilters({ price_min: "5000", price_max: "1000" })).toEqual(NO_FILTERS);
    const f = { brands: ["dahua"], attrs: {}, price: { min: 1000, max: 5000 } };
    expect(hasFilters({ ...NO_FILTERS, price: { max: 1 } })).toBe(true);
    expect(filterEntries(f)).toEqual([
      ["brand", "dahua"],
      ["price_min", "1000"],
      ["price_max", "5000"],
    ]);
    expect(withoutValue(f, "price", "")).toEqual({ brands: ["dahua"], attrs: {} });
    expect(withoutValue(f, "brand", "dahua").price).toEqual({ min: 1000, max: 5000 });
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
        { key: "audio", label: { en: "Audio" }, type: "boolean", display: "chip" },
      ],
      brands: [{ handle: "dahua", name: "Dahua" }],
      filters: { brands: ["hikvision"], attrs: {} },
      locale: "bn",
      labels,
    });
    expect(groups.map((g) => [g.param, g.label])).toEqual([
      ["brand", "Brand"],
      ["attr_signal", "সিগন্যাল"],
      // No Bangla label: the glossary's word, as in the spec table (issue 1818).
      ["attr_resolution_mp", "রেজোলিউশন"],
      ["attr_audio", "অডিও"],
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
    // Pill chips only when the definition asks for them (T-02 198:1978).
    expect(groups.map((g) => g.display)).toEqual(["checkbox", "checkbox", "checkbox", "chip"]);
  });
});

describe("heroPickQueries (home page picks, issues 879, 1582)", () => {
  it("two queries per category: buyable now, cheapest first; then any product", () => {
    const queries = heroPickQueries(["ip-camera", 'we"ird'], "products");
    expect(queries).toHaveLength(4);
    expect(queries.slice(0, 2)).toEqual([
      {
        indexUid: "products",
        q: "",
        filter: ['category_handles = "ip-camera"', "in_stock = true", "call_for_price = false"],
        sort: ["price:asc"],
        hitsPerPage: 10,
        attributesToRetrieve: ["price", "per_metre", "thumbnail", "needs_photo"],
      },
      {
        indexUid: "products",
        q: "",
        filter: ['category_handles = "ip-camera"'],
        hitsPerPage: 10,
        attributesToRetrieve: ["thumbnail", "needs_photo"],
      },
    ]);
    expect(queries[2]!.filter[0]).toBe('category_handles = "we\\"ird"');
  });
});

describe("indexHeroPick (home page picks, issues 879, 1582)", () => {
  // Review of PR 948: a per-metre cheapest hit is skipped.
  it("lowest price without per-metre products; photo of the cheapest that has one", () => {
    expect(
      indexHeroPick(
        [
          { price: 23, per_metre: true, thumbnail: "/cable.webp" },
          { price: 1180, thumbnail: "/placeholder.webp", needs_photo: true },
          { price: 1400, thumbnail: "/c.webp" },
        ],
        [{ thumbnail: "/any.webp" }],
      ),
    ).toEqual({ from: 1180, photo: "/c.webp" });
  });

  it("falls back to any product's photo, never one flagged needs_photo", () => {
    const any = [{ thumbnail: "/x.webp", needs_photo: true }, { thumbnail: "/sold-out.webp" }];
    expect(indexHeroPick([{ price: 900, thumbnail: null }], any)).toEqual({
      from: 900,
      photo: "/sold-out.webp",
    });
    expect(indexHeroPick([{ price: 23, per_metre: true }], any)).toEqual({
      from: null,
      photo: "/sold-out.webp",
    });
  });

  it("nothing in the category: no price, no photo", () => {
    expect(indexHeroPick([], [])).toEqual({ from: null, photo: null });
  });
});
