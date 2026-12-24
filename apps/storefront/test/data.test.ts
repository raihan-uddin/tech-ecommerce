// Data layer against a mocked Medusa JS SDK (no backend needed).
import { FetchError } from "@medusajs/js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
vi.mock("../src/lib/medusa.ts", () => ({ medusa: () => ({ client: { fetch: fetchMock } }) }));

process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";

const { storeGet, MedusaUnavailableError } = await import("../src/lib/data/store.ts");
const { forgetLastGood } = await import("../src/lib/data/last-good.ts");
const { getRegion } = await import("../src/lib/data/regions.ts");
const { getProduct, getSuccessorPaths, listProducts, searchProductsByText } =
  await import("../src/lib/data/products.ts");
const { getCategory } = await import("../src/lib/data/categories.ts");

const bd = { id: "reg_bd", currency_code: "bdt", countries: [{ iso_2: "bd" }] };
const other = { id: "reg_eu", currency_code: "eur", countries: [{ iso_2: "de" }] };

/** Route the mocked fetch by path. */
function respond(routes: Record<string, unknown>) {
  fetchMock.mockImplementation(async (path: string) => {
    if (path in routes) return routes[path];
    throw new FetchError("Not Found", "Not Found", 404);
  });
}

// Braces matter: a function returned from beforeEach is run as a teardown.
beforeEach(() => {
  forgetLastGood();
  fetchMock.mockReset();
});

describe("storeGet", () => {
  it("caches with the given tags through the SDK", async () => {
    fetchMock.mockResolvedValue({ ok: 1 });
    await storeGet("/store/x", { query: { a: 1 }, tags: ["listing"] });
    expect(fetchMock).toHaveBeenCalledWith("/store/x", {
      method: "GET",
      query: { a: 1 },
      cache: "force-cache",
      next: { tags: ["listing"], revalidate: 600 },
    });
  });

  it("noStore: no data-cache entry and no tags (free-text search)", async () => {
    fetchMock.mockResolvedValue({ ok: 1 });
    await storeGet("/store/x", { query: { q: "dahua" }, noStore: true });
    expect(fetchMock).toHaveBeenCalledWith("/store/x", {
      method: "GET",
      query: { q: "dahua" },
      cache: "no-store",
    });
  });

  it("search by text is never cached, whatever the query", async () => {
    respond({ "/store/regions": { regions: [bd] }, "/store/products": { products: [] } });
    await searchProductsByText("random-q-123", 200);
    const [, init] = fetchMock.mock.calls.find(([path]) => path === "/store/products")!;
    expect(init).toMatchObject({ cache: "no-store", query: { q: "random-q-123", limit: 200 } });
    expect(init).not.toHaveProperty("next");
  });

  it("maps 404 to null", async () => {
    fetchMock.mockRejectedValue(new FetchError("Not Found", "Not Found", 404));
    await expect(storeGet("/store/x", { tags: [] })).resolves.toBeNull();
  });

  it("maps 5xx and network failures to MedusaUnavailableError", async () => {
    fetchMock.mockRejectedValueOnce(new FetchError("Bad Gateway", "Bad Gateway", 502));
    await expect(storeGet("/store/x", { tags: [] })).rejects.toBeInstanceOf(MedusaUnavailableError);
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(storeGet("/store/x", { tags: [] })).rejects.toBeInstanceOf(MedusaUnavailableError);
    fetchMock.mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));
    await expect(storeGet("/store/x", { tags: [] })).rejects.toBeInstanceOf(MedusaUnavailableError);
  });

  it("timeoutMs: the request carries a timeout signal (issue 1482)", async () => {
    fetchMock.mockResolvedValue({ ok: 1 });
    await storeGet("/store/x", { tags: ["listing"], timeoutMs: 50 });
    const [, init] = fetchMock.mock.calls[0]!;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init).toMatchObject({ cache: "force-cache" });
  });

  it("a product lookup is cached by tag, or uncached for a likely 404; both time out", async () => {
    respond({ "/store/regions": { regions: [bd] }, "/store/products": { products: [] } });
    await getProduct("made-up-path", [], { cached: false });
    await getProduct("real-product");
    const [uncached, cached] = fetchMock.mock.calls
      .filter(([path]) => path === "/store/products")
      .map(([, init]) => init);
    expect(uncached).toMatchObject({ cache: "no-store", query: { handle: "made-up-path" } });
    expect(uncached).not.toHaveProperty("next");
    expect(cached).toMatchObject({
      cache: "force-cache",
      next: { tags: ["product:real-product"] },
    });
    expect(uncached.signal).toBeInstanceOf(AbortSignal);
    expect(cached.signal).toBeInstanceOf(AbortSignal);
  });

  it("rethrows other client errors (our bug, not an outage)", async () => {
    const err = new FetchError("Bad Request", "Bad Request", 400);
    fetchMock.mockRejectedValue(err);
    await expect(storeGet("/store/x", { tags: [] })).rejects.toBe(err);
  });
});

