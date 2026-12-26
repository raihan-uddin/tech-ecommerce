import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Issue 453: the EMI add-on is off for every client, so no page mentions EMI, header and footer
// included. Product pages: product-variants.spec.ts. The payment step with a gateway:
// payment-return.spec.ts.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

/** What the shopper can read (scripts excluded) says nothing about EMI. */
async function expectNoEmi(page: Page) {
  const text = await page.evaluate(() => document.body.innerText);
  expect(text.length).toBeGreaterThan(200);
  expect(text).not.toMatch(/\bEMI\b|instal?lments?|ইএমআই|কিস্তি/i);
}

for (const prefix of ["", "/bn"]) {
  for (const path of ["/", "/cctv-camera/ip-camera"]) {
    test(`no EMI text on ${prefix}${path}`, async ({ page }) => {
      await page.goto(prefix + path);
      await expect(page.locator("h1").first()).toBeAttached();
      await expectNoEmi(page);
    });
  }

  test(`no EMI text in the cart and at checkout ${prefix}`, async ({ page, isMobile }) => {
    await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
    await page.goto(`${prefix}/cart`);
    await expect(page.getByRole("link", { name: /Hikvision/ }).first()).toBeVisible();
    await expectNoEmi(page);
    await page.goto(`${prefix}/checkout`);
    // The payment step opens with the first delivery choice.
    await page.getByRole("radio", { name: prefix ? /হোম ডেলিভারি/ : /Home delivery/ }).check();
    await expect(page.getByRole("radio", { name: prefix ? /ক্যাশ অন/ : /Cash on/ })).toBeChecked();
    await expectNoEmi(page);
  });
}
