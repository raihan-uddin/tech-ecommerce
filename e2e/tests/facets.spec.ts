import { expect, test } from "@playwright/test";

// Facet filters (#156-#159) on the mock Meilisearch endpoint: start the storefront with
// MEILISEARCH_HOST=<mock url> MEILISEARCH_SEARCH_KEY=<any> and run with E2E_MEILI=1. Without
// Meilisearch the listings use the Store API fallback (no facets), covered by category.spec.ts.
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !process.env.E2E_MEILI,
  "needs E2E_BASE_URL, E2E_MOCK=1 and E2E_MEILI=1",
);

const IP = "/cctv-camera/ip-camera";

test("desktop sidebar: brand filter, chip, noindex, Clear all", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto(IP);
  const filters = page.getByRole("form", { name: "Filters" });
  await expect(filters.getByRole("group", { name: "Brand" })).toBeVisible();
  await expect(filters.getByRole("group", { name: "Resolution" })).toBeVisible();
  await filters.getByRole("checkbox", { name: /^Dahua \(\d+\)$/ }).check();
  await expect(page).toHaveURL(/brand=dahua/);
  // Disjunctive counts: the other brands stay selectable after one is checked.
  await expect(
    page
      .getByRole("form", { name: "Filters" })
      .getByRole("checkbox", { name: /^Uniview \(\d+\)$/ }),
  ).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const titles = await page.getByTestId("product-grid").getByRole("heading").allTextContents();
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.every((t) => t.startsWith("Dahua"))).toBe(true);
  const applied = page.getByRole("navigation", { name: "Applied filters" });
  await expect(applied.getByRole("link", { name: "Remove filter: Dahua" })).toBeVisible();
  await applied.getByRole("link", { name: "Clear all" }).click();
  await expect(page).not.toHaveURL(/brand=/);
});

test("spec facet: resolution with unit label; sort and in-stock keep the filter", async ({
  page,
}) => {
  await page.goto(`${IP}?attr_resolution_mp=3&sort=price_asc&in_stock=1`);
  const grid = page.getByTestId("product-grid");
  const titles = await grid.getByRole("heading").allTextContents();
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.every((t) => t.includes("-3MP"))).toBe(true);
  await expect(grid.locator('li[data-stock="out_of_stock"]')).toHaveCount(0);
  await expect(
    page
      .getByRole("navigation", { name: "Applied filters" })
      .getByRole("link", { name: "Remove filter: 3 MP" }),
  ).toBeVisible();
  // The toolbar form carries the filter, so changing sort keeps it.
  await expect(page.locator('input[type="hidden"][name="attr_resolution_mp"]').first()).toHaveValue(
    "3",
  );
});

test("unknown attribute keys and junk brands are ignored", async ({ page }) => {
  const res = await page.goto(`${IP}?attr_cost=1&brand=Bad%20Brand`);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("navigation", { name: "Applied filters" })).toHaveCount(0);
});

test("mobile: Filters button opens the sheet; Show results applies", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile sheet");
  await page.goto(IP);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await expect(sheet.getByRole("button", { name: "Show 30 results" })).toBeVisible();
  await sheet.getByRole("checkbox", { name: /^Uniview \(\d+\)$/ }).check();
  await sheet.getByRole("checkbox", { name: "In stock only" }).check();
  await sheet.getByRole("button", { name: "Show results", exact: true }).click();
  await expect(page).toHaveURL(/brand=uniview/);
  await expect(page).toHaveURL(/in_stock=1/);
  // Brand + availability; Clear all in the sheet removes both (issue 762).
  await page.getByRole("button", { name: "Filters (2)" }).click();
  await page
    .getByRole("dialog", { name: "Filters" })
    .getByRole("link", { name: "Clear all" })
    .click();
  await expect(page).not.toHaveURL(/brand=|in_stock/);
});

test("search: brand facet on results; Bangla labels on /bn", async ({ page }) => {
  await page.goto("/search?q=camera&brand=imou");
  const titles = await page.getByTestId("product-grid").getByRole("heading").allTextContents();
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.every((t) => t.startsWith("Imou"))).toBe(true);
  await page.goto(`/bn${IP}?attr_audio=true`);
  await expect(
    page.getByRole("navigation", { name: "যেসব ফিল্টার দেওয়া আছে" }).getByText("হ্যাঁ"),
  ).toBeVisible();
});
