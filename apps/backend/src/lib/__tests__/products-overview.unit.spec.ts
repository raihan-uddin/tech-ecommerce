import {
  cashPrice,
  inTab,
  matchesSearch,
  noPrice,
  OVERVIEW_TABS,
  overviewRow,
  PRICE_FIELDS,
  queryOverview,
  tabCounts,
  variantsPaid,
  withoutPrices,
  withoutVariants,
  type OverviewProduct,
  type OverviewTab,
} from "../products-overview";

const product = (over: Partial<OverviewProduct> = {}): OverviewProduct => ({
  id: "prod_1",
  title: "Bullet 4MP",
  handle: "bullet-4mp",
  status: "published",
  thumbnail: "https://cdn.example.com/a.jpg",
  description: "Sharp at night.",
  metadata: { seo_title: "Bullet 4MP price", seo_description: "Sharp at night, with PoE." },
  variants: [{ sku: "DH-4MP" }, { sku: null }],
  ...over,
});

describe("products overview flags (issue 306)", () => {
  it("a complete product has no flag; stock only when given", () => {
    const row = overviewRow(product());
    expect(row).toEqual({
      id: "prod_1",
      title: "Bullet 4MP",
      handle: "bullet-4mp",
      status: "published",
      thumbnail: "https://cdn.example.com/a.jpg",
      skus: ["DH-4MP"],
      no_price: false,
      no_category: false,
      stock_not_counted: false,
      brand_id: null,
      brand_name: null,
      category_paths: [],
      missing_seo: false,
      missing_content: false,
      content_status: "distributor_copy",
      needs_photo: false,
      noindex: false,
      needs_check: false,
      possible_duplicates: false,
    });
    expect(overviewRow(product(), { stock_state: "low", low_stock_qty: 2 })).toMatchObject({
      stock_state: "low",
      low_stock_qty: 2,
    });
  });

  it("missing SEO: either text is not written (blank counts as not written)", () => {
    for (const metadata of [
      null,
      {},
      { seo_title: "T" },
      { seo_title: " ", seo_description: "D" },
    ]) {
      expect(overviewRow(product({ metadata })).missing_seo).toBe(true);
    }
  });

  it("missing content, needs photo and noindex follow what the shop shows", () => {
    expect(overviewRow(product({ description: "  " })).missing_content).toBe(true);
    expect(overviewRow(product({ description: null })).missing_content).toBe(true);
    expect(overviewRow(product({ thumbnail: null })).needs_photo).toBe(true);
    expect(overviewRow(product({ metadata: { needs_photo: true } })).needs_photo).toBe(true);
    expect(overviewRow(product({ metadata: { seo_noindex: true } })).noindex).toBe(true);
    expect(overviewRow(product({ metadata: { seo_noindex: "true" } })).noindex).toBe(false);
  });
});

describe("content status (issue 303)", () => {
  const status = (over: Partial<OverviewProduct>) => overviewRow(product(over)).content_status;

  it("unique only when staff marked it; unmarked text counts as distributor copy", () => {
    expect(status({ metadata: { content_status: "unique" } })).toBe("unique");
    expect(status({ metadata: { content_status: "distributor_copy" } })).toBe("distributor_copy");
    for (const metadata of [null, {}, { content_status: "Unique" }, { content_status: true }]) {
      expect(status({ metadata })).toBe("distributor_copy");
    }
  });

  it("no description is missing, whatever the mark says", () => {
    expect(status({ description: " ", metadata: { content_status: "unique" } })).toBe("missing");
    expect(status({ description: null })).toBe("missing");
  });

  it("each product is in exactly one of the three tabs", () => {
    const rows = [
      overviewRow(product({ metadata: { content_status: "unique" } })),
      overviewRow(product()),
      overviewRow(product({ description: "" })),
    ];
    const tabs = ["unique_content", "distributor_copy", "missing_content"] as const;
    expect(rows.map((r) => tabs.filter((t) => inTab(r, t)))).toEqual([
      ["unique_content"],
      ["distributor_copy"],
      ["missing_content"],
    ]);
  });
});

