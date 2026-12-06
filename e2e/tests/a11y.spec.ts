import { expect, test } from "@playwright/test";
import { addFromProductPage, axeViolations } from "./helpers.ts";

// axe (WCAG 2 A/AA + best practice) on the main page types, EN and /bn, desktop and mobile
// (issue 799). Mock Store API: the listings include out-of-stock and no-photo cards.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const PAGES = [
  "/",
  "/cctv-camera/ip-camera?limit=60",
  // No products: the empty state.
  "/display-media/monitor",
  "/hikvision-ipc2102-4mp",
  // Every product content card (issue 904).
  "/imou-ipc2114-4mp",
  "/search?q=camera&limit=60",
  "/account/login",
  "/account/register",
  "/account/reset-password",
  "/contact",
  "/stores",
  "/stores/dhaka",
];

for (const prefix of ["", "/bn"]) {
  test(`${prefix || "/en"}: no axe violations on public pages`, async ({ page }) => {
    for (const path of PAGES) {
      await page.goto(prefix + path);
      expect([path, await axeViolations(page)]).toEqual([path, []]);
    }
  });

  test(`${prefix || "/en"}: no axe violations on cart and checkout`, async ({ page, isMobile }) => {
    const drawer = await addFromProductPage(
      page,
      `${prefix}/hikvision-ipc2102-4mp`,
      isMobile,
      prefix ? "কার্টে যোগ করুন" : "Add to Cart",
    );
    expect(["drawer", await axeViolations(page)]).toEqual(["drawer", []]);
    await expect(drawer).toBeVisible();
    for (const path of ["/cart", "/checkout"]) {
      await page.goto(prefix + path);
      expect([path, await axeViolations(page)]).toEqual([path, []]);
    }
  });
}
