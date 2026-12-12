import { expect, test } from "@playwright/test";
import { clientHasBulkPrices } from "./helpers.ts";

// Bulk pricing table and its tab (issue 905, Figma 198:3602). Mock product i = 27 (৳24,450) has
// bulk prices: ৳5 less from 5 units, ৳10 less from 10. The feature follows the client's
// `features.quantityPrices`, so each client's run checks its own side.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");
test.skip(!process.env.CLIENT, "set CLIENT to the client this storefront was built for");

const WITH = "/hikvision-ipc2127-2mp";
const WITHOUT = "/uniview-ipc2101-3mp";

test.describe("a client with bulk prices", () => {
  test.skip(!clientHasBulkPrices(), "this client does not sell with bulk prices");

  test("the tab shows the unit price by quantity", async ({ page }) => {
    await page.goto(WITH);
    const section = page.getByRole("region", { name: "Product Details" });
    await section.getByRole("tab", { name: "Bulk Pricing" }).click();
    const card = page.getByTestId("bulk-pricing");
    await expect(card.getByRole("heading", { name: "Bulk & Project Pricing" })).toBeVisible();
    await expect(card.getByRole("columnheader")).toHaveText(["Quantity", "1–4", "5–9", "10+"]);
    await expect(card.getByRole("rowheader")).toHaveText(["Price each"]);
    await expect(card.getByRole("cell")).toHaveText(["৳24,450", "৳24,445", "৳24,440"]);
    // The page never scrolls sideways; a narrow table scrolls inside its card.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });

  test("/bn: Bangla labels, Latin digits", async ({ page }) => {
    await page.goto(`/bn${WITH}`);
    await page.getByRole("tab", { name: "পাইকারি দাম" }).click();
    const card = page.getByTestId("bulk-pricing");
    await expect(card.getByRole("heading", { name: "পাইকারি ও প্রজেক্ট দাম" })).toBeVisible();
    await expect(card.getByRole("columnheader")).toHaveText(["পরিমাণ", "1–4", "5–9", "10+"]);
    await expect(card.getByRole("cell").first()).toHaveText("৳24,450");
  });

  test("a product without bulk prices has no tab", async ({ page }) => {
    await page.goto(WITHOUT);
    await expect(page.getByRole("tab", { name: "Specification" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Bulk Pricing" })).toHaveCount(0);
  });
});

test("a client without bulk prices never shows the tab", async ({ page }) => {
  test.skip(clientHasBulkPrices(), "this client sells with bulk prices");
  await page.goto(WITH);
  await expect(page.getByRole("tab", { name: "Specification" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Bulk Pricing" })).toHaveCount(0);
  await expect(page.getByTestId("bulk-pricing")).toHaveCount(0);
});