describe("products overview tabs and search", () => {
  const rows = [
    overviewRow(product(), { stock_state: "in" }),
    overviewRow(product({ id: "prod_2", title: "Dome 2MP", handle: "dome-2mp", status: "draft" }), {
      stock_state: "out",
    }),
    overviewRow(
      product({
        id: "prod_3",
        title: "NVR 8ch",
        handle: "nvr-8ch",
        description: "",
        thumbnail: null,
        metadata: { seo_noindex: true },
        variants: [{ sku: "NVR-8" }],
      }),
      { stock_state: "low", low_stock_qty: 1 },
    ),
  ];

  it("counts per tab", () => {
    expect(tabCounts(rows, OVERVIEW_TABS)).toEqual({
      all: 3,
      published: 2,
      draft: 1,
      in_stock: 1,
      low_stock: 1,
      out_of_stock: 1,
      stock_not_counted: 0,
      no_price: 0,
      no_category: 0,
      missing_seo: 1,
      missing_content: 1,
      unique_content: 0,
      distributor_copy: 2,
      needs_photo: 1,
      noindex: 1,
      needs_check: 0,
      possible_duplicates: 0,
    });
    expect(rows.filter((r) => inTab(r, "out_of_stock")).map((r) => r.id)).toEqual(["prod_2"]);
    expect(rows.filter((r) => inTab(r, "in_stock")).map((r) => r.id)).toEqual(["prod_1"]);
  });

  it("without stock states the stock tabs hold nothing", () => {
    const row = overviewRow(product());
    expect(inTab(row, "in_stock")).toBe(false);
    expect(inTab(row, "low_stock")).toBe(false);
    expect(inTab(row, "out_of_stock")).toBe(false);
  });

  it("search matches name, handle or SKU, any case; filters work together with it", () => {
    expect(rows.filter((r) => matchesSearch(r, " nvr-8 ")).map((r) => r.id)).toEqual(["prod_3"]);
    expect(rows.filter((r) => matchesSearch(r, "DOME")).map((r) => r.id)).toEqual(["prod_2"]);
    expect(rows.filter((r) => matchesSearch(r, "")).length).toBe(3);
    const found = rows.filter((r) => matchesSearch(r, "mp"));
    expect(tabCounts(found, ["all", "draft", "noindex"])).toEqual({ all: 2, draft: 1, noindex: 0 });
  });

  it("several words: each must match somewhere, in any order (issue 2400)", () => {
    const ids = (q: string) => rows.filter((r) => matchesSearch(r, q)).map((r) => r.id);
    expect(ids("dome 2mp")).toEqual(["prod_2"]);
    expect(ids("2MP   Dome")).toEqual(["prod_2"]);
    // One word in the name, the other in a SKU.
    expect(ids("bullet dh-4")).toEqual(["prod_1"]);
    expect(ids("dome 8ch")).toEqual([]);
  });
});

