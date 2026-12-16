import { expect, test } from "@playwright/test";
import { pageIndexable } from "./helpers.ts";

// Sitemaps (#264, #258, technical-seo-spec §6) against the mock Store API: indexable URLs only,
// English + /bn with hreflang where /bn is indexable.
test.skip(!process.env.E2E_MOCK, "needs the mock Store API (E2E_MOCK=1)");

const api = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const locs = (xml: string) =>
  [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);

test("index lists the pages, categories, brands, price-lists, products and bn sitemaps", async ({
  request,
}) => {
  const res = await request.get("/sitemap.xml");
  expect(res.headers()["content-type"]).toContain("xml");
  const xml = await res.text();
  expect(xml).toContain("<sitemapindex");
  expect(locs(xml)).toEqual([
    "/sitemaps/pages.xml",
    "/sitemaps/categories.xml",
    "/sitemaps/brands.xml",
    "/sitemaps/price-lists.xml",
    "/sitemaps/products.xml",
    "/sitemaps/bn.xml",
  ]);
});

test("pages: approved English info and policy pages with hreflang alternates", async ({
  request,
}) => {
  const xml = await (await request.get("/sitemaps/pages.xml")).text();
  const paths = locs(xml);
  for (const p of ["/", "/stores", "/stores/dhaka"]) expect(paths).toContain(p);
  // An info page is listed once the client's text is approved; a draft or placeholder is not.
  for (const slug of ["about", "delivery", "warranty", "privacy", "terms", "track-order"]) {
    expect(paths.includes(`/${slug}`), slug).toBe(pageIndexable(slug));
  }
  // Bangla URLs live in /sitemaps/bn.xml, while EN entries keep their hreflang alternates.
  expect(paths.some((p) => p === "/bn" || p.startsWith("/bn/"))).toBe(false);
  if (pageIndexable("privacy") && pageIndexable("privacy", "bn")) {
    expect(xml).toMatch(/hreflang="bn" href="[^"]+\/bn\/privacy"/);
    expect(xml).toMatch(/hreflang="x-default" href="[^"]+\/privacy"/);
  }
});

test("categories: every English category with products, carrying hreflang alternates", async ({
  request,
}) => {
  const xml = await (await request.get("/sitemaps/categories.xml")).text();
  const paths = locs(xml);
  for (const p of ["/cctv-camera", "/cctv-camera/ip-camera", "/recorder/nvr"]) {
    expect(paths).toContain(p);
  }
  expect(paths.some((p) => p === "/bn" || p.startsWith("/bn/"))).toBe(false);
  expect(xml).toContain('hreflang="bn"');
  expect(xml).toContain('hreflang="x-default"');
  // No products in the mock: left out, like its noindex page (issue 798).
  expect(paths).not.toContain("/display-media");
  expect(paths).not.toContain("/display-media/monitor");
});

test("bn sitemap: /bn indexable URLs only, no empty categories, no noindex products (issue 852)", async ({
  request,
}) => {
  const xml = await (await request.get("/sitemaps/bn.xml")).text();
  const paths = locs(xml);
  expect(paths.length).toBeGreaterThan(0);
  expect(paths.every((p) => p === "/bn" || p.startsWith("/bn/"))).toBe(true);
  const privacy = pageIndexable("privacy") && pageIndexable("privacy", "bn");
  expect(paths.includes("/bn/privacy")).toBe(pageIndexable("privacy", "bn"));
  for (const p of [
    "/bn",
    "/bn/stores",
    "/bn/stores/dhaka",
    "/bn/cctv-camera",
    "/bn/cctv-camera/ip-camera",
    "/bn/recorder/nvr",
    "/bn/brands",
    "/bn/brand/dahua",
    "/bn/price-list/cctv-camera",
    "/bn/price-list/nvr",
  ]) {
    expect(paths).toContain(p);
  }
  // Empty categories and English-only noindex /bn product pages stay out.
  expect(paths).not.toContain("/bn/display-media");
  expect(paths).not.toContain("/bn/display-media/monitor");
  expect(paths).not.toContain("/bn/price-list/monitor");
  expect(paths).not.toContain("/bn/hikvision-ipc2102-4mp");
  // Reciprocal hreflang alternates stay consistent (en, bn, x-default -> EN).
  const page = privacy ? "privacy" : "stores";
  expect(xml).toMatch(new RegExp(`hreflang="en" href="[^"]+/${page}"`));
  expect(xml).toMatch(new RegExp(`hreflang="bn" href="[^"]+/bn/${page}"`));
  expect(xml).toMatch(new RegExp(`hreflang="x-default" href="[^"]+/${page}"`));
});

