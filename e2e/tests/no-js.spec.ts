import { expect, test } from "@playwright/test";

// Category and product pages must show their key content without JavaScript (issue 260): the
// server renders it, so a crawler or a phone that blocks scripts still sees what is for sale.
// Needs the mock Store API (E2E_MOCK=1).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

test.use({ javaScriptEnabled: false });

for (const [name, prefix] of [
  ["EN", ""],
  ["বাংলা", "/bn"],
] as const) {
  test(`${name} product page shows title and price with JavaScript off`, async ({ page }) => {
    const res = await page.goto(`${prefix}/uniview-ipc2101-3mp`);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Uniview IPC2101-3MP IP Camera",
    );
    // The price is in the HTML for each layout (compact below desktop, boxes on desktop).
    await expect(
      page.locator("main").getByText("৳2,350").filter({ visible: true }).first(),
    ).toBeVisible();
  });

  test(`${name} category page shows its product list with JavaScript off`, async ({ page }) => {
    const res = await page.goto(`${prefix}/cctv-camera/ip-camera`);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const items = page.getByTestId("product-grid").locator(":scope > li");
    await expect(items).toHaveCount(20);
    // Each card links to its product and shows a name and a price.
    const first = items.first();
    await expect(first.getByRole("link").first()).toHaveAttribute("href", /\/[a-z0-9-]+$/);
    await expect(first).toContainText(/\S/);
    await expect(page.getByTestId("product-grid")).toContainText("৳");
  });
}

// The desktop mega menu without JavaScript (issue 1455): hovering a category shows its panel,
// with its Top brands links and the footer's link to the category page. The other columns need
// JavaScript (they load on demand).
test("desktop mega menu: a category's panel links its page with JavaScript off", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the category bar is desktop only");
  await page.goto("/");
  const item = page.locator("#category-nav li[data-has-panel]").first();
  await item.locator("[data-mega-trigger]").hover();
  const panel = item.locator("[data-mega-panel]");
  await expect(panel).toBeVisible();
  await expect(panel.locator("[data-mega-column]")).toHaveCount(1);
  await expect(panel.locator("[data-mega-column] a").first()).toBeVisible();
  await panel.locator("[data-mega-footer] a").click();
  await expect(page).toHaveURL(/\/cctv-camera$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

// Phones have no filter sheet without JavaScript, so the sidebar's form is shown (issue 1827).
test("a listing can be filtered and sorted with JavaScript off", async ({ page }) => {
  await page.goto("/cctv-camera/ip-camera");
  await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeHidden();
  const filters = page.getByRole("form", { name: "Filters" });
  await filters.getByRole("checkbox", { name: /^In Stock/ }).check();
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/in_stock=1/);
  await expect(filters.getByRole("checkbox", { name: /^In Stock/ })).toBeChecked();
});
