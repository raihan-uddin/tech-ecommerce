import { describe, expect, it } from "vitest";
import {
  LIMITS,
  listingSeo,
  MAX_RESTORE,
  parseListing,
  windowState,
} from "../src/lib/catalog/listing.ts";
import { loadMoreHref, nextLoadMore, replaceListingHistory } from "../src/lib/catalog/load-more.ts";

describe("nextLoadMore (issue 742)", () => {
  it("steps one page at a time at the same page size", () => {
    expect(nextLoadMore({ page: 1, limit: 20, total: 100 })).toEqual({ page: 2, limit: 20 });
    expect(nextLoadMore({ page: 4, limit: 40, total: 200 })).toEqual({ page: 5, limit: 40 });
    expect(LIMITS).toEqual([20, 40, 60]);
  });

  it("is hidden when the products so far reach the end", () => {
    expect(nextLoadMore({ page: 1, limit: 20, total: 20 })).toBeNull();
    expect(nextLoadMore({ page: 2, limit: 20, total: 40 })).toBeNull();
    expect(nextLoadMore({ page: 1, limit: 20, total: 0 })).toBeNull();
  });
});

describe("?upto=N (restore after Load more)", () => {
  it("is read as pages 1 to N and fetched as one window", () => {
    const s = parseListing({ upto: "3", page: "5" })!;
    expect(s).toMatchObject({ page: 1, upto: 3, limit: 20 });
    expect(windowState(s).limit).toBe(60);
    expect(listingSeo(s)).toEqual({ canonicalQuery: "", noindex: false });
  });

  it("never restores more than MAX_RESTORE products in one request", () => {
    expect(MAX_RESTORE).toBe(240);
    expect(parseListing({ upto: "10", limit: "20" })!.upto).toBe(10);
    expect(parseListing({ upto: "10", limit: "40" })!.upto).toBe(6);
    expect(parseListing({ upto: "10", limit: "60" })!.upto).toBe(4);
    expect(parseListing({ upto: "3", limit: "60" })!.upto).toBe(3);
    const s = parseListing({ upto: "10", limit: "60" })!;
    expect(windowState(s).limit).toBeLessThanOrEqual(MAX_RESTORE);
  });

  it("ignores bad values, and ?page=N stays a single self-canonical page", () => {
    for (const upto of ["0", "1", "11", "abc", "2x"]) {
      expect(parseListing({ upto })!.upto).toBe(1);
    }
    const s = parseListing({ page: "2" })!;
    expect(windowState(s)).toBe(s);
    expect(listingSeo(s).canonicalQuery).toBe("page=2");
  });
});

describe("load more URL (issue 742)", () => {
  it("sets upto, drops page and keeps the rest of the query", () => {
    expect(
      loadMoreHref("http://shop.test/bn/cctv?sort=newest&page=2&in_stock=1#prices", { upto: 3 }),
    ).toBe("/bn/cctv?sort=newest&in_stock=1&upto=3#prices");
    expect(loadMoreHref("http://shop.test/cctv?upto=2", { upto: 1 })).toBe("/cctv");
  });

  it("writes the URL with replaceState and does not add a history entry", () => {
    const calls: string[] = [];
    const history = {
      state: { idx: 4 },
      replaceState(data: unknown, _title: string, url: string) {
        calls.push(`replace:${url}:${(data as { idx: number }).idx}`);
      },
      pushState() {
        calls.push("push");
      },
    };
    replaceListingHistory(history, "/cctv?upto=2");
    expect(calls).toEqual(["replace:/cctv?upto=2:4"]);
  });
});
