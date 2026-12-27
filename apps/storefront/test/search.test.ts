import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STATE } from "../src/lib/catalog/listing.ts";
import { MAX_QUERY, parseQuery } from "../src/lib/search.ts";

describe("parseQuery", () => {
  it("trims, collapses spaces, takes the first value, caps the length", () => {
    expect(parseQuery("  dahua   2mp ")).toBe("dahua 2mp");
    expect(parseQuery(["a", "b"])).toBe("a");
    expect(parseQuery(undefined)).toBe("");
    expect(parseQuery("\u0995\u09c7\u09be\u09a1")).toBe("\u0995\u09cb\u09a1"); // composed (issue 1714)
    expect(parseQuery("x".repeat(300))).toHaveLength(MAX_QUERY);
  });
});

// Issue 843: local demos share one Meilisearch, so each reads its own index.
describe("index name (MEILISEARCH_INDEX)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function queriedIndex(index?: string) {
    vi.stubEnv("MEILISEARCH_HOST", "http://meili.test:7700");
    vi.stubEnv("MEILISEARCH_SEARCH_KEY", "search-only-key");
    if (index) vi.stubEnv("MEILISEARCH_INDEX", index);
    const fetchMock = vi.fn(async (url: string, init: { body: string }) => {
      void url;
      void init;
      return new Response(JSON.stringify({ results: [{ hits: [], totalHits: 0, totalPages: 0 }] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { searchProducts } = await import("../src/lib/search.ts");
    expect((await searchProducts("cable", DEFAULT_STATE)).indexed).toBe(true);
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body) as {
      queries: { indexUid: string }[];
    };
    return body.queries.map((q) => q.indexUid);
  }

  it("defaults to products", async () => {
    expect(await queriedIndex()).toEqual(["products"]);
  });

  it("reads the configured index", async () => {
    expect(await queriedIndex("demo_demo_store")).toEqual(["demo_demo_store"]);
  });
});

// Issue 1714: the results page and the suggestions both search through searchProducts.
describe("a Bangla query with a number", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.doUnmock("../src/lib/data/products.ts");
    vi.resetModules();
  });

  it("asks the index in Bangla digits, every facet query too; the Store API as typed", async () => {
    vi.stubEnv("MEILISEARCH_HOST", "http://meili.test:7700");
    vi.stubEnv("MEILISEARCH_SEARCH_KEY", "search-only-key");
    const bodies: { queries: { q: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        bodies.push(JSON.parse(init.body) as (typeof bodies)[number]);
        return new Response("down", { status: 503 }); // so the fallback answers
      }),
    );
    const byText = vi.fn();
    byText.mockResolvedValue([]);
    vi.doMock("../src/lib/data/products.ts", () => ({
      searchProductsByText: byText,
      listProducts: vi.fn(),
    }));
    const { searchProducts } = await import("../src/lib/search.ts");
    const filters = { brands: ["dahua"], attrs: {} };
    const result = await searchProducts("ডাহুয়া 4 মেগাপিক্সেল ডোম", DEFAULT_STATE, filters);
    expect(result).toMatchObject({ indexed: false, indexDown: true }); // issue 1996
    const asked = bodies[0]!.queries.map((q) => q.q);
    expect(asked.length).toBeGreaterThan(1);
    expect(new Set(asked)).toEqual(new Set(["ডাহুয়া ৪ মেগাপিক্সেল ডোম"]));
    expect(byText.mock.calls[0]![0]).toBe("ডাহুয়া 4 মেগাপিক্সেল ডোম");
    expect(bodies).toHaveLength(1); // a failed index is not asked again
    await searchProducts("8 port switch", DEFAULT_STATE);
    expect(bodies[1]!.queries[0]!.q).toBe("8 port switch");
  });

  it("a shop without an index is not one whose index is away (issue 1996)", async () => {
    vi.stubEnv("MEILISEARCH_HOST", "");
    vi.doMock("../src/lib/data/products.ts", () => ({
      searchProductsByText: async () => [],
      listProducts: vi.fn(),
    }));
    const { searchProducts } = await import("../src/lib/search.ts");
    expect((await searchProducts("cable", DEFAULT_STATE)).indexDown).toBe(false);
  });

  // An index that answers `totals[q]` products; returns the queries it was asked.
  async function asked(q: string, totals: Record<string, number>) {
    vi.stubEnv("MEILISEARCH_HOST", "http://meili.test:7700");
    vi.stubEnv("MEILISEARCH_SEARCH_KEY", "search-only-key");
    const queries: string[] = [];
    const signals = new Set<unknown>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string; cache: string; signal: AbortSignal }) => {
        const body = JSON.parse(init.body) as {
          queries: { q: string; matchingStrategy?: string }[];
        };
        // "~": the last try, with the least known word left out (issue 2104).
        const sent =
          (body.queries[0]!.matchingStrategy === "frequency" ? "~" : "") + body.queries[0]!.q;
        expect(new Set(body.queries.map((x) => x.matchingStrategy)).size).toBe(1);
        expect(init.cache).toBe("no-store");
        queries.push(sent);
        signals.add(init.signal);
        const total = totals[sent] ?? 0;
        return Response.json({
          results: body.queries.map(() => ({ hits: [], totalHits: total, totalPages: 1 })),
        });
      }),
    );
    const { searchProducts } = await import("../src/lib/search.ts");
    const result = await searchProducts(q, DEFAULT_STATE);
    expect(result.indexed).toBe(true);
    expect(signals.size).toBe(1); // one time limit for both requests
    return { queries, total: result.total };
  }

  it("asks once more as typed when nothing is found (an index from before the synonyms)", async () => {
    for (const [typed, folded, total] of [
      ["4 চ্যানেল DVR", "৪ চ্যানেল DVR", 81],
      ["8 পোর্ট সুইচ", "৮ পোর্ট সুইচ", 82],
      ["256 জিবি", "২৫৬ জিবি", 4],
    ] as const) {
      expect(await asked(typed, { [typed]: total })).toEqual({ queries: [folded, typed], total });
      // Re-indexed: the first answer is enough.
      expect(await asked(typed, { [folded]: total })).toEqual({ queries: [folded], total });
    }
  });

  it("asks once when the query is the same either way", async () => {
    for (const q of ["8 port switch", "ক্যামেরা", "2 TB হার্ডডিস্ক", "4 MP ক্যামেরা"]) {
      expect(await asked(q, { [q]: 3 })).toEqual({ queries: [q], total: 3 });
    }
  });

  it("several words that find nothing are asked once more without the least known word (issue 2104)", async () => {
    expect(await asked("অজানা ক্যামেরা", { "~অজানা ক্যামেরা": 12 })).toEqual({
      queries: ["অজানা ক্যামেরা", "~অজানা ক্যামেরা"],
      total: 12,
    });
    expect((await asked("xyzzy camera", {})).queries).toEqual(["xyzzy camera", "~xyzzy camera"]);
    // In Bangla digits, then as typed, then the Bangla digits again without a word: never more.
    expect((await asked("4 চ্যানেল কিছু", {})).queries).toEqual([
      "৪ চ্যানেল কিছু",
      "4 চ্যানেল কিছু",
      "~৪ চ্যানেল কিছু",
    ]);
    // One word has nothing to leave out.
    for (const q of ["xyzzy", "অজানা"]) expect((await asked(q, {})).queries).toEqual([q]);
  });
});

