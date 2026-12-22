import { expect, test } from "@playwright/test";

// Issue 1324: a product's canonical override that points at a noindex page is ignored. The mock
// Store API (E2E_MOCK=1) has two such products: one whose override points at a product without a
// photo (noindex), and one whose override points at an indexable product (kept).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const OVERRIDES_NOINDEX = "/hikvision-ipc2112-2mp";
const NOINDEX_TARGET = "/ezviz-ipc2113-3mp";
const OVERRIDES_INDEXABLE = "/uniview-ipc2111-4mp";
const INDEXABLE_TARGET = "/uniview-ipc2101-3mp";

const canonical = async (page: import("@playwright/test").Page, path: string) => {
  expect((await page.goto(path))?.status(), path).toBe(200);
  const href = await page.locator('link[rel="canonical"]').getAttribute("href");
  return new URL(href ?? "").pathname;
};

test("an override that points at a noindex product is ignored", async ({ page }) => {
  // The target really is noindex, so the override would have been a bad canonical.
  await page.goto(NOINDEX_TARGET);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

  expect(await canonical(page, OVERRIDES_NOINDEX)).toBe(OVERRIDES_NOINDEX);
});

test("an override that points at an indexable product is kept", async ({ page }) => {
  expect(await canonical(page, OVERRIDES_INDEXABLE)).toBe(INDEXABLE_TARGET);
});
