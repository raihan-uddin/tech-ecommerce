import { expect, test, type Page } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Attribute-value filter pages (issue 859, technical-seo-spec §5) on the mock Store API
// (E2E_MOCK=1, no Meilisearch). /cctv-camera/3mp is published with title and H1 overrides.
// /cctv-camera/audio-true is unpublished. EN and /bn. The same spec runs for each client build.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const canonical = (page: Page) => page.locator('link[rel="canonical"]');
const robots = (page: Page) => page.locator('meta[name="robots"]');
const titles = (page: Page) =>
  page.getByTestId("product-grid").locator(":scope > li").getByRole("heading").allTextContents();

async function jsonLdTypes(page: Page) {
  const blocks = await page.locator('main script[type="application/ld+json"]').allTextContents();
  return blocks.map((b) => (JSON.parse(b) as { "@type": string })["@type"]);
}

test("attribute page: overridden title and H1, self-canonical, filtered products, JSON-LD", async ({
  page,
}) => {
  await page.goto("/cctv-camera/3mp");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("3MP CCTV cameras");
  await expect(page).toHaveTitle(/^3MP CCTV Camera Price in Bangladesh/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    /3MP CCTV cameras with prices in Bangladesh/,
  );
  await expect(main.getByTestId("listing-intro")).toContainText("3MP CCTV cameras for homes");
  await expect(canonical(page)).toHaveAttribute("href", /\/cctv-camera\/3mp$/);
  await expect(robots(page)).toHaveCount(0);
  await expect(page.locator('link[rel="alternate"][hreflang="bn"]')).toHaveAttribute(
    "href",
    /\/bn\/cctv-camera\/3mp$/,
  );
  expect(await jsonLdTypes(page)).toEqual(["BreadcrumbList", "ItemList"]);
  const crumbs = main.locator('nav[aria-label="Breadcrumb"]');
  await expect(crumbs.locator("a", { hasText: "CCTV Camera" })).toHaveAttribute(
    "href",
    "/cctv-camera",
  );
  await expect(crumbs).toContainText("3MP");
  await expect(
    main
      .getByRole("navigation", { name: "Active filters" })
      .getByRole("link", { name: "Remove filter: 3 MP" }),
  ).toBeVisible();
  const names = await titles(page);
  expect(names.length).toBeGreaterThan(0);
  for (const name of names) expect(name).toMatch(/3MP/);
  await expect(
    page.getByTestId("category-prices").getByRole("link", { name: "Full price list" }),
  ).toHaveAttribute("href", "/price-list/cctv-camera?attr_resolution_mp=3");
  expect(await axeViolations(page)).toEqual([]);
});

test("attribute page: extra filter canonicalises to the category; in-stock stays on the page", async ({
  page,
}) => {
  await page.goto("/cctv-camera/3mp?brand=dahua");
  await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
  await expect(canonical(page)).toHaveAttribute("href", /\/cctv-camera$/);

  await page.goto("/cctv-camera/3mp?in_stock=1");
  await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
  await expect(canonical(page)).toHaveAttribute("href", /\/cctv-camera\/3mp$/);
});

test("attribute page: Bangla uses the built-in heading when that language has no override", async ({
  page,
}) => {
  await page.goto("/bn/cctv-camera/3mp");
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toHaveText(
    "বাংলাদেশে 3MP সিসিটিভি ক্যামেরা-এর দাম",
  );
  await expect(page).toHaveTitle(/বাংলাদেশে 3MP সিসিটিভি ক্যামেরা-এর দাম/);
  await expect(canonical(page)).toHaveAttribute("href", /\/bn\/cctv-camera\/3mp$/);
  await expect(robots(page)).toHaveCount(0);
  await expect(page.locator("main").getByTestId("listing-intro")).toContainText(
    "3MP সিসিটিভি ক্যামেরা",
  );
});

test("unpublished attribute page is noindex and canonical to the category; an unknown slug is 404", async ({
  page,
  request,
}) => {
  expect((await request.get("/cctv-camera/audio-true")).status()).toBe(200);
  await page.goto("/cctv-camera/audio-true");
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toHaveText(
    "Yes CCTV Camera Price in Bangladesh",
  );
  await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
  await expect(canonical(page)).toHaveAttribute("href", /\/cctv-camera$/);
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
  const names = await titles(page);
  expect(names.length).toBeGreaterThan(0);

  expect((await request.get("/cctv-camera/99mp")).status()).toBe(404);
});

test("sitemap lists the published attribute page and leaves the unpublished one out", async ({
  request,
}) => {
  const paths = async (file: string) =>
    [...(await (await request.get(file)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (m) => new URL(m[1]!).pathname,
    );
  const categories = await paths("/sitemaps/categories.xml");
  expect(categories).toContain("/cctv-camera/3mp");
  expect(categories).not.toContain("/cctv-camera/audio-true");
  const bn = await paths("/sitemaps/bn.xml");
  expect(bn).toContain("/bn/cctv-camera/3mp");
  expect(bn).not.toContain("/bn/cctv-camera/audio-true");
});
