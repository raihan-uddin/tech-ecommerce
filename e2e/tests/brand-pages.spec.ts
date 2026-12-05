import { expect, test, type Page } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Brand pages /brand/{handle} and the curated, indexable filter landing pages
// /{category path}/{brand} (technical-seo-spec §2, §5, §6; issues 311 and 704) on the mock Store
// API (E2E_MOCK=1, Store API fallback: no Meilisearch). The mock has 5 brands across IP cameras
// and NVRs; the landing pages come from the client's filter-pages.json. EN and /bn.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const canonical = (page: Page) => page.locator('link[rel="canonical"]');
const robots = (page: Page) => page.locator('meta[name="robots"]');
const titles = (page: Page) =>
  page.getByTestId("product-grid").locator(":scope > li").getByRole("heading").allTextContents();

async function jsonLdTypes(page: Page) {
  const blocks = await page.locator('main script[type="application/ld+json"]').allTextContents();
  return blocks.map((b) => (JSON.parse(b) as { "@type": string })["@type"]);
}

test("brand page: only that brand's products, own title, canonical, JSON-LD, category links", async ({
  page,
}) => {
  await page.goto("/brand/dahua");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Dahua Price in Bangladesh");
  await expect(page).toHaveTitle(/^Dahua Price in Bangladesh/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    /Buy Dahua products .* 8 products/,
  );
  await expect(canonical(page)).toHaveAttribute("href", /\/brand\/dahua$/);
  await expect(robots(page)).toHaveCount(0);
  await expect(page.locator('link[rel="alternate"][hreflang="bn"]')).toHaveAttribute(
    "href",
    /\/bn\/brand\/dahua$/,
  );
  expect(await jsonLdTypes(page)).toEqual(["BreadcrumbList", "ItemList"]);
  const names = await titles(page);
  expect(names).toHaveLength(8);
  for (const name of names) expect(name).toMatch(/^Dahua /);

  // The brand's curated category page, and back to a product list of that category only.
  const chips = main.getByRole("navigation", { name: "Dahua by category" });
  await expect(chips.getByRole("link")).toHaveText(["Dahua CCTV Camera"]);
  await expect(chips.getByRole("link")).toHaveAttribute("href", "/cctv-camera/dahua");
  expect(await axeViolations(page)).toEqual([]);
});

test("brand page: sort is canonical to the plain URL, in-stock filter is noindex, unknown brand 404", async ({
  page,
  request,
}) => {
  await page.goto("/brand/dahua?sort=price_asc&limit=40");
  await expect(canonical(page)).toHaveAttribute("href", /\/brand\/dahua$/);
  await expect(robots(page)).toHaveCount(0);
  await page.goto("/brand/dahua?in_stock=1");
  await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
  await expect(
    page.getByTestId("product-grid").locator('li[data-stock="out_of_stock"]'),
  ).toHaveCount(0);
  for (const path of ["/brand/no-such-brand", "/brand/dahua?page=2", "/brand/dahua?page=x"]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
});

test("filter landing page: indexable, self-canonical, own H1 and intro, brand applied", async ({
  page,
}) => {
  await page.goto("/cctv-camera/dahua");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Dahua CCTV Camera Price in Bangladesh",
  );
  await expect(page).toHaveTitle(/^Dahua CCTV Camera Price in Bangladesh/);
  await expect(main.getByTestId("listing-intro")).toContainText("Dahua CCTV cameras");
  await expect(canonical(page)).toHaveAttribute("href", /\/cctv-camera\/dahua$/);
  await expect(robots(page)).toHaveCount(0);
  await expect(page.locator('link[rel="alternate"][hreflang="bn"]')).toHaveAttribute(
    "href",
    /\/bn\/cctv-camera\/dahua$/,
  );
  expect(await jsonLdTypes(page)).toEqual(["BreadcrumbList", "ItemList"]);
  // In the page at every width; phones do not show the trail (issue 890).
  const crumbs = main.locator('nav[aria-label="Breadcrumb"]');
  await expect(crumbs.locator("a", { hasText: "CCTV Camera" })).toHaveAttribute(
    "href",
    "/cctv-camera",
  );
  await expect(crumbs).toContainText("Dahua");
  // Fallback listing (no facets): the brand is in the heading, not a removable chip.
  if (!process.env.E2E_MEILI) {
    await expect(main.getByRole("link", { name: "Clear all" })).toHaveCount(0);
  }
  // IP cameras only (the mock's NVRs are in another category), Dahua only.
  const names = await titles(page);
  expect(names).toHaveLength(6);
  for (const name of names) expect(name).toMatch(/^Dahua .* IP Camera$/);
  expect(await axeViolations(page)).toEqual([]);
});

