import { expect, test } from "@playwright/test";
import { createProduct, firstLocation, setStock, staffApi, stockAt } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Stock count upload (issue 853): a CSV on the Stock count screen, as the Warehouse / Stock
// role. The preview is a dry run (nothing changes); Update stock applies it.

test.use({ storageState: staffState("warehouse_stock") });

test("uploads a count sheet, previews without changing stock, then applies it", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const sku = `E2E-COUNT-${Date.now()}`;
  await createProduct(owner, { sku, manageInventory: true });
  const location = await firstLocation(owner);
  const item = await setStock(owner, sku, location.id, 5);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/stock-count");
  const csv = `sku,location,quantity\n${sku},${location.name},12\nNO-SUCH-SKU,${location.name},3\n`;
  await page.getByLabel("Count sheet file (CSV)").setInputFiles({
    name: "count.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });

  // Dry run: one change, one rejected row, stock untouched.
  await expect(page.getByText("1 will change")).toBeVisible();
  await expect(page.getByText("1 rows with a problem")).toBeVisible();
  expect(await stockAt(owner, item, location.id)).toBe(5);

  await page.getByRole("button", { name: "Update 1 stock quantities" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Update stock" }).click();
  await expect(page.getByText("Stock updated").first()).toBeVisible();
  await expect.poll(() => stockAt(owner, item, location.id)).toBe(12);
});
