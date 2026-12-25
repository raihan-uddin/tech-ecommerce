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
  const [saved, left, moved, sold] = ["A", "B", "C", "D"].map((x) => `E2E-PART-${x}-${stamp}`) as [
    string,
    string,
    string,
    string,
  ];
  const items: Record<string, string> = {};
  for (const sku of [saved, left, moved, sold]) {
    await createProduct(owner, { sku, manageInventory: true });
    items[sku] = await setStock(owner, sku, location.id, 5);
  }
  // A time-out first, then the server's answer when only its first part could be written.
  let clicks = 0;
  const at = { location: location.name, location_id: location.id };
  await page.route("**/admin/stock-count/apply", async (route) => {
    if (++clicks === 1) {
      await new Promise((r) => setTimeout(r, 1500));
      return route.fulfill({ status: 504, json: { message: "Gateway Timeout" } });
    }
    if (clicks > 2) return route.continue();
    return route.fulfill({
      json: {
        batch_id: "count_e2e",
        updated: 1,
        unchanged: 0,
        issues: [],
        not_applied: [
          { line: 3, sku: left, ...at, problem: "stock_busy" },
          { line: 4, sku: moved, ...at, problem: "stock_changed" },
          { line: 5, sku: sold, ...at, problem: "stock_busy" },
        ],
      },
    });
  });

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/stock-count");
  const upload = (rows: [string, number][]) =>
    page.getByLabel("Count sheet file (CSV)").setInputFiles({
      name: "count.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        ["sku,location,quantity", ...rows.map(([s, n]) => `${s},${location.name},${n}`)].join("\n"),
      ),
    });
  await upload([
    [saved, 12],
    [left, 8],
    [moved, 9],
    [sold, 6],
    ["NO-SUCH-SKU", 3],
  ]);
  const update = async (n = 4) => {
    await page.getByRole("button", { name: `Update ${n} stock quantities` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Update stock" }).click();
  };
  const unsure = page.getByText("Some rows may already be saved. Check the Activity log");
  await update();
  // No new file while the server is still answering about this one.
  const uploadButton = page.getByRole("button", { name: "Upload filled sheet (CSV)" });
  await expect(uploadButton).toBeDisabled();
  await expect(unsure).toBeVisible();
  await expect(uploadButton).toBeEnabled();
  await update();

  await expect(page.getByText("Stock updated for 1 products.")).toBeVisible();
  await expect(page.getByText("2 rows were not updated:")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: left })).toContainText(
    "Someone else was changing this stock",
  );

  await expect(unsure).toHaveCount(0);
  await expect(page.getByText("Count these 1 rows again")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: moved })).toContainText("count it again");

  // Two of `sold` go out before the second preview: its old count is not offered again. Only the
  // other busy row goes into that preview; the rows that moved stay listed to be counted.
  const sell = async (item: string, stocked_quantity: number) => {
    const res = await owner.post(`/admin/inventory-items/${item}/location-levels/${location.id}`, {
      data: { stocked_quantity },
    });
    expect(res.ok()).toBe(true);
  };
  await sell(items[sold]!, 3);
  await page.getByRole("button", { name: "Preview these rows again" }).click();
  await expect(page.getByRole("button", { name: "Update 1 stock quantities" })).toBeVisible();
  // The file's rejected row is not forgotten: not here, and not when no sheet is left.
  const rejected = page.getByRole("row").filter({ hasText: "NO-SUCH-SKU" });
  await expect(page.getByText("1 rows with a problem")).toBeVisible();
  await expect(rejected).toContainText("No product has this SKU");
  await expect(page.getByRole("row").filter({ hasText: left })).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: saved })).toHaveCount(0);
  for (const sku of [moved, sold]) {
    await expect(page.getByRole("row").filter({ hasText: sku })).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: sku })).toContainText("count it again");
  }

  // One of `left` goes out before the click: the server refuses (409) and the row is listed too.
  await sell(items[left]!, 4);
  await update(1);
  await expect(page.getByText("Count these 3 rows again")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: left })).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: left })).toContainText("count it again");
  await expect(page.getByRole("button", { name: "Update 1 stock quantities" })).toHaveCount(0);
  expect(await stockAt(owner, items[left]!, location.id)).toBe(4);
  await expect(rejected).toBeVisible();

  // Another file keeps the list, less the product it finds already correct (`left`). Applying it
  // takes its own product off, and staff can dismiss the rest.
  await upload([
    [sold, 4],
    [left, 4],
    [saved, 9],
    ["NO-SUCH-SKU", 3],
  ]);
  await expect(page.getByRole("row").filter({ hasText: sold })).toHaveCount(2);
  await expect(page.getByRole("row").filter({ hasText: left })).toHaveCount(0);
  await expect(page.getByText("Count these 2 rows again")).toBeVisible();
  // `saved` gets its counted number before the click, as after an apply that timed out: a 409,
  // and the row says that it may be updated already. The good row and the rejected one stay.
  await sell(items[saved]!, 9);
  await update(2);
  await expect(page.getByText("Count these 3 rows again")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: saved })).toContainText(
    "may have been updated",
  );
  await expect(page.getByText("1 rows with a problem")).toBeVisible();
  await expect(rejected).toBeVisible();
  await update(1);
  await expect(page.getByText("Stock updated for 1 products.")).toBeVisible();
  await expect(page.getByText("1 rows were not used.")).toBeVisible();
  await expect(rejected).toBeVisible();
  await expect(page.getByText("Count these 2 rows again")).toBeVisible();
  await expect.poll(() => stockAt(owner, items[sold]!, location.id)).toBe(4);
  await expect(page.getByRole("row").filter({ hasText: sold })).toHaveCount(0);
  await page.getByRole("button", { name: "Dismiss this list" }).click();
  await expect(page.getByRole("row").filter({ hasText: moved })).toHaveCount(0);
});
