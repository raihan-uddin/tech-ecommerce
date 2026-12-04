import { expect, test } from "@playwright/test";

// Home smoke (#136 #137 #140 #143). Data checks need the mock Store API (E2E_MOCK=1).
test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");
const mock = !!process.env.E2E_MOCK;

test("hero is the server-rendered H1 with a category CTA", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  test.skip(!mock, "needs categories");
  await expect(page.locator("main section").first().getByRole("link").first()).toHaveAttribute(
    "href",
    "/cctv-camera",
  );
});

test("title: the shop's name and what it sells, in both languages (issue 800)", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/^\S.* \| CCTV, security and IT products in Bangladesh$/);
  await page.goto("/bn");
  await expect(page).toHaveTitle(/^\S.* \| বাংলাদেশে সিসিটিভি, সিকিউরিটি ও আইটি পণ্য$/);
});

// Issue 885 (Figma 198:386): the footer's service strip is on every page, home included, where
// the trust strip under the category tiles shows too.
test("service highlights: home has its trust strip and the footer strip; other pages the footer strip", async ({
  page,
}) => {
  for (const [path, strip, band] of [
    ["/", "Our service", "Why shop with us"],
    ["/bn", "আমাদের সেবা", "কেন আমাদের কাছ থেকে কিনবেন"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("region", { name: strip })).toBeVisible();
    await expect(page.getByRole("region", { name: band })).toBeVisible();
    await expect(page.getByRole("region", { name: band }).getByRole("listitem")).toHaveCount(5);
  }
  await page.goto("/cart");
  await expect(page.getByRole("region", { name: "Our service" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Why shop with us" })).toBeVisible();
});

test("category tiles link to category URLs", async ({ page }) => {
  test.skip(!mock, "needs categories");
  await page.goto("/bn");
  const tiles = page.getByRole("region", { name: "ক্যাটাগরি অনুযায়ী কিনুন" }).getByRole("link");
  await expect(tiles.first()).toHaveAttribute("href", /^\/bn\/[a-z0-9-]+(\/[a-z0-9-]+)?$/);
});

test("featured: indexable only, in stock first, out-of-stock without discount badge", async ({
  page,
}) => {
  test.skip(!mock, "needs products");
  await page.goto("/");
  // The first tab's panel (the other tabs' panels are hidden).
  const grid = page
    .getByRole("region", { name: "Featured Products" })
    .getByRole("tabpanel")
    .getByTestId("product-grid");
  const states = await grid
    .locator(":scope > li")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-stock")));
  expect(states.length).toBeGreaterThan(0);
  const firstOut = states.indexOf("out_of_stock");
  if (firstOut >= 0) expect(states.slice(firstOut).every((s) => s === "out_of_stock")).toBe(true);
  // Admin-flagged products (mock: 6 and 30) come first; 12 cards.
  expect(states).toHaveLength(12);
  await expect(grid.locator(":scope > li").first()).toContainText(/IPC2106|NVR4130/);
  // Mock: products with needs_photo are also seo_noindex, so none shows the placeholder here.
  await expect(grid.getByText("Photo coming soon")).toHaveCount(0);
  await expect(grid.locator('li[data-stock="out_of_stock"]').getByText(/^-\d+%$/)).toHaveCount(0);
});

test("product tabs: first tab server-rendered, tabs switch by click and arrow keys (issue 143)", async ({
  page,
  request,
}) => {
  test.skip(!mock, "needs products");
  // Without JavaScript: the tab list and the first panel's cards are in the HTML.
  const html = await (await request.get("/")).text();
  expect(html).toMatch(/role="tab"[^>]*aria-selected="true"/);
  expect(html).toContain('data-testid="product-grid"');

  await page.goto("/");
  const region = page.getByRole("region", { name: "Featured Products" });
  const tabs = region.getByRole("tab");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  // New arrivals: nothing out of stock.
  await region.getByRole("tab", { name: "New Arrivals" }).click();
  await expect(region.getByRole("tab", { name: "New Arrivals" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const cards = region.getByRole("tabpanel").getByTestId("product-grid").locator(":scope > li");
  await expect(cards.first()).toBeVisible();
  expect(
    await cards.evaluateAll((els) => els.map((e) => e.getAttribute("data-stock"))),
  ).not.toContain("out_of_stock");
  // A category tab: its products, and a link to the whole category.
  await page.keyboard.press("ArrowRight");
  await expect(region.getByRole("tab", { name: "CCTV Camera" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(region.getByRole("tabpanel").getByRole("article").first()).toContainText(
    "IP Camera",
  );
  await expect(
    region.getByRole("tabpanel").getByRole("link", { name: "View all in CCTV Camera" }),
  ).toHaveAttribute("href", "/cctv-camera");
});

test("trust strip: the store's service highlights, in Bangla on /bn (issue 140)", async ({
  page,
}) => {
  await page.goto("/");
  const strip = page.getByRole("region", { name: "Our service" });
  await expect(strip.getByRole("listitem").first()).toBeVisible();
  // The e2e build is a client that installs; a client without installation gets no such item.
  await expect(strip.getByText("Installation", { exact: true })).toBeVisible();
  await page.goto("/bn");
  await expect(
    page.getByRole("region", { name: "আমাদের সেবা" }).getByText("ইনস্টলেশন"),
  ).toBeVisible();
});

test("promo banners link to categories that exist (issue 140)", async ({ page, request }) => {
  test.skip(!mock, "needs categories");
  for (const prefix of ["", "/bn"]) {
    await page.goto(prefix || "/");
    const links = page
      .getByRole("region", { name: prefix ? "জনপ্রিয় পণ্য" : "Popular picks" })
      .getByRole("link");
    const hrefs = await links.evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(href.startsWith(`${prefix}/`)).toBe(true);
      expect((await request.get(href)).status()).toBe(200);
    }
  }
});

test("info pages end their title with the same shop name as every other page (issue 800)", async ({
  page,
}) => {
  await page.goto("/search?q=camera");
  await expect(page).toHaveTitle(/ \| \S/);
  const name = (await page.title()).split(" | ").at(-1)!;
  for (const [path, start] of [
    ["/about", "About us"],
    ["/terms", "Terms and conditions"],
    ["/bn/about", "আমাদের সম্পর্কে"],
  ] as const) {
    await page.goto(path);
    await expect(page).toHaveTitle(`${start} | ${name}`);
  }
});