test("price lists: one per category with a priced product, with hreflang (issue 167)", async ({
  request,
}) => {
  const xml = await (await request.get("/sitemaps/price-lists.xml")).text();
  const paths = locs(xml);
  for (const p of [
    "/price-list/cctv-camera",
    "/price-list/ip-camera",
    "/price-list/recorder",
    "/price-list/nvr",
    "/price-list/cable-connectors",
  ]) {
    expect(paths).toContain(p);
  }
  // No product in the mock: no price list (the page answers 404).
  expect(paths).not.toContain("/price-list/monitor");
  expect(paths).not.toContain("/price-list/storage");
  expect(paths.some((p) => p.startsWith("/bn/"))).toBe(false);
  expect(xml).toMatch(/hreflang="bn" href="[^"]+\/bn\/price-list\/cctv-camera"/);
  // Every listed price list is a page.
  for (const p of paths) expect((await request.get(p)).status(), p).toBe(200);
});

test("a category without products is noindex, with no hreflang set (issue 798)", async ({
  page,
}) => {
  for (const path of ["/display-media/monitor", "/bn/display-media"]) {
    await page.goto(path);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
  }
  await page.goto("/cctv-camera");
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(3);
});

test("products: indexable ones only, English only", async ({ request }) => {
  const xml = await (await request.get("/sitemaps/products.xml")).text();
  const paths = locs(xml);
  const { products } = (await (
    await request.get(`${api}/store/products?limit=1000&fields=handle,metadata`, {
      headers: { "x-publishable-api-key": "pk_mock" },
    })
  ).json()) as {
    products: {
      handle: string;
      metadata?: {
        seo_noindex?: boolean;
        manufacturer_discontinued?: boolean;
        redirect_to_successor?: boolean;
        successor_id?: string;
        canonical_url?: string;
      } | null;
    }[];
  };
  const redirected = (p: (typeof products)[number]) =>
    p.metadata?.manufacturer_discontinued === true &&
    p.metadata?.redirect_to_successor === true &&
    Boolean(p.metadata?.successor_id);
  const noindex = products
    .filter((p) => p.metadata?.seo_noindex === true || redirected(p))
    .map((p) => `/${p.handle}`);
  const indexable = products
    // A canonical override points at another page: only canonical URLs are listed (issue 304).
    .filter((p) => p.metadata?.seo_noindex !== true && !redirected(p) && !p.metadata?.canonical_url)
    .map((p) => `/${p.handle}`);
  expect(noindex.length).toBeGreaterThan(0);
  expect(paths.sort()).toEqual(indexable.sort());
  expect(paths.some((p) => p.startsWith("/bn/"))).toBe(false);
});

test("robots.txt lists both the sitemap index and the Bangla sitemap on production hosts (issue 852)", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const canonical = await page.locator('head link[rel="canonical"]').getAttribute("href");
  const prodHost = new URL(canonical!).host;
  const res = await request.get("/robots.txt", { headers: { host: prodHost } });
  expect(res.status()).toBe(200);
  const text = await res.text();
  expect(text).toContain(`Sitemap: https://${prodHost}/sitemap.xml`);
  expect(text).toContain(`Sitemap: https://${prodHost}/sitemaps/bn.xml`);
});

test("product pages: no /bn hreflang while /bn product pages are noindex (#258)", async ({
  page,
}) => {
  await page.goto("/hikvision-ipc2102-4mp");
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/hikvision-ipc2102-4mp$/,
  );
});
