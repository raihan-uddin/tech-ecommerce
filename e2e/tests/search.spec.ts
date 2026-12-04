import { expect, test } from "@playwright/test";

// Search results page (#163) on the mock Store API (E2E_MOCK=1): core `q` matches titles.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

test("header search lands on results: noindex, count, in stock first", async ({ page }) => {
  await page.goto("/");
  // Desktop and mobile headers each have a search box; use the one on screen.
  const box = page.locator('input[name="q"]:visible').first();
  await box.fill("dahua");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=dahua$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Search results for “dahua”");
  await expect(page.locator("main header").getByText("8 products", { exact: true })).toBeVisible();
  const states = await page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-stock")));
  expect(states).toHaveLength(8);
  expect(states.slice(states.indexOf("out_of_stock")).every((s) => s === "out_of_stock")).toBe(
    true,
  );
});

test("sort and availability keep the query", async ({ page }) => {
  await page.goto("/search?q=dahua&in_stock=1&sort=price_asc");
  const grid = page.getByTestId("product-grid");
  await expect(grid.locator('li[data-stock="out_of_stock"]')).toHaveCount(0);
  // Every listing form (toolbar, and the filter sidebar with Meilisearch) keeps q.
  const kept = page.locator('input[type="hidden"][name="q"]');
  expect(await kept.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual(
    expect.arrayContaining(["dahua"]),
  );
  expect(await kept.count()).toBeGreaterThan(0);
});

test("zero results: message and Request this product with the query", async ({ page }) => {
  await page.goto("/search?q=zzqx-unknown");
  await expect(
    page.getByRole("heading", { name: "No products found for “zzqx-unknown”" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Request this product" }).click();
  const dialog = page.getByRole("dialog", { name: "Request this product" });
  await expect(dialog.getByLabel("Product name or model")).toHaveValue("zzqx-unknown");
});

test("empty query: prompt, no results list; bad page is 404", async ({ page, request }) => {
  await page.goto("/search");
  await expect(page.getByText("Type a product name, brand or model number")).toBeVisible();
  await expect(page.getByTestId("product-grid")).toHaveCount(0);
  expect((await request.get("/search?q=dahua&page=99")).status()).toBe(404);
});

test("/bn search page in Bangla", async ({ page }) => {
  await page.goto("/bn/search?q=dahua");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("“dahua”-এর খোঁজের ফলাফল");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("header category select: only that category's results; an unknown category means All", async ({
  page,
  isMobile,
}) => {
  // 8 products match "dahua": 6 IP cameras and 2 recorders.
  if (!isMobile) {
    await page.goto("/");
    const form = page.locator('form[role="search"]:visible').first();
    await form.getByRole("combobox", { name: "Search in category" }).selectOption("recorder");
    await form.locator('input[name="q"]').fill("dahua");
    await form.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/search\?category=recorder&q=dahua$/);
  } else {
    await page.goto("/search?category=recorder&q=dahua");
  }
  const titles = page.getByTestId("product-grid").locator(":scope > li h2");
  await expect(page.locator("main header").getByText("2 products", { exact: true })).toBeVisible();
  await expect(titles).toHaveCount(2);
  for (const title of await titles.allInnerTexts())
    expect(title).toContain("Network Video Recorder");
  // Sort and page links keep the category.
  await expect(page.locator('main form input[name="category"]').first()).toHaveValue("recorder");

  // The header's select shows the category the results are limited to (issue 891); choosing
  // "All" again sends no category at all.
  if (!isMobile) {
    const form = page.locator('form[role="search"]:visible').first();
    const select = form.getByRole("combobox", { name: "Search in category" });
    await expect(select).toHaveValue("recorder");
    await select.selectOption("");
    await form.locator('input[name="q"]').fill("dahua");
    await form.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/search\?q=dahua$/);
    await expect(
      page.locator("main header").getByText("8 products", { exact: true }),
    ).toBeVisible();
  }

  await page.goto("/search?q=dahua&category=bogus");
  await expect(page.locator("main header").getByText("8 products", { exact: true })).toBeVisible();
  await expect(page.locator('main form input[name="category"]')).toHaveCount(0);
});
