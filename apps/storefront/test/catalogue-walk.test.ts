import { describe, expect, it, vi } from "vitest";

// The whole-catalogue walk (issue 1455): first page for the count, then the rest four at a time,
// every product once, in order.

const storeGet = vi.fn();
class MedusaUnavailableError extends Error {}
vi.mock("../src/lib/data/store.ts", () => ({
  storeGet,
  MedusaUnavailableError,
  SAFETY_REVALIDATE_SECONDS: 600,
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));

vi.mock("../src/lib/data/regions.ts", () => ({ getRegion: async () => ({ id: "reg_1" }) }));

const { listPricedCategoryIds, listProductsForFeed, walkProductsForSitemap } =
  await import("../src/lib/data/products.ts");

const COUNT = 1039;

describe("walkProductsForSitemap", () => {
  it("reads every page once, at most four at a time, and keeps the order", async () => {
    let running = 0;
    let most = 0;
    storeGet.mockImplementation(async (_path: string, { query }: { query: { offset: number } }) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      const products = Array.from(
        { length: Math.max(0, Math.min(200, COUNT - query.offset)) },
        (_, i) => ({ handle: `p-${query.offset + i}` }),
      );
      return { products, count: COUNT };
    });
    const all = await walkProductsForSitemap();
    expect(all.map((p) => p.handle)).toEqual(Array.from({ length: COUNT }, (_, i) => `p-${i}`));
    expect(storeGet.mock.calls.map((c) => c[1].query.offset)).toEqual([
      0, 200, 400, 600, 800, 1000,
    ]);
    expect(most).toBeLessThanOrEqual(4);
  });

  it("stops after the first page when the catalogue is empty", async () => {
    storeGet.mockReset();
    storeGet.mockResolvedValue({ products: [], count: 0 });
    expect(await walkProductsForSitemap()).toEqual([]);
    expect(storeGet).toHaveBeenCalledTimes(1);
  });

  it("fails on a missing page instead of returning part of the catalogue", async () => {
    storeGet.mockReset();
    storeGet.mockImplementation(async (_path: string, { query }: { query: { offset: number } }) =>
      query.offset === 400 ? null : { products: [{ handle: `p-${query.offset}` }], count: 1000 },
    );
    await expect(walkProductsForSitemap()).rejects.toBeInstanceOf(MedusaUnavailableError);
    storeGet.mockReset();
    storeGet.mockResolvedValue(null);
    await expect(walkProductsForSitemap()).rejects.toBeInstanceOf(MedusaUnavailableError);
  });
});

describe.each([
  ["the product list", walkProductsForSitemap],
  ["the price-list sitemap", listPricedCategoryIds],
  ["the feeds", listProductsForFeed],
])("a whole-catalogue read for %s", (_, read) => {
  it.each([
    ["no first page", 0, null],
    ["an empty first page of a full catalogue", 0, { products: [], count: 400 }],
    ["no second page", 200, null],
    ["an empty second page", 200, { products: [], count: 400 }],
  ])("fails with %s", async (_case, at, answer) => {
    storeGet.mockReset();
    storeGet.mockImplementation(async (_path: string, { query }: { query: { offset: number } }) =>
      query.offset === at
        ? answer
        : {
            products: Array.from({ length: 200 }, (_, i) => ({ id: `p-${i}`, handle: `p-${i}` })),
            count: 400,
          },
    );
    await expect(read()).rejects.toBeInstanceOf(MedusaUnavailableError);
  });

  /** A backend whose catalogue changes between reads: the total it says, and the products it has. */
  const catalogue = (total: (call: number) => number, size = total) => {
    let call = 0;
    storeGet.mockReset();
    storeGet.mockImplementation(async (_path: string, { query }: { query: { offset: number } }) => {
      const [count, there] = [total(call), size(call)];
      call++;
      return {
        products: Array.from({ length: Math.max(0, Math.min(200, there - query.offset)) }, () => ({
          id: "p",
          handle: "p",
          variants: [{ id: "v", calculated_price: { calculated_amount: 100 } }],
          categories: [{ id: "c" }],
        })),
        count,
      };
    });
  };
  /** Products listed (the price-list sitemap has category ids, one for each product here). */
  const listed = async () => (await read()).length;

  it("a new shop without products is an empty list", async () => {
    catalogue(() => 0);
    expect(await listed()).toBe(0);
    expect(storeGet).toHaveBeenCalledTimes(1);
  });

  it("a total that is an exact number of pages is read once, without a page after the end", async () => {
    catalogue(() => 400);
    expect(await listed()).toBeGreaterThan(0);
    expect(storeGet.mock.calls.map((c) => c[1].query.offset)).toEqual([0, 200]);
  });

  it("products deleted during the walk: the total shrinks and the last page is empty", async () => {
    catalogue((call) => (call === 0 ? 401 : 400));
    expect(await listed()).toBeGreaterThan(0);
  });

  it("an empty last page with the old total is asked once more before it is judged", async () => {
    // Reads 0 and 1 are full; read 2 has the products gone but the old total; read 3 is right.
    catalogue(
      (call) => (call < 3 ? 401 : 400),
      (call) => (call < 2 ? 401 : 400),
    );
    expect(await listed()).toBeGreaterThan(0);
    expect(storeGet.mock.calls.map((c) => c[1].query.offset)).toEqual([0, 200, 400, 400]);
  });
});
