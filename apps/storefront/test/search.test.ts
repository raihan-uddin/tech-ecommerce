import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STATE } from "../src/lib/catalog/listing.ts";
import { MAX_QUERY, parseQuery } from "../src/lib/search.ts";

describe("parseQuery", () => {
  it("trims, collapses spaces, takes the first value, caps the length", () => {
    expect(parseQuery("  dahua   2mp ")).toBe("dahua 2mp");
    expect(parseQuery(["a", "b"])).toBe("a");
    expect(parseQuery(undefined)).toBe("");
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
