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
  await expect(page.getByRole("columnheader", { name: there.name })).toContainText(
    "Not sold in the shop",
  );
  const row = page.getByRole("row").filter({ hasText: sku });
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: `Transfer stock: ${sku}` }).click();

  const dialog = page.getByRole("dialog", { name: "Stock transfer" });
  await expect(dialog.getByRole("combobox", { name: "From" })).toContainText(`${here.name} (5)`);
  await dialog.getByRole("combobox", { name: "To" }).click();
  // Not linked to the shop's sales channel: its stock would not be for sale (issue 1761).
  const target = page.getByRole("option", { name: there.name });
  await expect(target).toContainText("Not sold in the shop");
  await target.click();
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

test("a refused transfer refreshes the figures on the screen (issue 1726)", async ({ page }) => {
  const owner = await staffApi("owner");
  const sku = `E2E-TRF-OLD-${Date.now()}`;
  await createProduct(owner, { sku, manageInventory: true });
  const here = await firstLocation(owner);
  const { stock_location: there } = await ok<{ stock_location: { id: string; name: string } }>(
    await owner.post("/admin/stock-locations", {
      data: { name: `E2E refused transfer to ${Date.now()}` },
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
  await dialog.getByLabel("Quantity").fill("4");

  // Meanwhile three are gone: only 2 are left, and the screen does not know yet.
  await ok(
    await owner.post(`/admin/inventory-items/${item}/location-levels/${here.id}`, {
      data: { stocked_quantity: 2 },
    }),
  );
  await dialog.getByRole("button", { name: "Transfer stock" }).click();
  await expect(page.getByText("Only 2 can be moved from this location").first()).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "From" })).toContainText(`${here.name} (2)`);
  await expect(dialog.getByRole("button", { name: "Transfer stock" })).toBeDisabled();
  expect(await stockAt(owner, item, here.id)).toBe(2);
});
