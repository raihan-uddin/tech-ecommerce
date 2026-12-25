import { beforeEach, describe, expect, it, vi } from "vitest";

// The suggest route's headers (issue 162): Server-Timing tells origin time from network time on
// the live shop, and Cache-Control lets the edge answer a known prefix without the origin.

const searchProducts = vi.fn();
vi.mock("../src/lib/search.ts", () => ({ searchProducts }));
vi.mock("../src/lib/data/categories.ts", () => ({ listCategories: async () => [] }));
vi.mock("../src/lib/data/facets.ts", () => ({ listBrands: async () => [] }));
vi.mock("../src/lib/data/products.ts", () => ({ listProductsForSitemap: async () => [] }));

const { NextRequest } = await import("next/server");
const { GET } = await import("../src/app/api/search/suggest/route.ts");

const call = (query: string, headers?: Record<string, string>) =>
  GET(new NextRequest(`https://shop.test/api/search/suggest?${query}`, { headers }));

const metrics = (res: Response) =>
  Object.fromEntries(
    res.headers
      .get("server-timing")!
      .split(", ")
      .map((m) => {
        const [name, dur] = m.split(";dur=");
        return [name, dur === undefined ? null : Number(dur)];
      }),
  );

describe("GET /api/search/suggest headers", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    searchProducts.mockReset();
    searchProducts.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { items: [], total: 0, indexed: true, facets: {} };
    });
  });

  it("Server-Timing: total and search time, durations only", async () => {
    const res = await call("q=timing-one&locale=en");
    expect(res.headers.get("server-timing")).toMatch(/^total;dur=\d+\.\d, search;dur=\d+\.\d$/);
    const { total, search } = metrics(res);
    expect(search).toBeGreaterThanOrEqual(15);
    expect(total).toBeGreaterThanOrEqual(search!);
  });

  it("Server-Timing: an answer reused in this process says so and has no search time", async () => {
    await call("q=timing-two&locale=en");
    const res = await call("q=timing-two&locale=en");
    expect(searchProducts).toHaveBeenCalledTimes(1);
    expect(res.headers.get("server-timing")).toMatch(/^total;dur=\d+\.\d, memo$/);
  });

  it("Server-Timing: no search metric when nothing is searched (one letter)", async () => {
    const res = await call("q=a&locale=bn");
    expect(searchProducts).not.toHaveBeenCalled();
    expect(res.headers.get("server-timing")).toMatch(/^total;dur=\d+\.\d$/);
  });

  it("Cache-Control: a minute fresh, ten minutes stale-while-revalidate, no s-maxage", async () => {
    const res = await call("q=cache-one&locale=en");
    // Cloudflare does not serve stale while revalidating when s-maxage is present.
    expect(res.headers.get("cache-control")).toBe("public, max-age=60, stale-while-revalidate=600");
  });

  it("the same response for every visitor: cookies change nothing, none is set, no Vary", async () => {
    const a = await call("q=same-one&locale=en");
    const b = await call("q=same-one&locale=en", { cookie: "medusa_cart_id=cart_x; tn_auth=y" });
    expect(await b.json()).toEqual(await a.json());
    for (const res of [a, b]) {
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(res.headers.get("vary")).toBeNull();
    }
  });

  it("an empty answer while the index is away is not given as no products (issue 1996)", async () => {
    searchProducts.mockResolvedValue({ items: [], total: 0, indexed: false, indexDown: true });
    const res = await call("q=index-away&locale=en");
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("a failed search is not cached and carries no timing", async () => {
    searchProducts.mockRejectedValue(new Error("backend down"));
    const res = await call("q=down-one&locale=en");
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("server-timing")).toBeNull();
  });
});
