import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import {
  childSitemapPath,
  collectSitemapCounts,
  emptySitemapCounts,
  refreshSitemapCounts,
  sitemapLocs,
  splitSitemapLocs,
  withSitemapLock,
  type SitemapCounts,
} from "../seo-sitemaps";

const index = `<?xml version="1.0"?>
<sitemapindex>
  <sitemap><loc>https://shop.example/sitemaps/pages.xml</loc></sitemap>
  <sitemap><loc>https://evil.example/sitemaps/products.xml</loc></sitemap>
  <sitemap><loc>https://shop.example/secret</loc></sitemap>
  <sitemap><loc>https://shop.example/sitemaps/bn.xml</loc></sitemap>
</sitemapindex>`;

const pages = `<urlset>
  <url><loc>https://shop.example/</loc></url>
  <url><loc>https://shop.example/contact</loc></url>
</urlset>`;

const products = `<urlset>
  <url><loc>https://shop.example/product/dome</loc></url>
  <url><loc>https://shop.example/bn/product/dome</loc></url>
</urlset>`;

const bangla = `<urlset>
  <url><loc>https://shop.example/bn</loc></url>
  <url><loc>https://shop.example/bn/contact</loc></url>
</urlset>`;

function fetchXml(files: Record<string, string | number>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input : input.url,
    );
    const hit = files[url.pathname];
    if (hit === undefined) return new Response("missing", { status: 404 });
    if (typeof hit === "number") return new Response("no", { status: hit });
    return new Response(hit, { status: 200 });
  }) as typeof fetch;
}

function scope(initial?: SitemapCounts) {
  const rows: { id: string; key: string; value: unknown }[] = initial
    ? [{ id: "s1", key: "seo_sitemap_counts", value: initial }]
    : [];
  const settings = {
    getSetting: jest.fn(async (key: string) => rows.find((r) => r.key === key)?.value ?? null),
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
  return {
    rows,
    scope: {
      resolve: (key: string) => {
        if (key !== SHOP_SETTINGS_MODULE) throw new Error(key);
        return settings;
      },
    } as never,
  };
}

describe("sitemap URL counts", () => {
  it("reads English and Bangla locs, and only /sitemaps files on our own address", async () => {
    const seen: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      seen.push(`${url.origin}${url.pathname}`);
      const body =
        url.pathname === "/sitemap.xml"
          ? index
          : url.pathname === "/sitemaps/pages.xml"
            ? pages
            : url.pathname === "/sitemaps/products.xml"
              ? products
              : url.pathname === "/sitemaps/bn.xml"
                ? bangla
                : null;
      if (!body) return new Response("missing", { status: 404 });
      return new Response(body, { status: 200 });
    }) as typeof fetch;

    const counted = await collectSitemapCounts("https://internal.example", fetchFn);
    expect(counted.complete).toBe(true);
    expect(counted.en).toBe(3);
    expect(counted.bn).toBe(3);
    expect(counted.files.map((f) => f.path)).toEqual([
      "/sitemaps/pages.xml",
      "/sitemaps/products.xml",
      "/sitemaps/bn.xml",
    ]);
    expect(seen.every((url) => url.startsWith("https://internal.example/"))).toBe(true);
    expect(seen.some((url) => url.includes("secret") || url.includes("evil.example"))).toBe(false);
  });

  it("does not keep a partial count when a file fails", async () => {
    const counted = await collectSitemapCounts(
      "https://internal.example",
      fetchXml({
        "/sitemap.xml": index,
        "/sitemaps/pages.xml": pages,
        "/sitemaps/products.xml": 500,
        "/sitemaps/bn.xml": bangla,
      }),
    );
    expect(counted).toEqual({ en: 0, bn: 0, files: [], complete: false });
  });

  it("stores a finished count and keeps the previous numbers when the next read fails", async () => {
    const previous: SitemapCounts = {
      ...emptySitemapCounts(),
      generated_at: "2026-12-01T00:00:00.000Z",
      complete: true,
      last_outcome: "success",
      en: 10,
      bn: 4,
      files: [{ path: "/sitemaps/pages.xml", urls: 10, ok: true }],
    };
    const { scope: okScope, rows } = scope(previous);
    const env = { STOREFRONT_INTERNAL_URL: "https://internal.example" };
    const saved = await refreshSitemapCounts(
      okScope,
      env,
      fetchXml({
        "/sitemap.xml": index,
        "/sitemaps/pages.xml": pages,
        "/sitemaps/products.xml": products,
        "/sitemaps/bn.xml": bangla,
      }),
      new Date("2026-12-18T12:00:00.000Z"),
    );
    expect(saved.status).toBe("ok");
    expect(saved.snapshot.en).toBe(3);
    expect(saved.snapshot.bn).toBe(3);
    expect(saved.snapshot.generated_at).toBe("2026-12-18T12:00:00.000Z");

    const failed = await refreshSitemapCounts(
      okScope,
      env,
      fetchXml({ "/sitemap.xml": 503 }),
      new Date("2026-12-18T13:00:00.000Z"),
    );
    expect(failed.status).toBe("unread");
    expect(failed.snapshot.en).toBe(3);
    expect(failed.snapshot.bn).toBe(3);
    expect(failed.snapshot.generated_at).toBe("2026-12-18T12:00:00.000Z");
    expect(failed.snapshot.last_outcome).toBe("failed");
    expect(failed.snapshot.last_run_at).toBe("2026-12-18T13:00:00.000Z");
    expect(rows[0]?.value).toMatchObject({ en: 3, last_outcome: "failed" });
  });

  it("fails closed when the storefront address is missing, and refuses a second count", async () => {
    const { scope: box } = scope();
    const missed = await refreshSitemapCounts(box, {}, fetch);
    expect(missed.status).toBe("no_base");
    expect(missed.snapshot.last_outcome).toBe("failed");
    expect(missed.snapshot.en).toBe(0);

    let ran = 0;
    const first = withSitemapLock(async () => {
      const second = await withSitemapLock(async () => {
        ran += 1;
        return "inner";
      });
      expect(second).toBeNull();
      return "outer";
    });
    await expect(first).resolves.toBe("outer");
    expect(ran).toBe(0);
  });

  it("parses locs and ignores addresses that are not sitemap files", () => {
    expect(sitemapLocs(`<loc>https://a.example/x</loc><loc> /bn/a </loc>`)).toEqual([
      "https://a.example/x",
      "/bn/a",
    ]);
    expect(childSitemapPath("https://evil.example/sitemaps/pages.xml")).toBe("/sitemaps/pages.xml");
    expect(childSitemapPath("https://shop.example/sitemap.xml")).toBeNull();
    expect(childSitemapPath("https://shop.example/sitemaps/../secret.xml")).toBeNull();
    expect(splitSitemapLocs(["https://shop.example/bn/a", "https://shop.example/a"])).toEqual({
      en: 1,
      bn: 1,
    });
  });
});
