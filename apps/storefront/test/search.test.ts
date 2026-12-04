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
