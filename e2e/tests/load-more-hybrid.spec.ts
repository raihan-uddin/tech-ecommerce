import { expect, test } from "@playwright/test";

// Hybrid Load more on a category listing. Needs the mock with E2E_BULK=1 (75 products under CCTV
// Camera); on the default mock the category fits on two pages, so the spec skips.
test.skip(!process.env.E2E_BULK, "needs the mock started with E2E_BULK=1");

test("hybrid loading: two automatic loads at the end of the list, then the button; refresh restores all", async ({
  page,
}) => {
  await page.goto("/cctv-camera");
  const showing = page.getByTestId("load-more-showing");
  const total = Number((await showing.textContent())!.match(/of (\d+)/)![1]);
  const count = () => page.locator('[data-testid="product-grid"] > li').count();
  expect(await count()).toBe(20);
  await page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));
  for (const batches of [2, 3]) {
    await page.getByTestId("load-more").scrollIntoViewIfNeeded();
    await expect.poll(count).toBe(batches * 20);
  }
  // Two automatic loads are used: the end of the list no longer loads by itself.
  await page.getByTestId("load-more").scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
  expect(await count()).toBe(60);
  const button = page.getByTestId("load-more");
  await expect(button).toBeVisible();
  await expect(page.locator("p[role=status]")).toHaveText(/Loaded \d+ more products/);
  await expect(showing).toHaveText(`Showing 60 of ${total}`);
  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
  await expect(page).toHaveURL(/upto=3$/);
  // The click loads the fourth batch.
  await button.click();
  await expect.poll(count).toBe(Math.min(80, total));
  await expect(page).toHaveURL(/upto=4$/);
  // A refresh shows everything loaded so far, and the canonical stays the plain URL.
  await page.reload();
  expect(await count()).toBe(Math.min(80, total));
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /cctv-camera$/);
});

test("Back from a product returns to the same list and scroll spot", async ({ page }) => {
  await page.goto("/cctv-camera");
  for (const batches of [2, 3]) {
    await page.getByTestId("load-more").scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.locator('[data-testid="product-grid"] > li').count())
      .toBe(batches * 20);
  }
  const card = page.locator('[data-testid="product-grid"] > li').nth(50).getByRole("link").first();
  await card.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  await card.click();
  await page.waitForURL((u) => !u.search.includes("upto") && u.pathname !== "/cctv-camera");
  await page.goBack();
  await expect(page).toHaveURL(/upto=3$/);
  await expect.poll(() => page.locator('[data-testid="product-grid"] > li').count()).toBe(60);
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before))
    .toBeLessThanOrEqual(150);
});
