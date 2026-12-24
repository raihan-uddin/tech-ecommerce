import { FetchError } from "@medusajs/js-sdk";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The backend is away after a change dropped the cached reads (issue 1940).
const fetchMock = vi.fn();
vi.mock("../src/lib/medusa.ts", () => ({ medusa: () => ({ client: { fetch: fetchMock } }) }));
const { retrySoon, unstableCache } = vi.hoisted(() => {
  const retrySoon = vi.fn(async () => true);
  return {
    retrySoon,
    unstableCache: vi.fn<(...args: unknown[]) => () => Promise<boolean>>(() => retrySoon),
  };
});
vi.mock("next/cache", () => ({ unstable_cache: unstableCache }));
// Next keeps its own AsyncLocalStorage from code outside its server.
vi.mock("next/dist/server/app-render/work-unit-async-storage.external", async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  return { workUnitAsyncStorage: new AsyncLocalStorage() };
});
process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";

const { storeGet, MedusaUnavailableError } = await import("../src/lib/data/store.ts");
const { forgetLastGood } = await import("../src/lib/data/last-good.ts");
const retryOptions = unstableCache.mock.calls[0]![2];
const { isUnavailable } = await import("../src/lib/unavailable.ts");

const read = (query: Record<string, unknown> = {}) =>
  storeGet<{ list: number[] }>("/store/x", { query, tags: ["listing"] });
const away = () => fetchMock.mockRejectedValue(new TypeError("fetch failed"));
const inScope = <T>(type: string, fn: () => Promise<T>) =>
  workUnitAsyncStorage.run({ type } as never, fn);

beforeEach(() => {
  fetchMock.mockReset();
  retrySoon.mockClear();
  forgetLastGood();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a tagged read while the backend is away", () => {
  it("answers what it answered last, per query, and the new answer once there is one", async () => {
    fetchMock.mockResolvedValueOnce({ list: [1] }).mockResolvedValueOnce({ list: [2] });
    await read({ a: 1 });
    await read({ a: 2 });
    away();
    expect(await read({ a: 1 })).toEqual({ list: [1] });
    expect(await read({ a: 2 })).toEqual({ list: [2] });
    await expect(read({ a: 3 })).rejects.toBeInstanceOf(MedusaUnavailableError);
    fetchMock.mockResolvedValue({ list: [9] });
    expect(await read({ a: 1 })).toEqual({ list: [9] });
  });

  it("a caller that changes a kept answer does not change the next one", async () => {
    fetchMock.mockResolvedValueOnce({ list: [1, 2] });
    await read();
    away();
    (await read())!.list.reverse();
    expect(await read()).toEqual({ list: [1, 2] });
  });

  it("not found is an answer: a removed page does not come back", async () => {
    fetchMock.mockResolvedValueOnce({ list: [1] });
    await read();
    fetchMock.mockRejectedValueOnce(new FetchError("Not Found", "Not Found", 404));
    expect(await read()).toBeNull();
    away();
    expect(await read()).toBeNull();
  });

  it("a refused request (4xx, our bug) still fails", async () => {
    fetchMock.mockResolvedValueOnce({ list: [1] });
    await read();
    fetchMock.mockRejectedValue(new FetchError("Bad Request", "Bad Request", 400));
    await expect(read()).rejects.toBeInstanceOf(FetchError);
  });

  it("a cached page made from it is made again soon; a per-request one needs nothing", async () => {
    expect(retryOptions).toEqual({ revalidate: 10 });
    fetchMock.mockResolvedValueOnce({ list: [1] });
    await read();
    away();
    await inScope("request", () => read());
    expect(retrySoon).not.toHaveBeenCalled();
    await inScope("prerender-legacy", () => read());
    expect(retrySoon).toHaveBeenCalledOnce();
  });

  it("inside another data-cache entry it fails, so that entry never keeps an old answer", async () => {
    fetchMock.mockResolvedValueOnce({ list: [1] });
    await read();
    away();
    await expect(inScope("unstable-cache", () => read())).rejects.toBeInstanceOf(
      MedusaUnavailableError,
    );
  });

  it("untagged reads (search) are never kept", async () => {
    fetchMock.mockResolvedValueOnce({ list: [1] });
    await storeGet("/store/x", { noStore: true });
    away();
    await expect(storeGet("/store/x", { noStore: true })).rejects.toBeInstanceOf(
      MedusaUnavailableError,
    );
  });
});

it("the error page knows an outage by its digest", () => {
  expect(isUnavailable(new MedusaUnavailableError("down"))).toBe(true);
  expect(isUnavailable({ digest: "DYNAMIC_SERVER_USAGE" })).toBe(true);
  expect(isUnavailable({ digest: "1234567" })).toBe(false);
  expect(isUnavailable({})).toBe(false);
});

describe("the brands while the backend is away and none were read before", () => {
  it("throws for a page that is a 404 without its brand, and is empty for the rest", async () => {
    const { listBrands, readBrands } = await import("../src/lib/data/facets.ts");
    away();
    await expect(readBrands()).rejects.toBeInstanceOf(MedusaUnavailableError);
    expect(await listBrands()).toEqual([]);
  });
});

describe("the package builder's gate while the backend is away", () => {
  const theme = vi.fn(async () => ({}));
  const gate = async (on: boolean) => {
    vi.resetModules();
    vi.doMock("../src/lib/builder/server.ts", () => ({ builderOn: async () => on }));
    vi.doMock("../src/lib/data/settings.ts", () => ({ readPublishedTheme: theme }));
    vi.doMock("next/navigation", () => ({
      notFound: () => {
        throw new Error("404");
      },
    }));
    return (await import("../src/lib/builder/page.ts")).requireBuilder();
  };

  it("is a 404 only when the theme could be read", async () => {
    await expect(gate(false)).rejects.toThrow("404");
    theme.mockRejectedValue(new MedusaUnavailableError("away"));
    await expect(gate(false)).rejects.toThrow("away");
    await expect(gate(true)).resolves.toBeUndefined();
  });
});
