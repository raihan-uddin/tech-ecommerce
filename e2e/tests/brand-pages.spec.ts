import { expect, test, type Page } from "@playwright/test";
import { axeViolations, hasFilterPage } from "./helpers.ts";

// Brand pages /brand/{handle} and the curated, indexable filter landing pages
// /{category path}/{brand} (technical-seo-spec §2, §5, §6; issues 311 and 704) on the mock Store
// API (E2E_MOCK=1, Store API fallback: no Meilisearch). The mock has 5 brands across IP cameras
// and NVRs; the landing pages come from the mock's GET /store/filter-pages. EN and /bn.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

// The landing pages these tests open. Without them on the shop's list (the mock's
// GET /store/filter-pages) they are 404 and nothing links to them, so the tests would skip.
const landing = hasFilterPage("cctv-camera", "dahua") && hasFilterPage("nvr", "hikvision");
const NO_LANDING = "the shop has no landing pages for these brands (GET /store/filter-pages)";

const canonical = (page: Page) => page.locator('link[rel="canonical"]');
const robots = (page: Page) => page.locator('meta[name="robots"]');
const titles = (page: Page) =>
  page.getByTestId("product-grid").locator(":scope > li").getByRole("heading").allTextContents();

async function jsonLdTypes(page: Page) {
  const blocks = await page.locator('main script[type="application/ld+json"]').allTextContents();
  return blocks.map((b) => (JSON.parse(b) as { "@type": string })["@type"]);
}

/** The page fits the viewport: Bangla must not widen it (issue 892). */
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth <= doc.clientWidth + 1;
    }),
  ).toBe(true);
}

