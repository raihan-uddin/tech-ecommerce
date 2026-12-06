import { expect, test } from "@playwright/test";

// Sitemaps (#264, #258, technical-seo-spec §6) against the mock Store API: indexable URLs only,
// English + /bn with hreflang where /bn is indexable.
test.skip(!process.env.E2E_MOCK, "needs the mock Store API (E2E_MOCK=1)");

const api = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const locs = (xml: string) =>
  [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);

test("index lists the pages, categories, brands and products sitemaps", async ({ request }) => {
  const res = await request.get("/sitemap.xml");
  expect(res.headers()["content-type"]).toContain("xml");
  const xml = await res.text();
  expect(xml).toContain("<sitemapindex");
  expect(locs(xml)).toEqual([
    "/sitemaps/pages.xml",
    "/sitemaps/categories.xml",
    "/sitemaps/brands.xml",
    "/sitemaps/products.xml",
  ]);
});

test("pages: approved info and policy pages in English and Bangla with hreflang", async ({
  request,
}) => {
  const xml = await (await request.get("/sitemaps/pages.xml")).text();
  const paths = locs(xml);
  for (const p of [
    "/about",
    "/delivery",
    "/warranty",
    "/privacy",
    "/terms",
    "/track-order",
    "/stores",
    "/stores/dhaka",
  ]) {
    expect(paths).toContain(p);
    expect(paths).toContain(`/bn${p}`);
  }
  expect(xml).toMatch(/hreflang="bn" href="[^"]+\/bn\/privacy"/);
});

test("categories: every category with products in English and Bangla with hreflang", async ({
  request,
}) => {
  const xml = await (await request.get("/sitemaps/categories.xml")).text();
  const paths = locs(xml);
  for (const p of [
    "/cctv-camera",
    "/bn/cctv-camera",
    "/cctv-camera/ip-camera",
    "/bn/recorder/nvr",
  ]) {
    expect(paths).toContain(p);
  }
  expect(xml).toContain('hreflang="x-default"');
  // A renamed landing (issue 1050) is listed at the new path. Its parent has the product, so
  // the parent is listed too. The empty sibling stays out, and the old path is not listed.
  expect(paths).toContain("/display-media");
  expect(paths).toContain("/display-media/new-brand-land/hikvision");
  expect(paths).toContain("/bn/display-media/new-brand-land/hikvision");
  expect(paths).not.toContain("/old-brand-land/hikvision");
  expect(paths).not.toContain("/bn/old-brand-land/hikvision");
  expect(paths).not.toContain("/display-media/monitor");
  expect(paths).not.toContain("/bn/display-media/monitor");
});

test("a category without products is noindex, with no hreflang set (issue 798)", async ({
  page,
}) => {
  for (const path of ["/display-media/monitor", "/bn/office"]) {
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
  ).json()) as { products: { handle: string; metadata?: { seo_noindex?: boolean } | null }[] };
  const noindex = products
    .filter((p) => p.metadata?.seo_noindex === true)
    .map((p) => `/${p.handle}`);
  const indexable = products
    .filter((p) => p.metadata?.seo_noindex !== true)
    .map((p) => `/${p.handle}`);
  expect(noindex.length).toBeGreaterThan(0);
  expect(paths.sort()).toEqual(indexable.sort());
  expect(paths.some((p) => p.startsWith("/bn/"))).toBe(false);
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
