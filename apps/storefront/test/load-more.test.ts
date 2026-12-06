import { describe, expect, it } from "vitest";
import { LIMITS } from "../src/lib/catalog/listing.ts";
import { loadMoreHref, nextLoadMore, replaceListingHistory } from "../src/lib/catalog/load-more.ts";

describe("nextLoadMore (issue 742)", () => {
  it("grows the first page through every page size, then the next page", () => {
    expect(nextLoadMore({ page: 1, limit: 20, total: 100 })).toEqual({ page: 1, limit: 40 });
    expect(nextLoadMore({ page: 1, limit: 40, total: 100 })).toEqual({ page: 1, limit: 60 });
    expect(nextLoadMore({ page: 1, limit: 60, total: 100 })).toEqual({ page: 2, limit: 60 });
    expect(LIMITS).toEqual([20, 40, 60]);
  });

  it("is hidden when this page already reaches the end", () => {
    expect(nextLoadMore({ page: 1, limit: 20, total: 20 })).toBeNull();
    expect(nextLoadMore({ page: 2, limit: 20, total: 40 })).toBeNull();
    expect(nextLoadMore({ page: 1, limit: 20, total: 0 })).toBeNull();
  });

  it("steps the page when the shopper is already past the first page", () => {
    expect(nextLoadMore({ page: 2, limit: 20, total: 80 })).toEqual({ page: 3, limit: 20 });
  });
});

describe("load more URL (issue 742)", () => {
  it("sets page and limit and keeps the rest of the query", () => {
    expect(
      loadMoreHref("http://shop.test/bn/cctv?sort=newest&in_stock=1#prices", {
        page: 2,
        limit: 20,
      }),
    ).toBe("/bn/cctv?sort=newest&in_stock=1&page=2&limit=20#prices");
    expect(loadMoreHref("http://shop.test/cctv", { page: 1, limit: 40 })).toBe(
      "/cctv?page=1&limit=40",
    );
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
    replaceListingHistory(history, "/cctv?page=1&limit=40");
    expect(calls).toEqual(["replace:/cctv?page=1&limit=40:4"]);
  });
});