test("brand page: only that brand's products, own title, canonical, JSON-LD, category links", async ({
  page,
  isMobile,
}) => {
  await page.goto("/brand/dahua");
  const main = page.locator("main");
  const h1 = main.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText("Dahua Price in Bangladesh");
  await expect(h1).toBeVisible();
  await expect(page).toHaveTitle(/^Dahua Price in Bangladesh/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    // Only what the catalogue backs (#164): the count and the categories, no price or warranty claim.
    /^Dahua price in Bangladesh at .+: 8 products in IP Camera and NVR\./,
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

  // Home › Brands › Dahua. Brands is the A–Z index.
  await expect(
    main.locator('nav[aria-label="Breadcrumb"]').getByRole("link", { name: "Brands" }),
  ).toHaveAttribute("href", "/brands");

  const stats = main.locator("header dl");
  await expect(stats.locator("dt").nth(0)).toHaveText("8");
  await expect(stats.locator("dd").nth(0)).toHaveText("products");
  // The category count is the number of the brand's curated category pages (none: no count).
  await expect(stats.locator("dt")).toHaveCount(landing ? 2 : 1);
  if (landing) {
    await expect(stats.locator("dt").nth(1)).toHaveText("1");
    await expect(stats.locator("dd").nth(1)).toHaveText("category");
  }
  // M27 has no logo tile. Desktop shows the name when the brand has no logo file.
  const logoTile = main.locator("header div.bg-surface-card");
  if (isMobile) await expect(logoTile).toBeHidden();
  else await expect(logoTile).toContainText("Dahua");

  await expect(main.getByRole("heading", { level: 2, name: "Dahua products" })).toBeVisible();

  // The brand's curated category page, and back to a product list of that category only.
  // The caption is "See all"; the accessible name says which list it opens.
  const chips = main.getByRole("navigation", { name: "Shop Dahua by category" });
  await expect(chips.getByRole("link")).toHaveCount(landing ? 1 : 0);
  if (landing) {
    await expect(chips.getByRole("link")).toHaveText(["Dahua CCTV Camera See all"]);
    await expect(chips.getByRole("link")).toHaveAttribute("href", "/cctv-camera/dahua");
    await expect(chips.getByRole("link")).toHaveAccessibleName("Dahua CCTV Camera See all");
  }

  // No claim without data (#165): Dahua has no tick, no series, one product sold (too few for a
  // ranking) and no pick of its own. No survey or warranty stat either.
  await expect(main).not.toContainText(/official\b.*\bpartner/i);
  await expect(main).not.toContainText(/genuine/i);
  await expect(main).not.toContainText("Free site survey");
  await expect(main).not.toContainText(/best-selling|recommended dahua products/i);
  await expect(main.getByTestId("brand-badges")).toHaveCount(0);
  await expect(main.getByTestId("brand-best-sellers")).toHaveCount(0);
  await expect(main.getByRole("navigation", { name: "Dahua series" })).toHaveCount(0);
  await noOverflow(page);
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

test("brand hub (#165): ticked badges, series chips and best-sellers from delivered orders", async ({
  page,
  isMobile,
}) => {
  await page.goto("/brand/hikvision");
  const main = page.locator("main");
  // Both ticks set in admin: both badges, inside the hero above the H1.
  const badges = main.getByTestId("brand-badges");
  await expect(badges.getByRole("listitem")).toHaveText([
    "✓ Genuine Hikvision products in Bangladesh",
    "✓ Official Hikvision partner",
  ]);
  await expect(main.locator("header").getByTestId("brand-badges")).toBeVisible();

  const series = main.getByRole("navigation", { name: "Hikvision series" });
  await expect(series.getByRole("link")).toHaveText(["AcuSense", "Recorders"]);
  await expect(series.getByRole("link", { name: "AcuSense" })).toHaveAttribute(
    "href",
    "/search?q=acusense",
  );
  await expect(series.getByRole("link", { name: "Recorders" })).toHaveAttribute(
    "href",
    "/recorder/nvr?brand=hikvision",
  );

  // Ranked by delivered units; the out-of-stock best-seller is left out; five cards (four on phones).
  const best = main.getByTestId("brand-best-sellers");
  await expect(
    best.getByRole("heading", { level: 2, name: "Best-selling Hikvision products" }),
  ).toBeVisible();
  await expect(best).toContainText("Ranked by delivered orders in the last 30 days");
  const cards = best.getByTestId("product-grid").locator(":scope > li");
  // `h3` (not the heading role): the fifth card is hidden on phones but still in the page.
  await expect(cards.locator("h3")).toHaveText([
    "Hikvision IPC2102-4MP IP Camera",
    "Hikvision IPC2117-4MP IP Camera",
    "Hikvision IPC2122-3MP IP Camera",
    "Hikvision IPC2107-3MP IP Camera",
    "Hikvision IPC2127-2MP IP Camera",
  ]);
  await expect(cards.nth(4)).toBeVisible({ visible: !isMobile });
  await expect(best).not.toContainText("IPC2112");
  // JSON-LD unchanged: one breadcrumb and the listing's ItemList.
  expect(await jsonLdTypes(page)).toEqual(["BreadcrumbList", "ItemList"]);
  await noOverflow(page);
  expect(await axeViolations(page)).toEqual([]);
});

test("brand hub (#165) /bn: Bangla badges and series label, Latin digits", async ({ page }) => {
  await page.goto("/bn/brand/hikvision");
  const main = page.locator("main");
  await expect(main.getByTestId("brand-badges").getByRole("listitem")).toHaveText([
    "✓ বাংলাদেশে আসল Hikvision পণ্য",
    "✓ Hikvision-এর অফিসিয়াল পার্টনার",
  ]);
  const series = main.getByRole("navigation", { name: "Hikvision সিরিজ" });
  // The Bangla label where staff wrote one, else the English one; links keep /bn.
  await expect(series.getByRole("link")).toHaveText(["অ্যাকুসেন্স", "Recorders"]);
  await expect(series.getByRole("link").first()).toHaveAttribute("href", "/bn/search?q=acusense");
  const best = main.getByTestId("brand-best-sellers");
  await expect(best).toContainText("গত 30 দিনে ডেলিভারি হওয়া অর্ডার অনুযায়ী সাজানো");
  await noOverflow(page);
  expect(await axeViolations(page)).toEqual([]);
});

test("brand hub (#165): no sales, the shop's own pick as Recommended; no badges without a tick", async ({
  page,
}) => {
  await page.goto("/brand/uniview");
  const main = page.locator("main");
  await expect(main.getByTestId("brand-badges")).toHaveCount(0);
  await expect(main).not.toContainText(/official\b.*\bpartner|genuine|best-selling/i);
  const best = main.getByTestId("brand-best-sellers");
  await expect(
    best.getByRole("heading", { level: 2, name: "Recommended Uniview products" }),
  ).toBeVisible();
  await expect(best).toContainText("Picked by our team");
  // The pick's out-of-stock product is left out.
  await expect(
    best.getByTestId("product-grid").locator(":scope > li").getByRole("heading"),
  ).toHaveText(["Uniview IPC2106-2MP IP Camera", "Uniview IPC2111-4MP IP Camera"]);
});

test("filter landing page: indexable, self-canonical, own H1 and intro, brand applied", async ({
  page,
}) => {
  test.skip(!landing, NO_LANDING);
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
  // The brand is an applied filter with a removable chip, with the search index or without it
  // (the Store API fallback has brand and price filters too).
  await expect(
    main
      .getByRole("navigation", { name: "Active filters" })
      .getByRole("link", { name: "Remove filter: Dahua" }),
  ).toBeVisible();
  // IP cameras only (the mock's NVRs are in another category), Dahua only.
  const names = await titles(page);
  expect(names).toHaveLength(6);
  for (const name of names) expect(name).toMatch(/^Dahua .* IP Camera$/);
  expect(await axeViolations(page)).toEqual([]);
});

test("filter landing page: sort and paging stay on it; a filter on top is noindex", async ({
  page,
}) => {
  test.skip(!landing, NO_LANDING);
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
  test.skip(!landing, NO_LANDING);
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
  const bnTitle = main.getByRole("heading", { level: 1 });
  await expect(bnTitle).toHaveText("বাংলাদেশে Dahua-এর দাম");
  await expect(bnTitle).toBeVisible();
  await expect(canonical(page)).toHaveAttribute("href", /\/bn\/brand\/dahua$/);
  await expect(
    main.locator('nav[aria-label="আপনি এখানে আছেন"]').getByRole("link", { name: "ব্র্যান্ড" }),
  ).toHaveAttribute("href", "/bn/brands");
  const bnChips = main.getByRole("navigation", { name: "ক্যাটাগরি অনুযায়ী Dahua" });
  await expect(bnChips.getByRole("link")).toHaveCount(1);
  await expect(bnChips.getByRole("link")).toHaveAttribute("href", "/bn/cctv-camera/dahua");
  await expect(bnChips.getByRole("link")).toHaveAccessibleName("Dahua সিসিটিভি ক্যামেরা সব দেখুন");
  await expect(main.getByRole("heading", { level: 2, name: "Dahua-এর পণ্য" })).toBeVisible();
  await expect(main).not.toContainText("Official Partner");
  await noOverflow(page);
});

test("all brands: A–Z index, real counts, search is noindex, /bn", async ({ page }) => {
  await page.goto("/brands");
  const main = page.locator("main");
  const h1 = main.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText("All Brands");
  await expect(h1).toBeVisible();
  await expect(main).toContainText("Shop from 5 brands");
  await expect(main.getByRole("link", { name: "Dahua 8 products", exact: true })).toHaveAttribute(
    "href",
    "/brand/dahua",
  );
  await expect(main.getByRole("link", { name: "Brands starting with D" })).toHaveAttribute(
    "href",
    "#brand-letter-D",
  );
  // A letter with no brand is text, not a link to an empty group.
  await expect(main.getByRole("link", { name: "Brands starting with A" })).toHaveCount(0);
  await expect(main).not.toContainText("Official Partner");
  await expect(main).not.toContainText("320+");
  await expect(canonical(page)).toHaveAttribute("href", /\/brands$/);
  await expect(robots(page)).toHaveCount(0);
  expect(await jsonLdTypes(page)).toEqual(["BreadcrumbList", "ItemList"]);
  await noOverflow(page);
  expect(await axeViolations(page)).toEqual([]);

  await page.goto("/brands?q=dah");
  await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
  await expect(canonical(page)).toHaveAttribute("href", /\/brands$/);
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
  await expect(main.getByRole("link", { name: "Dahua 8 products", exact: true })).toBeVisible();
  await expect(main.getByRole("link", { name: /Hikvision/ })).toHaveCount(0);

  await page.goto("/bn/brands");
  const bnTitle = main.getByRole("heading", { level: 1 });
  await expect(bnTitle).toHaveText("সব ব্র্যান্ড");
  await expect(bnTitle).toBeVisible();
  await expect(main).toContainText("5টি ব্র্যান্ড থেকে কিনুন");
  await expect(main.getByRole("link", { name: "Dahua 8 পণ্য", exact: true })).toHaveAttribute(
    "href",
    "/bn/brand/dahua",
  );
  await expect(main.getByRole("link", { name: "D দিয়ে শুরু হওয়া ব্র্যান্ড" })).toHaveAttribute(
    "href",
    "#brand-letter-D",
  );
  await expect(canonical(page)).toHaveAttribute("href", /\/bn\/brands$/);
  await expect(robots(page)).toHaveCount(0);
  await noOverflow(page);
  expect(await axeViolations(page)).toEqual([]);
});

// Issue 1279: with JS the list narrows as you type, with no navigation; Enter still submits the
// noindex `?q=` page.
// Issue 166: one letter track. The letter in view is marked; a jump lands on the letter tile
// with nothing (sticky header on desktop, sticky letter bar below lg) covering it.
test("all brands: letter bar marks the current letter and jumps clear of the sticky bars", async ({
  page,
  isMobile,
}) => {
  const uncovered = (id: string) =>
    page.locator(`#${id}`).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 2);
      return (
        r.top >= 0 && r.bottom <= window.innerHeight && !!hit && (hit === el || el.contains(hit))
      );
    });

  for (const [prefix, navName, dName] of [
    ["", "Brands by letter", "Brands starting with D"],
    ["/bn", "অক্ষর অনুযায়ী ব্র্যান্ড", "D দিয়ে শুরু হওয়া ব্র্যান্ড"],
  ] as const) {
    await page.goto(`${prefix}/brands`);
    const nav = page.getByRole("navigation", { name: navName });
    const d = nav.getByRole("link", { name: dName });
    await d.click();
    await expect(page).toHaveURL(/#brand-letter-D$/);
    await expect(d).toHaveAttribute("aria-current", "location");
    await expect(nav.locator('[aria-current="location"]')).toHaveCount(1);
    await expect
      .poll(() => uncovered("brand-letter-D"), { message: `${prefix} D tile` })
      .toBe(true);
    await noOverflow(page);
  }

  if (isMobile) {
    // Below lg the bar sticks to the top once the page scrolls past it.
    await page.goto("/brands");
    const nav = page.getByRole("navigation", { name: "Brands by letter" });
    await page.evaluate(() => window.scrollBy(0, 1200));
    await expect.poll(async () => Math.round((await nav.boundingBox())!.y)).toBeLessThanOrEqual(1);
    await noOverflow(page);
  }
});

test("all brands: typing filters the list in the browser, empty state, live count", async ({
  page,
}) => {
  await page.goto("/brands");
  const main = page.locator("main");
  const search = main.getByRole("searchbox", { name: "Search brands" });
  const links = main.getByRole("link", { name: /products?$/ });
  await expect(links).toHaveCount(5);
  await search.pressSequentially("hik");
  await expect(page).toHaveURL(/\/brands$/);
  await expect(links).toHaveCount(1);
  await expect(main.getByRole("link", { name: /^Hikvision/ })).toBeVisible();
  await expect(main.getByRole("status").filter({ hasText: "found" })).toHaveText("1 brand found");
  // The letters of hidden groups lose their jump link.
  await expect(main.getByRole("link", { name: "Brands starting with D" })).toBeHidden();
  await expect(main.getByRole("link", { name: "Brands starting with H" })).toBeVisible();

  await search.fill("zzzz");
  await expect(links).toHaveCount(0);
  await expect(main.getByText("No brand matches “zzzz”.")).toBeVisible();
  await expect(main.getByRole("status").filter({ hasText: "found" })).toHaveText("0 brands found");

  await search.fill("");
  await expect(links).toHaveCount(5);
  await expect(main.getByText("No brand matches")).toBeHidden();

  // No-JS fallback: Enter still goes to the server search.
  await search.fill("dah");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/brands\?q=dah$/);
  await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
});

