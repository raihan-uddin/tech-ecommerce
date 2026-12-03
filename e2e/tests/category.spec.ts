import { expect, test } from "@playwright/test";

// Category listing smoke (#146-#150). Needs the mock Store API (E2E_MOCK=1): 30 IP cameras +
// 6 NVRs with mixed stock, call-for-price and no-photo products.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

test("sub-category page: H1, breadcrumb, JSON-LD, in-stock first, self-canonical", async ({
  page,
}) => {
  const res = await page.goto("/cctv-camera/ip-camera");
  expect(res?.status()).toBe(200);
  // No "(Month Year)" until a real "prices updated" stamp exists.
  await expect(page).toHaveTitle(/^IP Camera Price in Bangladesh \| /);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("IP Camera Price in Bangladesh");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link")).toHaveCount(
    2,
  );
  const types = await page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((els) => els.map((e) => JSON.parse(e.textContent ?? "{}")["@type"]));
  expect(types).toEqual(["BreadcrumbList", "ItemList"]);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/cctv-camera\/ip-camera$/,
  );
  const states = await page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-stock")));
  expect(states).toHaveLength(20);
  expect(states.slice(states.indexOf("out_of_stock")).every((s) => s === "out_of_stock")).toBe(
    states.includes("out_of_stock"),
  );
});

test("cards: call for price has no amount; no photo shows the placeholder; no badge out of stock", async ({
  page,
}) => {
  await page.goto("/cctv-camera/ip-camera?limit=60");
  const grid = page.getByTestId("product-grid");
  await expect(grid.getByText("Call for price").first()).toBeVisible();
  await expect(grid.getByText("Photo coming soon").first()).toBeVisible();
  await expect(grid.locator('li[data-stock="out_of_stock"]').getByText(/^-\d+%$/)).toHaveCount(0);
});

test("pagination: ?page=2 self-canonical, out of range 404, bad page 404", async ({
  page,
  request,
}) => {
  await page.goto("/cctv-camera/ip-camera?page=2");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /ip-camera\?page=2$/);
  expect((await request.get("/cctv-camera/ip-camera?page=99")).status()).toBe(404);
  expect((await request.get("/cctv-camera/ip-camera?page=abc")).status()).toBe(404);
  expect((await request.get("/no-such-category")).status()).toBe(404);
});

test("filter = noindex,follow; sort is canonical to the plain URL; unknown params are dropped", async ({
  page,
}) => {
  await page.goto("/cctv-camera/ip-camera?in_stock=1&sort=price_desc&utm_x=%3Cb%3E");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /ip-camera$/);
  await expect(page.locator('a[href*="utm_x"]')).toHaveCount(0);
  await expect(
    page.getByTestId("product-grid").locator('li[data-stock="out_of_stock"]'),
  ).toHaveCount(0);
});

test("changing the sort submits the form and keeps allowlisted params only", async ({ page }) => {
  await page.goto("/cctv-camera/ip-camera");
  await expect(page.getByLabel("Sort by")).toHaveValue("recommended");
  await page.getByLabel("Sort by").selectOption("price_asc");
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(page.getByLabel("Sort by")).toHaveValue("price_asc");
});

test("wrong parent path redirects to the one canonical URL", async ({ request }) => {
  const res = await request.get("/ip-camera", { maxRedirects: 0 });
  expect(res.status()).toBe(308);
  expect(res.headers().location).toBe("/cctv-camera/ip-camera");
});

test("Bangla listing: Bangla UI, Latin digits", async ({ page }) => {
  await page.goto("/bn/cctv-camera/ip-camera");
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await expect(page.locator("main header")).not.toContainText(/[০-৯]/);
  await expect(page.locator("main header")).toContainText("30টি পণ্য");
});