test("filter landing page: sort and paging stay on it; a filter on top is noindex", async ({
  page,
}) => {
  await page.goto("/cctv-camera/dahua?sort=price_asc");
  await expect(canonical(page)).toHaveAttribute("href", /\/cctv-camera\/dahua$/);
  await expect(robots(page)).toHaveCount(0);
  // Sort and availability submit to the landing page, so the brand stays applied.
  await expect(page.locator('main form[action="/cctv-camera/dahua"]').first()).toBeAttached();
  for (const name of await titles(page)) expect(name).toMatch(/^Dahua /);

  await page.goto("/cctv-camera/dahua?in_stock=1");
  await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
  await expect(canonical(page)).toHaveAttribute("href", /\/cctv-camera\/dahua$/);
});

test("only listed combinations exist; the query form of a filter stays noindex", async ({
  page,
  request,
}) => {
  // The plain filter URL is unchanged: noindex, canonical on the category.
  await page.goto("/cctv-camera?brand=dahua");
  await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
  await expect(canonical(page)).toHaveAttribute("href", /\/cctv-camera$/);
  // Not on the list, or a brand under a path that is not its category's path.
  for (const path of ["/cctv-camera/imou", "/ip-camera/dahua", "/cctv-camera/dahua/extra"]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
  // A real sub-category still wins its URL.
  await page.goto("/cctv-camera/ip-camera");
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toHaveText(
    "IP Camera Price in Bangladesh",
  );
});

test("sub-category landing page and /bn", async ({ page }) => {
  await page.goto("/recorder/nvr/hikvision");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Hikvision NVR Price in Bangladesh",
  );
  await expect(canonical(page)).toHaveAttribute("href", /\/recorder\/nvr\/hikvision$/);
  for (const name of await titles(page)) expect(name).toMatch(/^Hikvision .* Network Video/);

  await page.goto("/bn/cctv-camera/dahua");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "বাংলাদেশে Dahua সিসিটিভি ক্যামেরা-এর দাম",
  );
  await expect(main.getByTestId("listing-intro")).toContainText("Dahua সিসিটিভি ক্যামেরা");
  await expect(canonical(page)).toHaveAttribute("href", /\/bn\/cctv-camera\/dahua$/);
  await expect(robots(page)).toHaveCount(0);

  await page.goto("/bn/brand/dahua");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("বাংলাদেশে Dahua-এর দাম");
  await expect(canonical(page)).toHaveAttribute("href", /\/bn\/brand\/dahua$/);
});

test("sitemaps: brands.xml lists brand pages; categories.xml lists the landing pages", async ({
  request,
}) => {
  const paths = async (file: string) =>
    [...(await (await request.get(file)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (m) => new URL(m[1]!).pathname,
    );
  const brands = await paths("/sitemaps/brands.xml");
  expect(brands).toEqual(expect.arrayContaining(["/brand/dahua", "/bn/brand/dahua"]));
  expect(brands).toHaveLength(10); // 5 brands with products, 2 locales
  const categories = await paths("/sitemaps/categories.xml");
  expect(categories).toEqual(
    expect.arrayContaining([
      "/cctv-camera",
      "/cctv-camera/dahua",
      "/bn/cctv-camera/dahua",
      "/cctv-camera/hikvision",
      "/cctv-camera/uniview",
      "/recorder/nvr/hikvision",
    ]),
  );
});
