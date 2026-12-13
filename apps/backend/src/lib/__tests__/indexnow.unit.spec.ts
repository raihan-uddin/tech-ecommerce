import {
  COOLDOWN_MS,
  ENDPOINT,
  flushIndexNow,
  indexNowKey,
  LOG_KEY,
  nextLog,
  queueIndexNow,
  resetIndexNow,
  sitemapUrls,
  URLS_PER_CALL,
} from "../indexnow";
import { indexNowUrls, productIndexable } from "../storefront-revalidate";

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
  afterEach(() => resetIndexNow());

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
