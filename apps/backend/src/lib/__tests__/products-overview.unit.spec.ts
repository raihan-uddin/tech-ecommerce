import {
  inTab,
  matchesSearch,
  OVERVIEW_TABS,
  overviewRow,
  queryOverview,
  tabCounts,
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
  });

  it("without stock states the stock tabs hold nothing", () => {
    const row = overviewRow(product());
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
