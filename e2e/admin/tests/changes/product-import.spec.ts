import { expect, test } from "@playwright/test";
import { staffState } from "../../staff.ts";

// The product import needs file storage; this test shop has none (issue 2139).
test.use({ storageState: staffState("owner") });

test("the product import says that file storage is not set up", async ({ page }) => {
  await page.goto("/app/products/import", { waitUntil: "domcontentloaded" });
  // Medusa's products page draws this drawer twice, one on the other: the last one is in front.
  const drawer = page.locator("[role=dialog]").last();
  await drawer
    .locator('input[type="file"]')
    .setInputFiles({ name: "products.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n") });
  await expect(page.getByText("The import needs file storage", { exact: false })).toBeVisible();
  await expect(drawer.locator("button", { hasText: /^Import$/ })).toBeDisabled();
});