describe("products overview query: combined filters and paging", () => {
  const N = 1200;
  const all = Array.from({ length: N }, (_, i) =>
    overviewRow(
      product({
        id: `p${i}`,
        title: `Item ${String(i).padStart(4, "0")}`,
        handle: `item-${i}`,
        status: i % 2 ? "draft" : "published",
        description: i % 3 ? "ok" : "",
        variants: [{ sku: `SKU-${i}` }],
      }),
      { stock_state: i % 5 === 0 ? "out" : "in" },
    ),
  );
  const tabs = OVERVIEW_TABS;
  const base = { q: "", also: [] as OverviewTab[], limit: 50, offset: 0, tabs };

  it("counts match a plain filter of the rows, and paging slices the matches", () => {
    const r = queryOverview(all, { ...base, tab: "draft", offset: 50 });
    expect(r.count).toBe(600);
    expect(r.counts.draft).toBe(600);
    expect(r.products).toHaveLength(50);
    expect(r.products[0].id).toBe("p101");
  });

  it("one product by its id, not one whose texts hold it (issue 2370)", () => {
    const r = queryOverview(all, { ...base, tab: "all", id: "p1", limit: 1 });
    expect([r.count, r.products.map((p) => p.id)]).toEqual([1, ["p1"]]);
    expect(queryOverview(all, { ...base, tab: "all", id: "p" }).count).toBe(0);
  });

  it("extra filters must all hold and narrow every tab count", () => {
    const r = queryOverview(all, {
      ...base,
      tab: "draft",
      also: ["missing_content", "out_of_stock"],
    });
    const expected = all.filter(
      (x) => x.status === "draft" && x.missing_content && x.stock_state === "out",
    );
    expect(r.count).toBe(expected.length);
    expect(r.count).toBeGreaterThan(0);
    expect(r.counts.all).toBe(
      all.filter((x) => x.missing_content && x.stock_state === "out").length,
    );
  });

  it("search, tab and extra filters work together", () => {
    const r = queryOverview(all, {
      ...base,
      tab: "published",
      also: ["missing_content"],
      q: "sku-12",
    });
    const expected = all.filter(
      (x) =>
        x.status === "published" && x.missing_content && x.skus[0].toLowerCase().includes("sku-12"),
    );
    expect(r.products.map((x) => x.id)).toEqual(expected.slice(0, 50).map((x) => x.id));
    expect(r.count).toBe(expected.length);
  });

  // What keeps 1,200 rows fast is one pass over them. Counted in field reads, not in
  // milliseconds: a clock bound fails on a busy CI runner (issue 1676).
  it("reads each row a fixed number of times: twice the rows, about twice the work", () => {
    const fieldReads = (rows: typeof all) => {
      let reads = 0;
      const counted = rows.map(
        (row) => new Proxy(row, { get: (t, key, self) => (reads++, Reflect.get(t, key, self)) }),
      );
      queryOverview(counted, { ...base, tab: "published", also: ["missing_content"], q: "item" });
      return reads;
    };
    const once = fieldReads(all);
    expect(once).toBeGreaterThanOrEqual(N);
    // Exactly 2× today; under 3× leaves room for a sort (about 2.2×), a row-against-row pass is 4×.
    expect(fieldReads([...all, ...all])).toBeLessThan(3 * once);
  });
});

describe("what is easily forgotten (issue 2139)", () => {
  const gaps = { no_price: true, no_category: false, stock_not_counted: false };
  const row = (id: string, status: string) =>
    overviewRow(product({ id, status }), undefined, { gaps });
  const rows = [row("draft_1", "draft"), row("live_1", "published"), row("live_2", "published")];
  const ids = (tab: OverviewTab) =>
    queryOverview(rows, { tab, q: "", also: [], limit: 2, offset: 0, tabs: OVERVIEW_TABS });

  it("published products come first, the other tabs keep their order", () => {
    expect(ids("no_price").products.map((r) => r.id)).toEqual(["live_1", "live_2"]);
    expect(ids("all").products.map((r) => r.id)).toEqual(["draft_1", "live_1"]);
    expect(ids("all").counts).toMatchObject({ no_price: 3, no_category: 0 });
  });
});

