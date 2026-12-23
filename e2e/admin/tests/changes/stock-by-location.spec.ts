import { expect, test } from "@playwright/test";
import { createProduct, firstLocation, setStock, staffApi, stockAt } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Stock by location (issue 315), as the Warehouse / Stock role (limited to the first stock
// location): the matrix shows the level, "Low stock only" keeps a low product, and a quantity
// changed in place is saved.

test.use({ storageState: staffState("warehouse_stock") });

test("finds a product, filters to low stock and changes a quantity in place", async ({ page }) => {
  const owner = await staffApi("owner");
  const sku = `E2E-SBL-${Date.now()}`;
  await createProduct(owner, { sku, manageInventory: true });
  const location = await firstLocation(owner);
  const item = await setStock(owner, sku, location.id, 2);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/stock-by-location");
  await expect(page.getByRole("columnheader", { name: location.name })).toBeVisible();
  await page.getByPlaceholder("Search product name or SKU").fill(sku);
  await page.getByLabel("Low stock only").click();
  const row = page.getByRole("row").filter({ hasText: sku });
  await expect(row).toHaveCount(1);
  await expect(row.getByText("Low", { exact: true })).toBeVisible();

  await row.getByRole("button", { name: `${sku}, ${location.name}: 2. Change` }).click();
  await row.getByRole("textbox", { name: `${sku}, ${location.name}` }).fill("9");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Stock updated").first()).toBeVisible();
  await expect.poll(() => stockAt(owner, item, location.id)).toBe(9);
  // 9 is not low: the row leaves the filtered list.
  await expect(row).toHaveCount(0);
});
