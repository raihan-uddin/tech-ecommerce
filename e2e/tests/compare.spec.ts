import { expect, test } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Compare (issue 193) on the mock Store API (E2E_MOCK=1): the list is kept in the browser, the
// page is built from `?ids=` (a shared link shows the same comparison), up to 4 products,
// differing rows highlighted, remove, clear all, print without the shop chrome, noindex.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const IN_STOCK = "/uniview-ipc2101-3mp";
const titles = (page: import("@playwright/test").Page) =>
  page.getByTestId("compare-table").locator("thead th a").allTextContents();

test("buy box Add to Compare; /compare opens the stored list; share link, remove, clear", async ({
  page,
  browser,
}) => {
  await page.goto(IN_STOCK);
  const add = page.getByRole("button", { name: "Add to Compare" });
  await add.click();
  await expect(add).toHaveAttribute("aria-pressed", "true");

  // A second product (listing cards have the button from tablets up; the next test uses them).
  await page.goto("/dahua-ipc2100-2mp");
  await page.getByRole("button", { name: "Add to Compare" }).click();

  await page.goto("/compare");
  await page.waitForURL(/\/compare\?ids=/);
  expect(await titles(page)).toHaveLength(2);
  // Every robots tag (a client-side replace from /compare can leave two) says noindex.
  const robots = await page
    .locator('meta[name="robots"]')
    .evaluateAll((m) => m.map((x) => x.getAttribute("content")));
  expect(robots.length && robots.every((c) => /noindex/.test(c ?? ""))).toBeTruthy();
  expect(await axeViolations(page)).toEqual([]);

  // Rows that differ are tinted while the switch is on.
  const differs = page.locator("tbody tr[data-differs]");
  expect(await differs.count()).toBeGreaterThan(0);
  const toggle = page.getByRole("switch", { name: "Highlight differences only" });
  await expect(toggle).toBeChecked();

  // The same link in another browser shows the same comparison.
  const url = page.url();
  const other = await browser.newPage();
  await other.goto(url);
  expect(await titles(other)).toEqual(await titles(page));
  await other.close();

  // Remove one, then clear all.
  const [first] = await titles(page);
  await page.getByRole("button", { name: `Remove ${first} from comparison` }).click();
  await expect.poll(() => titles(page)).toHaveLength(1);
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page.getByText("Nothing to compare yet")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tn_compare"))).toBeNull();
});

test("up to 4: a fifth is refused; the header counts them (desktop)", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the header count and card buttons are desktop/tablet");
  await page.goto("/cctv-camera/ip-camera?limit=60");
  const buttons = page.getByTestId("product-grid").getByTestId("compare-toggle");
  for (let i = 0; i < 4; i++) await buttons.nth(i).click();
  await expect(page.getByRole("link", { name: "Compare, 4 products" })).toBeVisible();
  await buttons.nth(4).click();
  await expect(page.getByText("You can compare up to 4 products.")).toBeVisible();
  await expect(buttons.nth(4)).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("link", { name: "Compare, 4 products" }).click();
  await page.waitForURL(/\/compare\?ids=/);
  expect(await titles(page)).toHaveLength(4);

  // Printing leaves the shop's header, footer and the toolbar out.
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("footer")).toBeHidden();
  await expect(page.getByRole("button", { name: "Print" })).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Product Comparison" })).toBeVisible();
});

test("/bn/compare without products shows the empty state in বাংলা", async ({ page }) => {
  await page.goto("/bn/compare");
  await expect(page.getByRole("heading", { level: 1, name: "পণ্য তুলনা" })).toBeVisible();
  await expect(page.getByText("এখনও তুলনার কিছু নেই")).toBeVisible();
});
