import { expect, test } from "@playwright/test";
import {
  createProduct,
  firstLocation,
  ok,
  setStock,
  shopChannel,
  staffApi,
  stockAt,
} from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Stock by location (issue 315), as the Warehouse / Stock role (limited to the first stock
// location): the matrix shows the level, "Low, out or to reorder" keeps a low product, and a quantity
// changed in place is saved. Issue 1615: other locations are shown read-only, the search waits
// for a pause in the typing, and a save the server refuses shows its reason and changes nothing.

test.use({ storageState: staffState("warehouse_stock") });

// The locations a test makes are taken away again: every location is a column on this screen.
const made: string[] = [];
test.afterEach(async () => {
  const owner = await staffApi("owner");
  for (const id of made.splice(0)) await ok(await owner.delete(`/admin/stock-locations/${id}`));
});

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
  await page.getByLabel("Low, out or to reorder").click();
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

test("sees another location read-only; a refused save shows the server's reason and keeps the number", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const stamp = Date.now();
  const sku = `E2E-SBL-RO-${stamp}`;
  await createProduct(owner, { sku, manageInventory: true });
  const own = await firstLocation(owner);
  const { stock_location: other } = await ok<{ stock_location: { id: string; name: string } }>(
    await owner.post("/admin/stock-locations", { data: { name: `E2E second branch ${stamp}` } }),
  );
  made.push(other.id);
  // The shop sells from it too, so its 7 count (issue 1761).
  await ok(
    await owner.post(`/admin/stock-locations/${other.id}/sales-channels`, {
      data: { add: [await shopChannel(owner)] },
    }),
  );
  const item = await setStock(owner, sku, own.id, 2);
  await setStock(owner, sku, other.id, 7);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/stock-by-location");
  await expect(page.getByRole("columnheader", { name: other.name })).toBeVisible();

  // Typed key by key, the search is asked for once, after the typing stops.
  const searches: string[] = [];
  page.on("request", (r) => {
    const q = new URL(r.url()).searchParams.get("q");
    if (r.url().includes("/admin/stock-by-location") && q) searches.push(q);
  });
  const asked = page.waitForResponse((r) => new URL(r.url()).searchParams.get("q") === sku);
  await page.getByPlaceholder("Search product name or SKU").pressSequentially(sku, { delay: 20 });
  await asked;
  const row = page.getByRole("row").filter({ hasText: sku });
  await expect(row).toHaveCount(1);
  // Longer than the pause it waits for: a second request would have gone out by now.
  await page.waitForTimeout(1000);
  expect(searches).toEqual([sku]);

  // The other branch's 7 is there to read (2 + 7 is not low), with nothing to click.
  await expect(row.getByRole("cell", { name: "7", exact: true })).toBeVisible();
  await expect(row.getByText("OK", { exact: true })).toBeVisible();
  // One quantity to change (their own location's); the row's other button is "Transfer" (issue 317).
  await expect(row.getByRole("button", { name: /Change$/ })).toHaveCount(1);
  const change = row.getByRole("button", { name: `${sku}, ${own.name}: 2. Change` });
  await expect(change).toBeVisible();

  // The server's refusals are covered by the backend's integration test; here its answer is
  // played back to see what the screen does with it.
  const refusals = [
    { status: 403, type: "not_allowed", message: "Your role does not allow this." },
    { status: 400, type: "invalid_data", message: "E2E: this quantity was refused." },
  ];
  for (const refusal of refusals) {
    await page.route(`**/admin/inventory-items/${item}/location-levels/${own.id}`, (route) =>
      route.fulfill({ status: refusal.status, json: refusal }),
    );
    await change.click();
    await row.getByRole("textbox", { name: `${sku}, ${own.name}` }).fill("9");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(refusal.message).first()).toBeVisible();
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(change).toBeVisible();
    await page.unrouteAll();
  }
  await expect(page.getByText("Stock updated")).toHaveCount(0);
  expect(await stockAt(owner, item, own.id)).toBe(2);
});

test("a quantity somebody else changed first: the new number is shown and staff decide again (issue 1813)", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const sku = `E2E-SBL-TWO-${Date.now()}`;
  await createProduct(owner, { sku, manageInventory: true });
  const location = await firstLocation(owner);
  const item = await setStock(owner, sku, location.id, 10);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/stock-by-location");
  await page.getByPlaceholder("Search product name or SKU").fill(sku);
  const row = page.getByRole("row").filter({ hasText: sku });
  const box = row.getByRole("textbox", { name: `${sku}, ${location.name}` });
  const save = row.getByRole("button", { name: "Save" });
  const change = (n: number) =>
    row.getByRole("button", { name: `${sku}, ${location.name}: ${n}. Change` });
  const sell = async (stocked_quantity: number) =>
    ok(
      await owner.post(`/admin/inventory-items/${item}/location-levels/${location.id}`, {
        data: { stocked_quantity },
      }),
    );

  await change(10).click();
  await box.fill("12");
  await sell(7);
  await save.click();
  const note = row.getByRole("alert");
  await expect(note).toContainText("it is now 7");
  await expect(box).toHaveValue("12");
  expect(await stockAt(owner, item, location.id)).toBe(7);
  // Cancel: the page shows the stock there is.
  await row.getByRole("button", { name: "Cancel" }).click();
  await change(7).click();
  await expect(note).toHaveCount(0);

  // Again, and this time the number is corrected and saved.
  await box.fill("12");
  await sell(6);
  await save.click();
  await expect(note).toContainText("it is now 6");
  await box.fill("9");
  await save.click();
  await expect(page.getByText("Stock updated").first()).toBeVisible();
  await expect(change(9)).toBeVisible();
  expect(await stockAt(owner, item, location.id)).toBe(9);
});
