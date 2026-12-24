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
    await searchProducts("ডাহুয়া 4 মেগাপিক্সেল ডোম", DEFAULT_STATE, filters);
    const asked = bodies[0]!.queries.map((q) => q.q);
    expect(asked.length).toBeGreaterThan(1);
    expect(new Set(asked)).toEqual(new Set(["ডাহুয়া ৪ মেগাপিক্সেল ডোম"]));
    expect(byText.mock.calls[0]![0]).toBe("ডাহুয়া 4 মেগাপিক্সেল ডোম");
    await searchProducts("8 port switch", DEFAULT_STATE);
    expect(bodies[1]!.queries[0]!.q).toBe("8 port switch");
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
