import {
  COOLDOWN_MS,
  ENDPOINT,
  flushIndexNow,
  indexNowKey,
  LOG_KEY,
  nextLog,
  queueIndexNow,
  QUIET_MS,
  resetIndexNow,
  setProductionDomains,
  submitIndexNow,
  sitemapUrls,
  URLS_PER_CALL,
} from "../indexnow";
import {
  flushRevalidation,
  indexNowUrls,
  productIndexable,
  revalidateProducts,
} from "../storefront-revalidate";

const KEY = "indexnow-test-key";
const env = { INDEXNOW_KEY: KEY, STOREFRONT_URL: "https://shop.example" };

function scope() {
  const rows: { id: string; key: string; value: unknown }[] = [];
  const settings = {
    listShopSettings: jest.fn(async ({ key }: { key: string }) =>
      rows.filter((r) => r.key === key),
    ),
    createShopSettings: jest.fn(async (r: { key: string; value: unknown }) => {
      rows.push({ id: "s1", ...r });
    }),
    updateShopSettings: jest.fn(async ({ id, value }: { id: string; value: unknown }) => {
      rows.find((r) => r.id === id)!.value = value;
    }),
  };
  const logger = { warn: jest.fn() };
  const container = {
    resolve: (k: string) => (k === "logger" ? logger : settings),
  } as never;
  return { container, rows, logger };
}

function engine(status = 200) {
  const bodies: { host: string; key: string; keyLocation: string; urlList: string[] }[] = [];
  const fetchFn = jest.fn(async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return new Response("", { status });
  });
  return { fetchFn, bodies };
}