describe("brand and category filters (issue 2302)", () => {
  // Cameras (pcat_cam) › Dome (pcat_dome); Recorders (pcat_nvr) on its own.
  const row = (id: string, status: string, brand_id: string | null, category_paths: string[]) =>
    overviewRow(
      product({ id, title: id, status, description: id === "d1" ? "" : "ok" }),
      undefined,
      {
        placement: { brand_id, brand_name: brand_id && `Brand ${brand_id}`, category_paths },
      },
    );
  const rows = [
    row("a1", "published", "brand_a", ["pcat_cam"]),
    row("a2", "draft", "brand_a", ["pcat_cam.pcat_dome"]),
    row("b1", "published", "brand_b", ["pcat_cam.pcat_dome", "pcat_nvr"]),
    row("d1", "published", null, []),
  ];
  const run = (over: Partial<Parameters<typeof queryOverview>[1]>) =>
    queryOverview(rows, {
      tab: "all",
      q: "",
      also: [],
      limit: 50,
      offset: 0,
      tabs: OVERVIEW_TABS,
      ...over,
    });
  const ids = (over: Partial<Parameters<typeof queryOverview>[1]>) =>
    run(over).products.map((r) => r.id);

  it("a brand shows only its products", () => {
    expect(ids({ brand: "brand_a" })).toEqual(["a1", "a2"]);
    expect(ids({ brand: "brand_none" })).toEqual([]);
  });

  it("a category includes its sub-categories by default; subcats off keeps only its own", () => {
    expect(ids({ category: "pcat_cam" })).toEqual(["a1", "a2", "b1"]);
    expect(ids({ category: "pcat_cam", subcats: false })).toEqual(["a1"]);
    expect(ids({ category: "pcat_dome" })).toEqual(["a2", "b1"]);
    expect(ids({ category: "pcat_nvr" })).toEqual(["b1"]);
  });

  it("works with the tab, search, extra filters, paging and narrows the counts", () => {
    const r = run({ brand: "brand_a", category: "pcat_cam", tab: "draft" });
    expect(r.products.map((x) => x.id)).toEqual(["a2"]);
    expect(r.count).toBe(1);
    expect(r.counts).toMatchObject({ all: 2, published: 1, draft: 1 });
    expect(ids({ category: "pcat_cam", q: "b1" })).toEqual(["b1"]);
    expect(ids({ category: "pcat_cam", also: ["published"] })).toEqual(["a1", "b1"]);
    const paged = run({ category: "pcat_cam", limit: 2, offset: 2 });
    expect(paged.products.map((x) => x.id)).toEqual(["b1"]);
    expect(paged.count).toBe(3);
  });

  it("search also matches the brand's name, word by word (issue 2339)", () => {
    // a1 and a2 are "Brand brand_a"; b1 is "Brand brand_b"; d1 has no brand.
    expect(ids({ q: "brand_a" })).toEqual(["a1", "a2"]);
    expect(ids({ q: "brand_b b1" })).toEqual(["b1"]);
    expect(ids({ q: "brand_b a1" })).toEqual([]);
    expect(ids({ q: "d1" })).toEqual(["d1"]);
  });

  it("a row without brand or category is in neither filter", () => {
    expect(rows[3]).toMatchObject({ brand_id: null, brand_name: null, category_paths: [] });
    expect(ids({ brand: "brand_a" })).not.toContain("d1");
    expect(ids({ category: "pcat_cam" })).not.toContain("d1");
  });
});

describe("cash price on the row (issue 2312)", () => {
  const prices = new Map([
    ["v1", 4500],
    ["v2", 5200],
    ["v3", 4500],
    ["v4", 9000],
  ]);
  const none = new Set<string>();

  it("one variant: its shop price", () => {
    expect(cashPrice(["v1"], prices, none)).toEqual({
      price: 4500,
      price_varies: false,
      call_for_price: false,
    });
  });

  it("several variants: the lowest, and whether they differ", () => {
    expect(cashPrice(["v2", "v1"], prices, none)).toEqual({
      price: 4500,
      price_varies: true,
      call_for_price: false,
    });
    expect(cashPrice(["v1", "v3"], prices, none).price_varies).toBe(false);
    // A variant without a price does not make the prices vary.
    expect(cashPrice(["v1", "v9"], prices, none)).toMatchObject({
      price: 4500,
      price_varies: false,
    });
  });

  it("call for price: no price shown; on only when every variant is", () => {
    expect(cashPrice(["v4"], prices, new Set(["v4"]))).toEqual({
      price: null,
      price_varies: false,
      call_for_price: true,
    });
    // The other variant's price is the one shown.
    expect(cashPrice(["v1", "v4"], prices, new Set(["v4"]))).toEqual({
      price: 4500,
      price_varies: false,
      call_for_price: false,
    });
    expect(cashPrice([], prices, none)).toEqual({
      price: null,
      price_varies: false,
      call_for_price: false,
    });
  });

  it("the row carries it, and a role without prices.view gets the row without it", () => {
    const stock = {
      stock_state: "in" as const,
      stock_total: 39,
      stock_by_location: [{ location_id: "sloc_1", name: "Agargaon", units: 8, sells: true }],
    };
    const row = overviewRow(product(), stock, { price: cashPrice(["v1"], prices, none) });
    expect(row).toMatchObject({
      price: 4500,
      price_varies: false,
      call_for_price: false,
      ...stock,
    });
    const stripped = withoutPrices(row);
    for (const f of PRICE_FIELDS) expect(stripped).not.toHaveProperty(f);
    expect(stripped).toMatchObject(stock);
    expect(row).toHaveProperty("price", 4500);
    // No stock given: no stock fields.
    expect(overviewRow(product())).not.toHaveProperty("stock_total");
  });
});

