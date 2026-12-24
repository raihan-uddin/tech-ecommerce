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

test("a count that stopped half way: the rows left out are shown and previewed again (issue 1726)", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const location = await firstLocation(owner);
  const stamp = Date.now();
  const [saved, left] = [`E2E-PART-A-${stamp}`, `E2E-PART-B-${stamp}`];
  for (const sku of [saved, left]) {
    await createProduct(owner, { sku, manageInventory: true });
    await setStock(owner, sku, location.id, 5);
  }
  // The server's answer when its second part could not be written.
  await page.route("**/admin/stock-count/apply", (route) =>
    route.fulfill({
      json: {
        batch_id: "count_e2e",
        updated: 1,
        unchanged: 0,
        issues: [],
        not_applied: [{ line: 3, sku: left, location: location.name, problem: "stock_busy" }],
      },
    }),
  );

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/stock-count");
  await page.getByLabel("Count sheet file (CSV)").setInputFiles({
    name: "count.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `sku,location,quantity\n${saved},${location.name},12\n${left},${location.name},8\n`,
    ),
  });
  await page.getByRole("button", { name: "Update 2 stock quantities" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Update stock" }).click();

  await expect(page.getByText("Stock updated for 1 products.")).toBeVisible();
  await expect(page.getByText("1 rows were not updated.")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: left })).toContainText(
    "Someone else was changing this stock",
  );

  // Only the row that is left goes into the new preview.
  await page.getByRole("button", { name: "Preview these rows again" }).click();
  await expect(page.getByRole("button", { name: "Update 1 stock quantities" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: left })).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: saved })).toHaveCount(0);
});
