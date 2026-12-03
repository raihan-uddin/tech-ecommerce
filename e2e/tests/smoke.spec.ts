import { expect, test } from "@playwright/test";

// Skeleton smoke test. Skipped until the storefront exists and E2E_BASE_URL points at it.
test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");

test("home page loads", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.ok()).toBe(true);
  await expect(page.locator("html")).toHaveAttribute("lang", /.+/);
});