describe("IndexNow pings (issue 523)", () => {
  beforeEach(() => setProductionDomains(["shop.example"]));
  afterEach(() => {
    resetIndexNow();
    setProductionDomains(null);
  });

  it("accepts only a valid key", () => {
    expect(indexNowKey(env)).toBe(KEY);
    expect(indexNowKey({})).toBeNull();
    expect(indexNowKey({ INDEXNOW_KEY: "short" })).toBeNull();
    expect(indexNowKey({ INDEXNOW_KEY: "has space in it" })).toBeNull();
  });

  it("is off without INDEXNOW_KEY (staging)", async () => {
    const { container } = scope();
    const { fetchFn } = engine();
    queueIndexNow(container, ["https://shop.example/a"], {});
    expect(await flushIndexNow(env, fetchFn as never)).toBe(0);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("never pings from a staging host, even with the key set", async () => {
    const { container } = scope();
    const { fetchFn } = engine();
    const staging = { ...env, STOREFRONT_URL: "https://staging.shop.example" };
    queueIndexNow(container, ["https://staging.shop.example/a"], staging);
    expect(await flushIndexNow(staging, fetchFn as never)).toBe(0);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("pings from the www. form of a production domain", async () => {
    const { container } = scope();
    const { fetchFn } = engine();
    const www = { ...env, STOREFRONT_URL: "https://www.shop.example" };
    queueIndexNow(container, ["https://www.shop.example/a"], www);
    expect(await flushIndexNow(www, fetchFn as never)).toBe(1);
  });

  it("records when submit all ran and keeps it on later pings", async () => {
    const { container, rows } = scope();
    const { fetchFn } = engine();
    await submitIndexNow(container, ["https://shop.example/a"], env, fetchFn as never, {
      submitAll: true,
    });
    const at = (rows[0]!.value as { last_submit_all_at?: string }).last_submit_all_at;
    expect(at).toEqual(expect.any(String));
    queueIndexNow(container, ["https://shop.example/b"], env);
    await flushIndexNow(env, fetchFn as never);
    expect(rows[0]!.value).toMatchObject({ last_submit_all_at: at });
  });

  it("sends a burst of changes as one batched request with the key and its location", async () => {
    const { container, rows } = scope();
    const { fetchFn, bodies } = engine();
    queueIndexNow(container, ["https://shop.example/a", "https://shop.example/cat"], env);
    queueIndexNow(container, ["https://shop.example/a", "https://other.example/x"], env);
    expect(await flushIndexNow(env, fetchFn as never)).toBe(1);
    expect(fetchFn.mock.calls[0]![0]).toBe(ENDPOINT);
    expect(bodies).toEqual([
      {
        host: "shop.example",
        key: KEY,
        keyLocation: `https://shop.example/${KEY}.txt`,
        urlList: ["https://shop.example/a", "https://shop.example/cat"],
      },
    ]);
    expect(rows[0]).toMatchObject({ key: LOG_KEY, value: { count: 2, last_status: 200 } });
  });

  it(`splits at ${URLS_PER_CALL} URLs per request`, async () => {
    const { container } = scope();
    const { fetchFn, bodies } = engine();
    const many = Array.from({ length: URLS_PER_CALL + 5 }, (_, i) => `https://shop.example/p${i}`);
    queueIndexNow(container, many, env);
    expect(await flushIndexNow(env, fetchFn as never)).toBe(2);
    expect(bodies.map((b) => b.urlList.length)).toEqual([URLS_PER_CALL, 5]);
  });

  it("pings the same URL at most once per cooldown", async () => {
    const { container } = scope();
    const { fetchFn } = engine();
    const t0 = 1_000_000;
    queueIndexNow(container, ["https://shop.example/a"], env, t0);
    await flushIndexNow(env, fetchFn as never, t0);
    queueIndexNow(container, ["https://shop.example/a"], env, t0 + 60_000);
    expect(await flushIndexNow(env, fetchFn as never, t0 + 60_000)).toBe(0);
    queueIndexNow(container, ["https://shop.example/a"], env, t0 + COOLDOWN_MS);
    expect(await flushIndexNow(env, fetchFn as never, t0 + COOLDOWN_MS)).toBe(1);
  });

  it("logs a refusal and records it, without throwing", async () => {
    const { container, rows, logger } = scope();
    const { fetchFn } = engine(403);
    queueIndexNow(container, ["https://shop.example/a"], env);
    await flushIndexNow(env, fetchFn as never);
    expect(logger.warn).toHaveBeenCalledWith("[indexnow] answered 403");
    expect(rows[0]!.value).toMatchObject({ count: 0, last_status: 403, last_urls: 0 });
  });

  it("counts per Bangladesh day", () => {
    const first = nextLog(null, 3, 200, new Date("2026-12-13T10:00:00Z"));
    expect(first).toMatchObject({ day: "2026-12-13", count: 3 });
    expect(nextLog(first, 2, 200, new Date("2026-12-13T17:00:00Z")).count).toBe(5);
    // 18:30 UTC is 00:30 the next day in Dhaka.
    expect(nextLog(first, 2, 200, new Date("2026-12-13T18:30:00Z"))).toMatchObject({
      day: "2026-12-14",
      count: 2,
    });
  });
});

describe("which URLs are pinged", () => {
  const ok = { handle: "cam", status: "published", thumbnail: "x.jpg", metadata: {} };

  it("follows the storefront's noindex rule", () => {
    expect(productIndexable(ok)).toBe(true);
    expect(productIndexable({ ...ok, status: "draft" })).toBe(false);
    expect(productIndexable({ ...ok, thumbnail: null })).toBe(false);
    expect(productIndexable({ ...ok, metadata: { needs_photo: true } })).toBe(false);
    expect(productIndexable({ ...ok, metadata: { seo_noindex: true } })).toBe(false);
  });

  it("sends the English product page and its category pages in both languages", () => {
    expect(indexNowUrls([ok], ["/cctv"], "https://shop.example/")).toEqual([
      "https://shop.example/cam",
      "https://shop.example/cctv",
      "https://shop.example/bn/cctv",
    ]);
  });

  it("sends nothing for a noindex product", () => {
    expect(indexNowUrls([{ ...ok, thumbnail: null }], ["/cctv"], "https://shop.example")).toEqual(
      [],
    );
  });
});

describe("submit all reads the sitemaps", () => {
  it("collects every <loc> of every child sitemap over the internal address", async () => {
    const pages: Record<string, string> = {
      "http://storefront:3000/sitemap.xml":
        "<sitemapindex><sitemap><loc>https://shop.example/sitemaps/products.xml</loc></sitemap>" +
        "<sitemap><loc>https://shop.example/sitemaps/bn.xml</loc></sitemap></sitemapindex>",
      "http://storefront:3000/sitemaps/products.xml":
        "<urlset><url><loc>https://shop.example/a</loc></url><url><loc>https://shop.example/b?x=1&amp;y=2</loc></url></urlset>",
      "http://storefront:3000/sitemaps/bn.xml":
        "<urlset><url><loc>https://shop.example/bn/cctv</loc></url><url><loc>https://shop.example/a</loc></url></urlset>",
    };
    const fetchFn = jest.fn(async (url: string) =>
      pages[url] ? new Response(pages[url]) : new Response("", { status: 404 }),
    );
    expect(await sitemapUrls("http://storefront:3000", fetchFn as never)).toEqual([
      "https://shop.example/a",
      "https://shop.example/b?x=1&y=2",
      "https://shop.example/bn/cctv",
    ]);
  });
});

describe("revalidateProducts feeds IndexNow (issue 523)", () => {
  const saved = { ...process.env };
  const real = global.fetch;
  beforeEach(() => {
    jest.useFakeTimers();
    setProductionDomains(["shop.example"]);
    Object.assign(process.env, env);
    delete process.env.REVALIDATE_SECRET; // the storefront call is skipped (logged)
  });
  afterEach(async () => {
    await flushRevalidation();
    resetIndexNow();
    setProductionDomains(null);
    process.env = saved;
    global.fetch = real;
    jest.useRealTimers();
  });

  function catalogue() {
    const { container: base, rows } = scope();
    const product = {
      handle: "cam",
      status: "published",
      thumbnail: "x.jpg",
      metadata: {},
      categories: [
        { id: "top", mpath: "top" },
        { id: "off", mpath: "top.off" },
      ],
    };
    const cats = [
      { id: "top", handle: "cctv", is_active: true, is_internal: false },
      { id: "off", handle: "hidden", is_active: false, is_internal: false },
    ];
    const productModule = {
      listProducts: jest.fn(async () => [product]),
      listProductCategories: jest.fn(async () => cats),
    };
    const container = {
      resolve: (k: string) =>
        k === "product" ? productModule : (base as { resolve: (k: string) => unknown }).resolve(k),
    } as never;
    return { container, rows };
  }

  it("two changes in a burst make one request, without hidden categories", async () => {
    const { container } = catalogue();
    const { fetchFn, bodies } = engine();
    global.fetch = fetchFn as never;
    await revalidateProducts(container, ["prod_1"]);
    await revalidateProducts(container, ["prod_1"]);
    await jest.advanceTimersByTimeAsync(QUIET_MS + 10);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(bodies[0]!.urlList).toEqual([
      "https://shop.example/cam",
      "https://shop.example/cctv",
      "https://shop.example/bn/cctv",
    ]);
  });
});
