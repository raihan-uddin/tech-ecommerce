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

const { walkProductsForSitemap } = await import("../src/lib/data/products.ts");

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
