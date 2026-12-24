import { expect, test } from "@playwright/test";
import { createProduct, firstLocation, ok, setStock, staffApi, stockAt } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Stock transfer (issue 317), as the Owner: "Transfer" on a row of Stock by location moves
// units from one location to another; more than the location has cannot be sent.

test.use({ storageState: staffState("owner") });

test("transfers stock of a product from one location to another", async ({ page }) => {
  const owner = await staffApi("owner");
  const sku = `E2E-TRF-${Date.now()}`;
  await createProduct(owner, { sku, manageInventory: true });
  const here = await firstLocation(owner);
  const { stock_location: there } = await ok<{ stock_location: { id: string; name: string } }>(
    await owner.post("/admin/stock-locations", {
      // Not named after the SKU: the name is a column header, and the row is found by the SKU.
      data: { name: `E2E transfer to ${Date.now()}` },
    }),
  );
  const item = await setStock(owner, sku, here.id, 5);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/stock-by-location");
  await page.getByPlaceholder("Search product name or SKU").fill(sku);
  const row = page.getByRole("row").filter({ hasText: sku });
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: `Transfer stock: ${sku}` }).click();

  const dialog = page.getByRole("dialog", { name: "Stock transfer" });
  await expect(dialog.getByRole("combobox", { name: "From" })).toContainText(`${here.name} (5)`);
  await dialog.getByRole("combobox", { name: "To" }).click();
  await page.getByRole("option", { name: there.name }).click();
  const send = dialog.getByRole("button", { name: "Transfer stock" });
  await dialog.getByLabel("Quantity").fill("6"); // only 5 here
  await expect(send).toBeDisabled();
  await dialog.getByLabel("Quantity").fill("3");
  await dialog.getByLabel("Note (optional)").fill("For the showroom display");
  await send.click();

  await expect(page.getByText("Stock transferred").first()).toBeVisible();
  await expect.poll(() => stockAt(owner, item, here.id)).toBe(2);
  await expect.poll(() => stockAt(owner, item, there.id)).toBe(3);
  await expect(dialog).toHaveCount(0);
});
