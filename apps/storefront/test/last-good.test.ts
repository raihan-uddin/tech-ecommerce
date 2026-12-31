import { FetchError } from "@medusajs/js-sdk";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
const { checkReturn, forgetLastGood, lastGood } = await import("../src/lib/data/last-good.ts");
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

afterEach(() => void vi.useRealTimers());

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
    expect(retryOptions).toEqual({ revalidate: 10, tags: ["kept"] });
    fetchMock.mockResolvedValueOnce({ list: [1] });
    await read();
    away();
    await inScope("request", () => read());
    expect(retrySoon).not.toHaveBeenCalled();
    await inScope("prerender-legacy", () => read());
    expect(retrySoon).toHaveBeenCalledOnce();
  });

  it("a cached page without this read, and without an old answer, is made again soon too", async () => {
    away();
    await expect(inScope("prerender-legacy", () => read())).rejects.toThrow();
    expect(retrySoon).toHaveBeenCalledOnce();
  });

  it("an answer is shown for a day at most, however often it was used meanwhile", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce({ list: [1] });
    await read();
    away();
    vi.advanceTimersByTime(23 * 3_600_000);
    expect(await read()).toEqual({ list: [1] });
    vi.advanceTimersByTime(2 * 3_600_000);
    await expect(read()).rejects.toBeInstanceOf(MedusaUnavailableError);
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

describe("the backend's return", () => {
  const drop = vi.fn(async () => {});
  const looks = async (n: number) => {
    for (let i = 0; i < n; i++) await checkReturn(drop);
  };
  beforeEach(() => void drop.mockReset().mockResolvedValue());

  it("asks nothing while all is well", async () => {
    fetchMock.mockResolvedValue({ list: [1] });
    await read();
    fetchMock.mockClear();
    await looks(3);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(drop).not.toHaveBeenCalled();
  });

  it("drops the pages once, a look after the first answer; one log line each way", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    away();
    for (let a = 0; a < 40; a++) await read({ a }).catch(() => {});
    fetchMock.mockClear();
    await looks(2);
    expect(fetchMock).toHaveBeenCalledTimes(10); // a few at a time
    expect(drop).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue({ list: [2] });
    await looks(1);
    expect(drop).not.toHaveBeenCalled(); // pages being rendered are stored first
    await looks(5);
    expect(drop).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledOnce();
  });

  it("works for one failed read, and one that keeps failing does not hold the others back", async () => {
    const broken = "/store/broken";
    fetchMock.mockImplementation(async (path: string) => {
      if (path === broken) throw new TypeError("fetch failed");
      return { list: [1] };
    });
    const readBroken = () => storeGet(broken, { tags: ["listing"] }).catch(() => {});
    await readBroken();
    await looks(4);
    expect(drop).not.toHaveBeenCalled();
    away();
    await read().catch(() => {});
    await readBroken();
    fetchMock.mockImplementation(async (path: string) => {
      if (path === broken) throw new TypeError("fetch failed");
      return { list: [2] };
    });
    await looks(6);
    expect(drop).toHaveBeenCalledOnce();
  });

  it("knows a failure of another bundle's copy of the error class", async () => {
    // As in a build: the timer and the pages each have their own class (issue 1940).
    class Copy extends Error {
      override name = "MedusaUnavailableError";
      retry = () => Promise.reject(new Copy("still away"));
    }
    await expect(lastGood("copy", () => Promise.reject(new Copy("away")))).rejects.toThrow("away");
    await looks(4);
    expect(drop).not.toHaveBeenCalled();
  });

  it("a read that fails again between the answer and the drop is still watched", async () => {
    away();
    await read().catch(() => {});
    fetchMock.mockResolvedValue({ list: [2] });
    await looks(1);
    away();
    await read().catch(() => {});
    await looks(3);
    expect(drop).toHaveBeenCalledOnce();
    fetchMock.mockResolvedValue({ list: [3] });
    await looks(4);
    expect(drop).toHaveBeenCalledTimes(2);
  });

  it("a read that fails while the timer asks is still watched", async () => {
    away();
    await read({ a: 1 }).catch(() => {});
    fetchMock.mockImplementation(async () => {
      fetchMock.mockRejectedValue(new TypeError("fetch failed"));
      await read({ a: 2 }).catch(() => {});
      return { list: [2] };
    });
    await looks(3);
    expect(drop).toHaveBeenCalledOnce();
    fetchMock.mockResolvedValue({ list: [3] });
    await looks(3);
    expect(drop).toHaveBeenCalledTimes(2);
  });

  it("a drop that fails is sent again", async () => {
    away();
    await read().catch(() => {});
    fetchMock.mockResolvedValue({ list: [2] });
    drop.mockRejectedValueOnce(new Error("busy"));
    await looks(1);
    await expect(checkReturn(drop)).rejects.toThrow("busy");
    await looks(3);
    expect(drop).toHaveBeenCalledTimes(2);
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
