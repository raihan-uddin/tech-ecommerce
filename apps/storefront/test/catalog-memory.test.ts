import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listProductsForSitemap = vi.fn();
vi.mock("../src/lib/data/products.ts", () => ({ listProductsForSitemap }));

const {
  catalogProducts,
  memoryProductsWithin,
  markCatalogMemoryStale,
  catalogMemoryDue,
  MISSING_WARN_MS,
  memoryProducts,
  refreshCatalogMemory,
  resetCatalogMemory,
  startCatalogMemory,
} = await import("../src/lib/data/catalog-memory.ts");
import { productHandles } from "../src/lib/product-handles.ts";
import type { SitemapProduct } from "../src/lib/sitemap.ts";

// The mega menu's catalogue in memory (issue 1455): a render reads memory and never runs the
// whole-catalogue walk itself once a list is loaded.

const list = (...handles: string[]): SitemapProduct[] => handles.map((handle) => ({ handle }));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  resetCatalogMemory();
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  resetCatalogMemory();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("menu catalogue", () => {
  it("has no list before the first load", async () => {
    expect(await memoryProducts()).toBeNull();
    expect(catalogMemoryDue()).toBe(true);
  });

  it("a render waits for the first load, then reads memory without loading again", async () => {
    const first = deferred<SitemapProduct[]>();
    const load = vi.fn(() => first.promise);
    void refreshCatalogMemory(load);
    const read = memoryProducts();
    first.resolve(list("a", "b"));
    expect(await read).toEqual(list("a", "b"));
    expect(await memoryProducts()).toEqual(list("a", "b"));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("serves the old list while a reload runs", async () => {
    await refreshCatalogMemory(async () => list("old"));
    const next = deferred<SitemapProduct[]>();
    void refreshCatalogMemory(() => next.promise);
    expect(await memoryProducts()).toEqual(list("old"));
    next.resolve(list("new"));
    await vi.waitFor(async () => expect(await memoryProducts()).toEqual(list("new")));
  });

  it("keeps the old list when a reload fails", async () => {
    await refreshCatalogMemory(async () => list("old"));
    await refreshCatalogMemory(() => Promise.reject(new Error("backend down")));
    expect(await memoryProducts()).toEqual(list("old"));
  });

  it("keeps a good list when a reload comes back empty, but takes an empty first list", async () => {
    await refreshCatalogMemory(async () => list("a", "b"));
    await refreshCatalogMemory(async () => []);
    expect(await memoryProducts()).toEqual(list("a", "b"));
    expect(console.error).toHaveBeenCalled();
    resetCatalogMemory();
    await refreshCatalogMemory(async () => []);
    expect(await memoryProducts()).toEqual([]);
  });

  it("gives the proxy the loaded handles, and keeps them when a load fails (issue 1482)", async () => {
    expect(productHandles()).toBeNull();
    await refreshCatalogMemory(async () => list("a", "b"));
    expect([...productHandles()!]).toEqual(["a", "b"]);
    await refreshCatalogMemory(async () => {
      throw new Error("down");
    });
    await refreshCatalogMemory(async () => []);
    expect([...productHandles()!]).toEqual(["a", "b"]);
    await refreshCatalogMemory(async () => list("b", "c"));
    expect([...productHandles()!]).toEqual(["b", "c"]);
    resetCatalogMemory();
    expect(productHandles()).toBeNull();
  });

  it("a load that hangs times out after 60 s, keeps the old list, and frees the next load", async () => {
    await refreshCatalogMemory(async () => list("old"));
    let settled = false;
    const hung = refreshCatalogMemory(() => new Promise<SitemapProduct[]>(() => {})).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    await hung;
    expect(settled).toBe(true);
    expect(await memoryProducts()).toEqual(list("old"));
    await refreshCatalogMemory(async () => list("new"));
    expect(await memoryProducts()).toEqual(list("new"));
  });

  it("runs one load at a time", async () => {
    const running = deferred<SitemapProduct[]>();
    const load = vi.fn(() => running.promise);
    void refreshCatalogMemory(load);
    void refreshCatalogMemory(load);
    expect(load).toHaveBeenCalledTimes(1);
    expect(catalogMemoryDue()).toBe(false);
    running.resolve(list("a"));
    await vi.waitFor(() => expect(catalogMemoryDue()).toBe(false));
  });

  it("is due when marked stale, after the safety net, and 30 s after a failed first load", async () => {
    await refreshCatalogMemory(async () => list("a"));
    const now = Date.now();
    expect(catalogMemoryDue(now)).toBe(false);
    expect(catalogMemoryDue(now + 600_000)).toBe(true);
    markCatalogMemoryStale();
    expect(catalogMemoryDue(now)).toBe(true);

    resetCatalogMemory();
    await refreshCatalogMemory(() => Promise.reject(new Error("backend down")));
    const failed = Date.now();
    expect(catalogMemoryDue(failed + 29_000)).toBe(false);
    expect(catalogMemoryDue(failed + 30_000)).toBe(true);
  });

  it("a change marked during a load is loaded next time", async () => {
    await refreshCatalogMemory(async () => list("a"));
    const running = deferred<SitemapProduct[]>();
    void refreshCatalogMemory(() => running.promise);
    markCatalogMemoryStale();
    running.resolve(list("b"));
    await vi.waitFor(() => expect(catalogMemoryDue()).toBe(true));
  });

  it("pages read memory, and the cached walk only while there is no list", async () => {
    listProductsForSitemap.mockResolvedValue(list("cached"));
    expect(await catalogProducts()).toEqual(list("cached"));
    await refreshCatalogMemory(async () => list("memory"));
    expect(await catalogProducts()).toEqual(list("memory"));
    expect(listProductsForSitemap).toHaveBeenCalledTimes(1);
  });

  it("the menu waits a bounded time for the first load, then goes without it (issue 1482)", async () => {
    let finish!: (products: SitemapProduct[]) => void;
    void refreshCatalogMemory(() => new Promise((resolve) => (finish = resolve)));
    const read = memoryProductsWithin(1500);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await read).toBeNull();
    finish(list("a"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await memoryProductsWithin(1500)).toEqual(list("a"));
  });

  it("the menu's bounded read never starts a walk with no list (issue 1482)", async () => {
    // No list and no load running (backend down, first load timed out): null at once.
    expect(await memoryProductsWithin(500)).toBeNull();
    void refreshCatalogMemory(() => new Promise(() => {}));
    const read = memoryProductsWithin(500);
    await vi.advanceTimersByTimeAsync(500);
    expect(await read).toBeNull();
    expect(listProductsForSitemap).not.toHaveBeenCalled();
  });

  it("the timer loads at once, then again after a revalidation", async () => {
    const load = vi.fn(async () => list("a"));
    startCatalogMemory(load);
    startCatalogMemory(load); // once per process
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(load).toHaveBeenCalledTimes(1);
    markCatalogMemoryStale();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("logs once when there is still no list a few minutes after start (issue 1484)", async () => {
    const error = vi.mocked(console.error);
    startCatalogMemory(async () => {
      throw new Error("backend down");
    });
    await vi.advanceTimersByTimeAsync(MISSING_WARN_MS - 5_000);
    const missing = () =>
      error.mock.calls.filter(([l]) => String(l).includes("still no product list"));
    expect(missing()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(missing()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(MISSING_WARN_MS);
    expect(missing()).toHaveLength(1);
  });

  it("does not log when the list loaded", async () => {
    startCatalogMemory(async () => list("a"));
    await vi.advanceTimersByTimeAsync(MISSING_WARN_MS + 10_000);
    expect(
      vi
        .mocked(console.error)
        .mock.calls.some(([l]) => String(l).includes("still no product list")),
    ).toBe(false);
  });
});
