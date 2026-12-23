import { beforeEach, describe, expect, it, vi } from "vitest";

// The mega menu's catalogue read (issue 1482): a per-request render (every 404) reads memory only,
// for at most 0.5 s; an ISR render waits for the list, walk fallback included.
const storeType = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/dist/server/app-render/work-unit-async-storage.external", () => ({
  workUnitAsyncStorage: {
    getStore: () => (storeType.value ? { type: storeType.value } : undefined),
  },
}));
const memory = vi.hoisted(() => ({
  catalogProducts: vi.fn(),
  memoryProductsWithin: vi.fn(),
}));
vi.mock("../src/lib/data/catalog-memory.ts", () => memory);
vi.mock("../src/lib/data/facets.ts", () => ({ listBrands: vi.fn(async () => []) }));
vi.mock("../src/lib/data/settings.ts", () => ({ getOutOfStockMode: vi.fn(async () => "show") }));

const { loadMenuCatalog } = await import("../src/lib/nav-menus.ts");

const list = [{ handle: "a" }];

describe("loadMenuCatalog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    memory.catalogProducts.mockResolvedValue(list);
    memory.memoryProductsWithin.mockResolvedValue(null);
  });

  it("a per-request render reads memory only, and goes without counts when there is none", async () => {
    storeType.value = "request";
    expect((await loadMenuCatalog()).products).toEqual([]);
    expect(memory.memoryProductsWithin).toHaveBeenCalledWith(500);
    expect(memory.catalogProducts).not.toHaveBeenCalled();
  });

  it("an ISR render still waits for the list (or the walk)", async () => {
    storeType.value = "prerender-legacy";
    expect((await loadMenuCatalog()).products).toEqual(list);
    expect(memory.catalogProducts).toHaveBeenCalled();
    expect(memory.memoryProductsWithin).not.toHaveBeenCalled();
  });
});
