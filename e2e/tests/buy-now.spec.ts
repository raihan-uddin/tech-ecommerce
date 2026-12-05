import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Buy now (issue 170) and the desktop sticky buy bar (issue 176) on the mock Store API
// (E2E_MOCK=1). Products: i=2 Hikvision IPC2102-4MP in stock (৳3,200), i=1 Uniview IPC2101-3MP
// low stock (2 left), i=7 call for price, i=0 out of stock.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const PRODUCT = "/hikvision-ipc2102-4mp";

/** Phones use the sticky bar on the bottom edge; desktop the buy box. */
const buyNow = (page: Page, isMobile: boolean, name = "Buy Now") => {
  const buttons = page.getByRole("button", { name, exact: true });
  return isMobile ? buttons.last() : buttons.first();
};

test("Buy now adds the chosen quantity and opens the checkout", async ({ page, isMobile }) => {
  await page.goto(PRODUCT);
  // Phones have no inline quantity (TM-03): Buy Now takes one, and the cart changes it.
  if (!isMobile) await page.getByRole("button", { name: "Increase quantity" }).click();
  await buyNow(page, isMobile).click();
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // 2 × ৳3,200 (one on phones): the checkout shows the cart as it is after this add.
  await expect(page.getByText("Hikvision IPC2102-4MP IP Camera").first()).toBeVisible();
  await expect(page.getByText(isMobile ? "৳3,200" : "৳6,400").first()).toBeVisible();
});

test("/bn Buy now opens the Bangla checkout", async ({ page, isMobile }) => {
  await page.goto(`/bn${PRODUCT}`);
  await buyNow(page, isMobile, "এখনই কিনুন").click();
  await expect(page).toHaveURL(/\/bn\/checkout$/);
  await expect(page.getByText("Hikvision IPC2102-4MP IP Camera").first()).toBeVisible();
});

test("Buy now beyond the stock is refused and stays on the product page", async ({
  page,
  isMobile,
}) => {
  // 2 left: put both in the cart, then try to buy one more.
  const drawer = await addFromProductPage(page, "/uniview-ipc2101-3mp", isMobile);
  await drawer.getByRole("button", { name: "Increase quantity" }).click();
  await expect(drawer.getByRole("heading", { name: "Your cart (2)" })).toBeVisible();
  await page.keyboard.press("Escape");
  await buyNow(page, isMobile).click();
  await expect(page.getByText("Could not add to cart. Please try again.")).toBeVisible();
  await expect(page).toHaveURL(/\/uniview-ipc2101-3mp$/);
});

test("call for price and out of stock: no Buy now", async ({ page }) => {
  for (const path of ["/hikvision-ipc2107-3mp", "/dahua-ipc2100-2mp"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Buy Now" })).toHaveCount(0);
  }
});

test.describe("desktop sticky buy bar", () => {
  test.skip(({ isMobile }) => isMobile, "desktop only: phones have their own bar");

  test("shows after the buy box scrolls away, adds to cart, hides at the top", async ({ page }) => {
    await page.goto(PRODUCT);
    const bar = page.locator("[data-sticky-buy]");
    await expect(bar).toHaveCount(0);
    await page.mouse.wheel(0, 900);
    await expect(bar).toBeVisible();
    await expect(bar).toContainText("Hikvision IPC2102-4MP IP Camera");
    await expect(bar).toContainText("৳3,200");
    await expect(bar.getByRole("button", { name: "Buy Now" })).toBeVisible();
    await bar.getByRole("button", { name: "Add to Cart" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByRole("heading", { name: "Your cart (1)" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(bar).toHaveCount(0);
  });

  test("keyboard: the bar's buttons are reachable and Buy now works from it", async ({ page }) => {
    await page.goto(PRODUCT);
    await page.mouse.wheel(0, 900);
    const buy = page.locator("[data-sticky-buy]").getByRole("button", { name: "Buy Now" });
    await buy.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/checkout$/);
  });

  test("out of stock: Notify me instead of the buy buttons", async ({ page }) => {
    await page.goto("/dahua-ipc2100-2mp");
    await page.mouse.wheel(0, 1200);
    const bar = page.locator("[data-sticky-buy]");
    await expect(bar.getByRole("button", { name: "Notify me" })).toBeVisible();
    await expect(bar.getByRole("button", { name: "Add to Cart" })).toHaveCount(0);
    await bar.getByRole("button", { name: "Notify me" }).click();
    await expect(page.getByRole("textbox", { name: /email/i })).toBeFocused();
  });

  test("the cookie banner sits above the bar", async ({ browser, baseURL }) => {
    // No stored cookie choice: the banner shows.
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    await page.goto(`${baseURL}${PRODUCT}`);
    await page.mouse.wheel(0, 900);
    const bar = await page.locator("[data-sticky-buy]").boundingBox();
    const banner = await page.locator("[data-consent-banner]").boundingBox();
    expect(bar && banner && banner.y + banner.height <= bar.y).toBe(true);
    await context.close();
  });
});
