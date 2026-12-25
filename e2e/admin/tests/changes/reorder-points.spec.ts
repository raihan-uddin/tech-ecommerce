import { expect, test } from "@playwright/test";
import { createProduct, firstLocation, ok, setStock, staffApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Reorder points (issue 316), as the Owner: the product page's widget saves a point per variant
// and location, and Stock by location (issue 315) shows it in "Reorder at" and marks the row
// "Reorder" at or below it; its status stays the shop's (issue 1676).

test.use({ storageState: staffState("owner") });

test("sets a reorder point on the product page; Stock by location shows it and marks the product to reorder", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const sku = `E2E-ROP-${Date.now()}`;
  const product = await createProduct(owner, { sku, manageInventory: true });
  const location = await firstLocation(owner);
  await setStock(owner, sku, location.id, 9); // 9 is "in stock" for the shop (low is below 4)

  await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  const all = page.getByRole("textbox", { name: `Reorder at: ${sku}, All locations` });
  const here = page.getByRole("textbox", { name: `Reorder at: ${sku}, ${location.name}` });
  await expect(all).toHaveValue("");
  const save = page.getByRole("button", { name: "Save reorder points" });
  await expect(save).toBeDisabled();
  await all.fill("x");
  await expect(page.getByText("Enter a whole number from 0 to 1,000,000")).toBeVisible();
  await expect(save).toBeDisabled();
  await all.fill("9");
  await here.fill("2");
  await save.click();
  await expect(page.getByText("Reorder points saved").first()).toBeVisible();
  const points = async () =>
    (
      await ok<{ reorder_points: { location_id: string | null; quantity: number }[] }>(
        await owner.get(`/admin/reorder-points?variant_id=${product.variants[0]!.id}`),
      )
    ).reorder_points
      .map((p) => `${p.location_id ?? "all"}=${p.quantity}`)
      .sort();
  await expect.poll(points).toEqual([`${location.id}=2`, "all=9"].sort());

  await openScreen(page, "/stock-by-location");
  await expect(page.getByRole("columnheader", { name: "Reorder at" })).toBeVisible();
  await page.getByPlaceholder("Search product name or SKU").fill(sku);
  await page.getByLabel("Low, out or to reorder").click();
  const row = page.getByRole("row").filter({ hasText: sku });
  await expect(row).toHaveCount(1);
  await expect(row.getByText("OK", { exact: true })).toBeVisible();
  await expect(row.getByText("Reorder", { exact: true })).toBeVisible();
  await expect(row.getByText("All locations", { exact: true })).toBeVisible();
  await expect(row.getByText(`${location.name}: 2`)).toBeVisible();

  // An emptied box clears the point: 9 units are then fine for the shop's own level.
  await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  await expect(all).toHaveValue("9");
  await all.fill("");
  await save.click();
  await expect(page.getByText("Reorder points saved").first()).toBeVisible();
  await expect.poll(points).toEqual([`${location.id}=2`]);
});