// Issue 1582: the home page read a full product list per category for one photo and one price.
describe("indexHeroPicks", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  async function picks(answer: () => Response, handles: string[]) {
    vi.stubEnv("MEILISEARCH_HOST", "http://meili.test:7700");
    vi.stubEnv("MEILISEARCH_SEARCH_KEY", "search-only-key");
    const fetchMock = vi.fn(async () => answer());
    vi.stubGlobal("fetch", fetchMock);
    const { indexHeroPicks } = await import("../src/lib/search.ts");
    return { fetchMock, result: await indexHeroPicks(handles) };
  }

  it("asks once for all categories and gives each its own pick", async () => {
    const hits = (...h: object[]) => ({ hits: h });
    const { fetchMock, result } = await picks(
      () =>
        Response.json({
          results: [
            hits({ price: 900, thumbnail: "/a.webp" }),
            hits({ thumbnail: "/a2.webp" }),
            hits({ price: 500, thumbnail: null }),
            hits({ thumbnail: "/b.webp" }),
          ],
        }),
      ["a", "b"],
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual(
      new Map([
        ["a", { from: 900, photo: "/a.webp" }],
        ["b", { from: 500, photo: "/b.webp" }],
      ]),
    );
  });

  it("leaves out a category the index has nothing of; an empty index gives no picks", async () => {
    const none = { hits: [] };
    const one = { hits: [{ price: 900, thumbnail: "/a.webp" }] };
    const { result } = await picks(
      () => Response.json({ results: [one, one, none, none] }),
      ["a", "b"],
    );
    expect([...result!.keys()]).toEqual(["a"]);
  });

  it("ten products without a photo before the one that has it: a pick without a photo", async () => {
    const hits = Array.from({ length: 10 }, () => ({ price: 900, thumbnail: null }));
    const { result } = await picks(() => Response.json({ results: [{ hits }, { hits }] }), ["a"]);
    expect(result!.get("a")).toEqual({ from: 900, photo: null });
  });

  it("null when the index fails, so the page scans the Store API", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = await picks(() => new Response("down", { status: 503 }), ["a"]);
    expect(result).toBeNull();
  });
});

// Issue 1306: pages of 200 full products are over the data cache's 2 MB limit, so the price list
// read the whole category from the backend on every render. The pages are read past the data
// cache and only the slim cards are cached, under `listing`.
describe("listCategoryCards", () => {
  afterEach(() => {
    vi.doUnmock("next/cache");
    vi.doUnmock("../src/lib/data/products.ts");
    vi.resetModules();
  });

  it("caches the cards under listing and reads the pages uncached", async () => {
    const cached: { keys?: string[]; options?: { tags?: string[] } }[] = [];
    vi.doMock("next/cache", () => ({
      unstable_cache: (fn: unknown, keys?: string[], options?: { tags?: string[] }) => {
        cached.push({ keys, options });
        return fn;
      },
    }));
    const listProducts = vi.fn(async (input: { offset?: number }) => ({
      products: input.offset
        ? []
        : [{ id: "p1", handle: "cam", title: "Cam", brand: { handle: "dahua" }, variants: [] }],
      count: 1,
    }));
    vi.doMock("../src/lib/data/products.ts", () => ({
      listProducts,
      searchProductsByText: vi.fn(),
    }));
    const { listCategoryCards } = await import("../src/lib/search.ts");
    const cards = await listCategoryCards(["pcat_1"]);
    expect(cards.map((c) => [c.card.path, c.brand])).toEqual([["/cam", "dahua"]]);
    expect(listProducts).toHaveBeenCalledWith(
      expect.objectContaining({ categoryIds: ["pcat_1"], noStore: true, withBrand: true }),
    );
    expect(cached).toContainEqual({
      keys: ["category-cards"],
      options: expect.objectContaining({ tags: ["listing"] }),
    });
  });
});