describe("getRegion", () => {
  it("picks the BD region with BDT", async () => {
    respond({ "/store/regions": { regions: [other, bd] } });
    await expect(getRegion()).resolves.toMatchObject({ id: "reg_bd" });
  });

  it("fails clearly when the backend has no BD/BDT region", async () => {
    respond({ "/store/regions": { regions: [other] } });
    await expect(getRegion()).rejects.toThrow(/bd.*bdt/);
  });
});

describe("products and categories", () => {
  it("lists products in the BD region, tagged listing", async () => {
    respond({
      "/store/regions": { regions: [bd] },
      "/store/products": { products: [{ id: "p1" }], count: 1 },
    });
    await expect(listProducts({ limit: 5 })).resolves.toEqual({
      products: [{ id: "p1" }],
      count: 1,
      total: 1,
    });
    const [, init] = fetchMock.mock.calls.find(([p]) => p === "/store/products")!;
    expect(init.query).toMatchObject({ region_id: "reg_bd", limit: 5 });
    expect(init.next.tags).toEqual(["listing"]);
  });

  it("drops a redirected product from the page and its count, not from the paging total (issue 1316)", async () => {
    const redirected = {
      id: "old",
      metadata: {
        manufacturer_discontinued: true,
        redirect_to_successor: true,
        successor_id: "p1",
      },
    };
    respond({
      "/store/regions": { regions: [bd] },
      "/store/products": { products: [redirected, { id: "p1" }], count: 3 },
    });
    // A third product is on the next page: `limit >= count` would stop here, `limit >= total` not.
    await expect(listProducts({ limit: 2 })).resolves.toEqual({
      products: [{ id: "p1" }],
      count: 2,
      total: 3,
    });
  });

  it("gets one product by handle, tagged product:<handle>", async () => {
    respond({
      "/store/regions": { regions: [bd] },
      "/store/products": { products: [{ id: "p1", handle: "cam" }], count: 1 },
    });
    await expect(getProduct("cam")).resolves.toMatchObject({ handle: "cam" });
    const [, init] = fetchMock.mock.calls.find(([p]) => p === "/store/products")!;
    expect(init.query).toMatchObject({ handle: "cam" });
    expect(init.next.tags).toEqual(["product:cam"]);
  });

  it("returns null for an unknown product or category (pages call notFound())", async () => {
    respond({
      "/store/regions": { regions: [bd] },
      "/store/products": { products: [], count: 0 },
      "/store/product-categories": { product_categories: [] },
    });
    await expect(getProduct("nope")).resolves.toBeNull();
    await expect(getCategory("nope")).resolves.toBeNull();
  });
});

describe("configuration", () => {
  it("treats a missing publishable key as unavailable", async () => {
    vi.resetModules();
    const saved = process.env.MEDUSA_PUBLISHABLE_KEY;
    delete process.env.MEDUSA_PUBLISHABLE_KEY;
    const fresh = await import("../src/lib/data/store.ts");
    await expect(fresh.storeGet("/store/x", { tags: [] })).rejects.toThrow(/PUBLISHABLE_KEY/);
    process.env.MEDUSA_PUBLISHABLE_KEY = saved;
  });
});

// Issue 179 (S-01 235:9416): the cards of discontinued products link to the newer model.
describe("getSuccessorPaths", () => {
  it("maps each product to its published, non-redirected successor; nothing else", async () => {
    fetchMock.mockImplementation(async (_path: string, init: { query: { id: string[] } }) => {
      const ids = init.query.id;
      if (ids.includes("prod_old")) {
        return {
          products: [
            { id: "prod_old", metadata: { successor_id: "prod_new" } },
            { id: "prod_gone", metadata: { successor_id: "prod_unpublished" } },
            { id: "prod_none", metadata: {} },
            { id: "prod_chain", metadata: { successor_id: "prod_moved" } },
          ],
        };
      }
      // The Store API returns published products only: prod_unpublished is missing.
      return {
        products: [
          { id: "prod_new", handle: "dahua-new-4mp", metadata: {} },
          {
            id: "prod_moved",
            handle: "moved-on",
            metadata: {
              manufacturer_discontinued: true,
              redirect_to_successor: true,
              successor_id: "prod_x",
            },
          },
        ],
      };
    });
    const links = await getSuccessorPaths(["prod_old", "prod_gone", "prod_none", "prod_chain"]);
    expect([...links]).toEqual([["prod_old", "/dahua-new-4mp"]]);
    // Two cached reads for the whole grid, under the listing tag.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({ next: { tags: ["listing"] } });
    }
  });

  it("no ids: no request", async () => {
    expect((await getSuccessorPaths([])).size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
