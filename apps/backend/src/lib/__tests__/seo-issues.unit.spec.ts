import {
  applyStockClock,
  assessSeoIssues,
  asDay,
  daysBefore,
  emptySnapshot,
  pageIssues,
  readAllPages,
  snapshotFrom,
  withIssuesLock,
  wordCount,
  type CatalogueBrand,
  type CatalogueCategory,
  type CatalogueProduct,
} from "../seo-issues";

const TODAY = "2026-12-18";
const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");

const product = (over: Partial<CatalogueProduct> = {}): CatalogueProduct => ({
  id: "p1",
  title: "Dome",
  description: words(80),
  status: "published",
  thumbnail: "https://cdn.example/a.jpg",
  metadata: { seo_description: "Own description for search." },
  images: [{ metadata: { alt: "Dome camera" } }],
  categories: [],
  variants: [{ manage_inventory: false }],
  ...over,
});

const assess = (
  products: CatalogueProduct[],
  extra: Partial<Parameters<typeof assessSeoIssues>[0]> = {},
) =>
  assessSeoIssues({
    products,
    categories: [],
    brands: [],
    stock: {},
    today: TODAY,
    ...extra,
  });

const types = (rows: { type: string }[]) => rows.map((row) => row.type);

describe("SEO issues report (issue 529)", () => {
  it("counts calendar days in UTC so Dhaka dates do not shift", () => {
    expect(daysBefore("2026-10-19", TODAY)).toBe(60);
    expect(daysBefore("2026-10-20", TODAY)).toBe(59);
    expect(asDay("2026-02-31")).toBeNull();
    expect(asDay("2026-10-19")).toBe("2026-10-19");
    expect(wordCount(`  ${words(60)}  `)).toBe(60);
    expect(wordCount("")).toBe(0);
    expect(wordCount(null)).toBe(0);
  });

  it("a healthy published product is not an issue", () => {
    const { rows, clock } = assess([product()]);
    expect(rows).toEqual([]);
    expect(clock).toEqual({ set: [], clear: [] });
  });

  it("flags a published product, category or brand with no English meta description", () => {
    const categories: CatalogueCategory[] = [
      { id: "c-open", name: "Dome cameras", is_active: true, is_internal: false },
      {
        id: "c-written",
        name: "Written",
        is_active: true,
        metadata: { seo_description: "Own category text." },
      },
      { id: "c-off", name: "Hidden", is_active: false, is_internal: false },
      { id: "c-internal", name: "Internal", is_active: true, is_internal: true },
    ];
    const brands: CatalogueBrand[] = [
      { id: "b/1", name: "Acme", is_active: true },
      { id: "b-off", name: "Quiet", is_active: false },
      { id: "b-written", name: "Written", is_active: true, content: { seo_description: "Own." } },
    ];
    const { rows } = assess(
      [
        product({ id: "plain", title: "Plain", metadata: {} }),
        product({ id: "bn-only", title: "Bangla only", metadata: { seo_description_bn: "বাংলা" } }),
        product({ id: "draft", title: "Draft", status: "draft", metadata: {} }),
      ],
      { categories, brands },
    );
    const meta = rows.filter((row) => row.type === "missing_meta");
    expect(meta.map((row) => row.id).sort()).toEqual(["b/1", "bn-only", "c-open", "plain"]);
    expect(meta.every((row) => row.detail === "template" && row.impact === "medium")).toBe(true);
    expect(meta.find((row) => row.id === "c-open")?.edit_path).toBe("/categories/c-open");
    expect(meta.find((row) => row.id === "b/1")?.edit_path).toBe("/brands?text=b%2F1");
    expect(meta.find((row) => row.id === "plain")?.edit_path).toBe("/products/plain");
  });

  it("groups duplicate English titles, case-insensitively, and lets seo_title win", () => {
    const { rows } = assess([
      product({ id: "a", title: "Dome Camera" }),
      product({ id: "b", title: "dome camera" }),
      product({
        id: "c",
        title: "Other",
        metadata: { seo_description: "Own.", seo_title: "Shared" },
      }),
      product({ id: "d", title: "Shared" }),
      product({ id: "e", title: "Shared", status: "draft" }),
      product({ id: "f", title: "   ", metadata: { seo_description: "Own.", seo_title: "  " } }),
    ]);
    const dupes = rows.filter((row) => row.type === "duplicate_title");
    expect(dupes.map((row) => row.id).sort()).toEqual(["a", "b", "c", "d"]);
    expect(dupes.find((row) => row.id === "c")?.detail).toBe("Shared");
    expect(dupes.every((row) => row.impact === "high")).toBe(true);
  });

  it("flags a featured intro under 60 words, and a saved alt that is empty", () => {
    const { rows } = assess([
      product({
        id: "short",
        title: "Short",
        description: words(59),
        metadata: { seo_description: "Own.", featured: true },
      }),
      product({
        id: "enough",
        title: "Enough",
        description: words(60),
        metadata: { seo_description: "Own.", featured: true },
      }),
      product({
        id: "blank",
        title: "Blank",
        description: null,
        metadata: { seo_description: "Own.", featured: true },
      }),
      product({
        id: "draft-featured",
        title: "Draft featured",
        status: "draft",
        description: "Short",
        metadata: { seo_description: "Own.", featured: true },
      }),
      product({
        id: "no-alt",
        title: "No alt",
        images: [{ metadata: { alt: "" } }, { metadata: { alt: "Ok" } }],
      }),
      product({
        id: "localized",
        title: "Localized",
        images: [{ metadata: { alt: { en: "Dome" } } }],
      }),
      product({
        id: "empty-localized",
        title: "Empty localized",
        images: [{ metadata: { alt: { en: " ", bn: "" } } }],
      }),
      product({ id: "no-photos", title: "No photos", images: [] }),
    ]);
    expect(rows.find((row) => row.id === "short")).toMatchObject({
      type: "featured_intro",
      detail: "59",
      impact: "high",
    });
    expect(rows.find((row) => row.id === "blank")).toMatchObject({
      type: "featured_intro",
      detail: "0",
    });
    expect(rows.some((row) => row.id === "enough" || row.id === "draft-featured")).toBe(false);
    expect(rows.find((row) => row.id === "no-alt")).toMatchObject({
      type: "missing_alt",
      impact: "low",
      detail: "1",
    });
    expect(rows.find((row) => row.id === "empty-localized")?.detail).toBe("1");
    expect(rows.some((row) => row.id === "localized" || row.id === "no-photos")).toBe(false);
  });

  it("flags a discontinued product only when it is published and has no successor", () => {
    const { rows } = assess([
      product({
        id: "gone",
        title: "Gone",
        metadata: { seo_description: "Own.", manufacturer_discontinued: true },
      }),
      product({
        id: "replaced",
        title: "Replaced",
        metadata: {
          seo_description: "Own.",
          manufacturer_discontinued: true,
          successor_id: " gone ",
        },
      }),
      product({
        id: "blank-successor",
        title: "Blank successor",
        metadata: { seo_description: "Own.", manufacturer_discontinued: true, successor_id: "  " },
      }),
      product({
        id: "draft-gone",
        title: "Draft gone",
        status: "draft",
        metadata: { seo_description: "Own.", manufacturer_discontinued: true },
      }),
    ]);
    expect(rows.map((row) => row.id).sort()).toEqual(["blank-successor", "gone"]);
    expect(rows.every((row) => row.type === "discontinued" && row.impact === "high")).toBe(true);
  });

  it("calls it a mistaken noindex only when the sole reason is staff", () => {
    const { rows } = assess([
      product({
        id: "staff",
        title: "Staff",
        metadata: { seo_description: "Own.", seo_noindex: true },
      }),
      product({
        id: "recovered-photo",
        title: "Recovered",
        metadata: { seo_description: "Own.", seo_noindex: true, seo_noindex_auto: ["no_photo"] },
      }),
      product({
        id: "no-photo",
        title: "No photo",
        thumbnail: null,
        metadata: { seo_description: "Own.", seo_noindex: true },
      }),
      product({
        id: "copy",
        title: "Copy",
        metadata: {
          seo_description: "Own.",
          seo_noindex: true,
          seo_noindex_auto: ["unapproved_copy"],
        },
      }),
      product({
        id: "draft",
        title: "Draft",
        status: "draft",
        metadata: { seo_description: "Own.", seo_noindex: true },
      }),
    ]);
    expect(rows.map((row) => row.id).sort()).toEqual(["recovered-photo", "staff"]);
    expect(rows.every((row) => row.type === "mistaken_noindex")).toBe(true);
  });

  it("counts out of stock only after 60 tracked days, and plans the clock", () => {
    const old = product({
      id: "old",
      title: "Old",
      metadata: { seo_description: "Own.", out_of_stock_since: "2026-10-19" },
      variants: [{ manage_inventory: true }],
      categories: [{ id: "cat-1", name: "Dome cameras" }],
    });
    const almost = product({
      id: "almost",
      title: "Almost",
      metadata: { seo_description: "Own.", out_of_stock_since: "2026-10-20" },
      variants: [{ manage_inventory: true }],
    });
    const fresh = product({
      id: "fresh",
      title: "Fresh",
      metadata: { seo_description: "Own." },
      variants: [{ manage_inventory: true }],
    });
    const garbage = product({
      id: "garbage",
      title: "Garbage",
      metadata: { seo_description: "Own.", out_of_stock_since: "2026-02-31" },
      variants: [{ manage_inventory: true }],
    });
    const back = product({
      id: "back",
      title: "Back",
      metadata: { seo_description: "Own.", out_of_stock_since: "2020-01-01" },
      variants: [{ manage_inventory: true }],
    });
    const low = product({
      id: "low",
      title: "Low",
      metadata: { seo_description: "Own.", out_of_stock_since: "2020-01-01" },
      variants: [{ manage_inventory: true }],
    });
    const untracked = product({
      id: "untracked",
      title: "Untracked",
      metadata: { seo_description: "Own.", out_of_stock_since: "2020-01-01" },
      variants: [{ manage_inventory: false }],
    });
    const mixed = product({
      id: "mixed",
      title: "Mixed",
      metadata: { seo_description: "Own.", out_of_stock_since: "2020-01-01" },
      variants: [{ manage_inventory: true }, { manage_inventory: false }],
    });
    const noVariant = product({
      id: "bare",
      title: "Bare",
      metadata: { seo_description: "Own.", out_of_stock_since: "2020-01-01" },
      variants: [],
    });
    const { rows, clock } = assess(
      [old, almost, fresh, garbage, back, low, untracked, mixed, noVariant],
      {
        stock: {
          old: "out",
          almost: "out",
          fresh: "out",
          garbage: "out",
          back: "in",
          low: "low",
          untracked: "out",
          mixed: "out",
        },
      },
    );
    const oos = rows.filter((row) => row.type === "out_of_stock");
    expect(oos.map((row) => row.id)).toEqual(["old"]);
    expect(oos[0]).toMatchObject({
      detail: "2026-10-19",
      impact: "medium",
      edit_path: "/products/old",
      alt_path: "/categories/cat-1",
      alt_label: "Dome cameras",
    });
    expect(clock.set).toEqual(["fresh", "garbage"]);
    expect(clock.clear).toEqual(["back", "low"]);
  });

  it("leaves a tracked product alone when its stock state was not loaded", () => {
    const { rows, clock } = assess(
      [
        product({
          id: "unknown",
          metadata: { seo_description: "Own.", out_of_stock_since: "2020-01-01" },
          variants: [{ manage_inventory: true }],
        }),
      ],
      { stock: {} },
    );
    expect(rows).toEqual([]);
    expect(clock).toEqual({ set: [], clear: [] });
  });

  it("sorts by impact, then type, then label", () => {
    const { rows } = assess(
      [
        product({
          id: "gone",
          title: "Alpha",
          metadata: { seo_description: "Own.", manufacturer_discontinued: true },
        }),
        product({ id: "dup-b", title: "Same" }),
        product({ id: "dup-a", title: "Same" }),
        product({
          id: "featured",
          title: "Featured",
          description: "Short",
          metadata: { seo_description: "Own.", featured: true },
        }),
        product({
          id: "hidden",
          title: "Hidden",
          metadata: { seo_description: "Own.", seo_noindex: true },
        }),
        product({ id: "plain", title: "Plain", metadata: {} }),
        product({
          id: "old",
          title: "Old",
          metadata: { seo_description: "Own.", out_of_stock_since: "2020-01-01" },
          variants: [{ manage_inventory: true }],
        }),
        product({ id: "photo", title: "Photo", images: [{ metadata: {} }] }),
      ],
      { stock: { old: "out" } },
    );
    expect(types(rows)).toEqual([
      "discontinued",
      "duplicate_title",
      "duplicate_title",
      "featured_intro",
      "mistaken_noindex",
      "missing_meta",
      "out_of_stock",
      "missing_alt",
    ]);
    expect(rows.filter((row) => row.type === "duplicate_title").map((row) => row.id)).toEqual([
      "dup-a",
      "dup-b",
    ]);
  });

  it("pages a filtered list without changing the unfiltered counts", () => {
    const { rows } = assess([
      product({ id: "plain", title: "Plain", metadata: {} }),
      product({ id: "photo", title: "Photo", images: [{ metadata: { alt: "" } }] }),
    ]);
    const snapshot = {
      ...emptySnapshot(),
      rows,
      total: rows.length,
      counts: { ...emptySnapshot().counts, missing_meta: 1, missing_alt: 1 },
      generated_at: "2026-12-18T00:00:00.000Z",
      complete: true,
      last_outcome: "success" as const,
    };
    const page = pageIssues(snapshot, { type: "missing_alt", limit: 50, offset: 0 });
    expect(page.count).toBe(1);
    expect(page.rows.map((row) => row.id)).toEqual(["photo"]);
    expect(page.total).toBe(2);
    expect(page.counts.missing_meta).toBe(1);
    expect(pageIssues(snapshot, { limit: 1, offset: 1 }).rows).toHaveLength(1);
  });

  it("reads an empty or damaged snapshot as never run", () => {
    expect(emptySnapshot().last_outcome).toBe("never");
    expect(snapshotFrom(null).rows).toEqual([]);
    const parsed = snapshotFrom({
      generated_at: "2026-12-18T00:00:00.000Z",
      complete: true,
      last_outcome: "success",
      last_run_at: "2026-12-18T00:00:00.000Z",
      rows: [
        {
          type: "missing_alt",
          entity: "product",
          id: "p",
          label: "Photo",
          edit_path: "/products/p",
          detail: "2",
        },
        { type: "nope" },
      ],
    });
    expect(parsed.total).toBe(1);
    expect(parsed.counts.missing_alt).toBe(1);
    expect(parsed.rows[0]?.impact).toBe("low");
  });

  it("stops a paged read that runs out of time or repeats a page", async () => {
    let time = 0;
    const clock = { pageSize: 2, budgetMs: 5, started: 0, now: () => time };
    const budgeted = await readAllPages(async () => {
      time += 10;
      return [{ id: "a" }, { id: "b" }];
    }, clock);
    expect(budgeted.complete).toBe(false);
    expect(budgeted.rows).toHaveLength(2);

    let calls = 0;
    const repeated = await readAllPages(
      async () => {
        calls += 1;
        return [{ id: "a" }, { id: "b" }];
      },
      { pageSize: 2, budgetMs: 1_000, started: 0, now: () => 0 },
    );
    expect(repeated.complete).toBe(false);
    expect(calls).toBe(2);

    const done = await readAllPages(async (skip) => (skip === 0 ? [1, 2] : [3]), {
      pageSize: 2,
      budgetMs: 1_000,
      started: 0,
      now: () => 0,
    });
    expect(done).toEqual({ rows: [1, 2, 3], complete: true });
  });

  it("writes the clock in chunks without touching updated_at", async () => {
    const calls: { sql: string; bindings: readonly unknown[] }[] = [];
    await applyStockClock(
      {
        raw: async (sql, bindings) => {
          calls.push({ sql, bindings: bindings ?? [] });
        },
      },
      { set: ["p'1", "p2"], clear: ["p3"] },
      TODAY,
      1,
    );
    expect(calls).toHaveLength(3);
    expect(calls[0]?.sql).not.toMatch(/updated_at|::/);
    expect(calls[0]?.sql).toContain("jsonb_build_object('out_of_stock_since', CAST(? AS text))");
    expect(calls[0]?.bindings).toEqual([TODAY, "p'1"]);
    expect(calls[1]?.bindings).toEqual([TODAY, "p2"]);
    expect(calls[2]?.sql).toContain("metadata - 'out_of_stock_since'");
    expect(calls[2]?.sql).not.toContain("updated_at");
    expect(calls[2]?.bindings).toEqual(["p3"]);
    await applyStockClock(
      {
        raw: async () => {
          throw new Error("should not run");
        },
      },
      { set: [], clear: [] },
      TODAY,
    );
  });

  it("runs one report at a time", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = withIssuesLock(async () => {
      await gate;
      return 1;
    });
    expect(await withIssuesLock(async () => 2)).toBeNull();
    release();
    expect(await first).toBe(1);
    expect(await withIssuesLock(async () => 3)).toBe(3);
  });

  it("refuses a day that is not a calendar day", () => {
    expect(() => assess([product()], { today: "yesterday" })).toThrow(/YYYY-MM-DD/);
  });
});
