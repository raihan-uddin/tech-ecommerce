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
  // 5 → 12 raises the stock: marked on the row, counted above and in the confirm box.
  await expect(page.getByText("1 go up")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: sku })).toContainText("+7 goes up");
  const warning = /count it again or remove its row/;
  await expect(page.getByText(warning)).toBeVisible();
  expect(await stockAt(owner, item, location.id)).toBe(5);

  await page.getByRole("button", { name: "Update 1 stock quantities" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("1 of them go up");
  await expect(confirm).toContainText(warning);
  await confirm.getByRole("button", { name: "Update stock" }).click();
  await expect(page.getByText("Stock updated").first()).toBeVisible();
  await expect(page.getByText("upload only those rows")).toBeVisible();
  await expect.poll(() => stockAt(owner, item, location.id)).toBe(12);
});

test("a count that stopped half way: the rows left out are shown and previewed again (issue 1726)", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const location = await firstLocation(owner);
  const stamp = Date.now();
  const [saved, left, moved] = ["A", "B", "C"].map((x) => `E2E-PART-${x}-${stamp}`) as [
    string,
    string,
    string,
  ];
  for (const sku of [saved, left, moved]) {
    await createProduct(owner, { sku, manageInventory: true });
    await setStock(owner, sku, location.id, 5);
  }
  // A time-out first, then the server's answer when only its first part could be written.
  let clicks = 0;
  await page.route("**/admin/stock-count/apply", (route) => {
    if (++clicks === 1) return route.fulfill({ status: 504, json: { message: "Gateway Timeout" } });
    return route.fulfill({
      json: {
        batch_id: "count_e2e",
        updated: 1,
        unchanged: 0,
        issues: [],
        not_applied: [
          { line: 3, sku: left, location: location.name, problem: "stock_busy" },
          { line: 4, sku: moved, location: location.name, problem: "stock_changed" },
        ],
      },
    });
  });

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/stock-count");
  await page.getByLabel("Count sheet file (CSV)").setInputFiles({
    name: "count.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `sku,location,quantity\n${saved},${location.name},12\n${left},${location.name},8\n${moved},${location.name},9\n`,
    ),
  });
  const update = async () => {
    await page.getByRole("button", { name: "Update 3 stock quantities" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Update stock" }).click();
  };
  const unsure = page.getByText("Some rows may already be saved. Check the Activity log");
  await update();
  await expect(unsure).toBeVisible();
  await update();

  await expect(page.getByText("Stock updated for 1 products.")).toBeVisible();
  await expect(page.getByText("1 rows were not updated:")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: left })).toContainText(
    "Someone else was changing this stock",
  );

  await expect(unsure).toHaveCount(0);
  await expect(page.getByText("Count these 1 rows again")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: moved })).toContainText("count it again");

  // Only the busy row goes into the new preview; the one that moved stays listed to be counted.
  await page.getByRole("button", { name: "Preview these rows again" }).click();
  await expect(page.getByRole("button", { name: "Update 1 stock quantities" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: left })).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: saved })).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: moved })).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: moved })).toContainText("count it again");
});