test("sitemaps: brands.xml lists EN brand pages; categories.xml lists EN landing pages; bn.xml lists /bn", async ({
  request,
}) => {
  const paths = async (file: string) =>
    [...(await (await request.get(file)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (m) => new URL(m[1]!).pathname,
    );
  const brands = await paths("/sitemaps/brands.xml");
  expect(brands).toEqual(expect.arrayContaining(["/brands", "/brand/dahua"]));
  expect(brands).toHaveLength(6); // /brands plus 5 EN brands with products
  const categories = await paths("/sitemaps/categories.xml");
  expect(categories).toContain("/cctv-camera");
  // A landing page is listed exactly when it is on the shop's list (GET /store/filter-pages).
  for (const [category, brand, path] of [
    ["cctv-camera", "dahua", "/cctv-camera/dahua"],
    ["cctv-camera", "hikvision", "/cctv-camera/hikvision"],
    ["cctv-camera", "uniview", "/cctv-camera/uniview"],
    ["nvr", "hikvision", "/recorder/nvr/hikvision"],
  ] as const) {
    expect(categories.includes(path), path).toBe(hasFilterPage(category, brand));
  }
  const bn = await paths("/sitemaps/bn.xml");
  expect(bn).toEqual(expect.arrayContaining(["/bn/brands", "/bn/brand/dahua"]));
  expect(bn.includes("/bn/cctv-camera/dahua")).toBe(landing);
});