describe("variants with what customers pay (issue 2329)", () => {
  const paid = new Map([
    ["v1", 4000],
    ["v2", 6000],
    ["v3", 7000],
  ]);
  const variants = [
    { id: "v1", title: "4", sku: "E4" },
    { id: "v2", title: "8", sku: null },
    { id: "v3", title: "16", sku: "E16" },
    { id: "v4", title: "32", sku: "E32" },
  ];

  it("each variant: id, title, sku, paid and call for price; call for price shows no price", () => {
    const none = {
      shop_amount: null,
      region_amount: null,
      card_amount: null,
      price_updated_at: null,
    };
    expect(variantsPaid(variants, paid, new Set(["v3"]))).toEqual([
      { id: "v1", title: "4", sku: "E4", paid: 4000, call_for_price: false, ...none },
      { id: "v2", title: "8", sku: null, paid: 6000, call_for_price: false, ...none },
      { id: "v3", title: "16", sku: "E16", paid: null, call_for_price: true, ...none },
      { id: "v4", title: "32", sku: "E32", paid: null, call_for_price: false, ...none },
    ]);
    expect(variantsPaid(null, paid, new Set())).toEqual([]);
  });

  it("each variant also has its stored prices, card price and last change (issue 2385)", () => {
    const at = new Date("2027-01-01T04:00:00Z");
    const list = variantsPaid(
      variants.slice(0, 3),
      paid,
      new Set(["v3"]),
      new Map([
        ["v1", { shop: 5000, region: 4000, paid: 4000 }],
        ["v3", { shop: 7000, region: null, paid: 7000 }],
      ]),
      new Map([["v1", { card_amount: 4400, price_updated_at: at }]]),
    );
    expect(list).toEqual([
      expect.objectContaining({
        id: "v1",
        paid: 4000,
        shop_amount: 5000,
        region_amount: 4000,
        card_amount: 4400,
        price_updated_at: at,
      }),
      expect.objectContaining({ id: "v2", shop_amount: null, card_amount: null }),
      // Call for price: nothing to pay, the stored price is still shown as stored.
      expect.objectContaining({ id: "v3", paid: null, shop_amount: 7000, call_for_price: true }),
    ]);
  });

  it("no price: no variant, or one without a paid price that is not call for price", () => {
    const list = variantsPaid(variants, paid, new Set(["v3"]));
    expect(noPrice(list)).toBe(true); // v4
    expect(noPrice(list.slice(0, 3))).toBe(false); // v3 is call for price
    expect(noPrice([])).toBe(true);
  });

  it("only roles with prices.view get them, and only when asked for", () => {
    const list = variantsPaid(variants.slice(0, 1), paid, new Set());
    const row = overviewRow(product(), undefined, { variants: list });
    expect(row.variants).toEqual(list);
    expect(withoutVariants(row)).not.toHaveProperty("variants");
    expect(withoutPrices(row)).not.toHaveProperty("variants");
    expect(withoutVariants(row)).toEqual(overviewRow(product()));
    // Never the cost.
    expect(JSON.stringify(row)).not.toMatch(/cost|margin/);
  });
});
