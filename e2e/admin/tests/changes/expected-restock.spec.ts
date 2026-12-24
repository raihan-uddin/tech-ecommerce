import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProduct, firstLocation, ok, setStock, staffApi, stockAt } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Expected restocks on the product page (issue 319): the widget adds, edits, receives and cancels
// the records of `/admin/expected-restocks`. Receiving adds the units to the chosen location's
// stock and closes the record. A role without `stock.edit` sees the list and no actions, a role
// without `stock.view` sees no widget, and the API refuses both.

type Restock = { id: string; status: string; expected_date: string; quantity: number };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The shop's day (Asia/Dhaka) `days` from now: what the date box takes and what the list shows. */
function shopDay(days: number) {
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(
    Date.now() + days * 86_400_000,
  );
  const [y, m, d] = iso.split("-").map(Number);
  return { iso, shown: `${d} ${MONTHS[m! - 1]} ${y}` };
}

async function soldOutProduct(owner: APIRequestContext, sku: string) {
  const product = await createProduct(owner, { sku, manageInventory: true });
  const location = await firstLocation(owner);
  const item = await setStock(owner, sku, location.id, 0);
  return { product, variantId: product.variants[0]!.id, location, item };
}

const addRecord = async (owner: APIRequestContext, variantId: string, quantity: number) =>
  (
    await ok<{ expected_restock: Restock }>(
      await owner.post("/admin/expected-restocks", {
        data: { variant_id: variantId, quantity, expected_date: shopDay(5).iso },
      }),
    )
  ).expected_restock;

const records = async (api: APIRequestContext, productId: string) =>
  (
    await ok<{ expected_restocks: Restock[] }>(
      await api.get(`/admin/expected-restocks?product_id=${productId}`),
    )
  ).expected_restocks;

/** The widget's card on the product page. */
async function openWidget(page: Page, productId: string) {
  await page.goto(`/app/products/${productId}`, { waitUntil: "domcontentloaded" });
  const widget = page.getByRole("region", { name: "Expected restocks" });
  await expect(widget).toBeVisible();
  return widget;
}

test.describe("with stock.edit (Owner)", () => {
  test.use({ storageState: staffState("owner") });

  test("adds, edits and receives an expected restock, and cancels another", async ({ page }) => {
    const owner = await staffApi("owner");
    const sku = `E2E-EXR-${Date.now()}`;
    const { product, variantId, location, item } = await soldOutProduct(owner, sku);
    const other = await addRecord(owner, variantId, 9);

    const widget = await openWidget(page, product.id);
    const open = widget.getByRole("list", { name: "Open expected restocks" });
    await expect(open.getByRole("listitem")).toHaveCount(1);

    // Add: the product's only variant is already chosen.
    const first = shopDay(7);
    await widget.getByRole("button", { name: "Add expected restock" }).click();
    await widget.getByLabel("Quantity").fill("4");
    await widget.getByLabel("Expected date").fill(first.iso);
    await widget.getByLabel("Supplier (optional)").fill("E2E Supplier");
    await widget.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Expected restock added").first()).toBeVisible();
    const row = open.getByRole("listitem").filter({ hasText: "4 units" });
    await expect(row).toContainText(first.shown);
    await expect(row).toContainText("E2E Supplier");

    // Edit the date.
    const later = shopDay(10);
    await row.getByRole("button", { name: "Edit" }).click();
    await row.getByLabel("Expected date").fill(later.iso);
    await row.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Expected restock saved").first()).toBeVisible();
    await expect(row).toContainText(later.shown);
    const added = (await records(owner, product.id)).find((r) => r.quantity === 4)!;
    expect(added.expected_date).toBe(later.iso);

    // Receive: the confirmation states the quantity and the location.
    await row.getByRole("button", { name: "Receive" }).click();
    await row.getByRole("combobox", { name: "Add to the stock at" }).click();
    await page.getByRole("option", { name: location.name, exact: true }).click();
    await row.getByRole("button", { name: "Receive" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText(`4 units will be added to the stock at ${location.name}.`);
    await confirm.getByRole("button", { name: "Add to stock" }).click();
    await expect(page.getByText("Received: stock updated").first()).toBeVisible();
    await expect.poll(() => stockAt(owner, item, location.id)).toBe(4);
    await expect(open.getByRole("listitem")).toHaveCount(1);

    // Cancel the other one: stock stays.
    const second = open.getByRole("listitem").filter({ hasText: "9 units" });
    await second.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel restock" }).click();
    await expect(page.getByText("Expected restock cancelled").first()).toBeVisible();
    await expect(widget.getByText("Nothing is expected for this product.")).toBeVisible();

    // Both are closed and listed under "Received and cancelled".
    await widget.getByRole("button", { name: "Received and cancelled (2)" }).click();
    const closed = widget.getByRole("list", { name: "Received and cancelled" });
    await expect(closed.getByRole("listitem").filter({ hasText: "4 units" })).toContainText(
      "Received",
    );
    await expect(closed.getByRole("listitem").filter({ hasText: "9 units" })).toContainText(
      "Cancelled",
    );
    const after = await records(owner, product.id);
    expect(after.find((r) => r.id === added.id)!.status).toBe("received");
    expect(after.find((r) => r.id === other.id)!.status).toBe("cancelled");
    expect(await stockAt(owner, item, location.id)).toBe(4);
  });

  // Issue 1706: the date box's `min` (today) made the browser refuse the form of an overdue
  // record although its date was not touched.
  test("changes only the quantity of a record whose date has passed", async ({ page }) => {
    const owner = await staffApi("owner");
    const { product, variantId } = await soldOutProduct(owner, `E2E-EXO-${Date.now()}`);
    const record = await addRecord(owner, variantId, 3);

    // The server takes no past date, so the browser's day is moved past the record's instead.
    await page.clock.setFixedTime(Date.now() + 10 * 86_400_000);
    const widget = await openWidget(page, product.id);
    const row = widget.getByRole("listitem").filter({ hasText: "3 units" });
    await expect(row).toContainText("The date has passed");

    await row.getByRole("button", { name: "Edit" }).click();
    await row.getByLabel("Quantity").fill("8");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Expected restock saved").first()).toBeVisible();
    await expect(widget.getByRole("listitem").filter({ hasText: "8 units" })).toBeVisible();
    const saved = (await records(owner, product.id)).find((r) => r.id === record.id)!;
    expect(saved).toMatchObject({ quantity: 8, expected_date: record.expected_date });
  });
});

test.describe("limited to a location (Warehouse / Stock)", () => {
  test.use({ storageState: staffState("warehouse_stock") });

  test("receives at its own location only", async ({ page }) => {
    const owner = await staffApi("owner");
    const warehouse = await staffApi("warehouse_stock");
    const sku = `E2E-EXL-${Date.now()}`;
    const { product, variantId, location, item } = await soldOutProduct(owner, sku);
    const { stock_location: other } = await ok<{ stock_location: { id: string; name: string } }>(
      await owner.post("/admin/stock-locations", { data: { name: `E2E other ${sku}` } }),
    );
    const record = await addRecord(owner, variantId, 2);

    const refused = await warehouse.post(`/admin/expected-restocks/${record.id}/receive`, {
      data: { location_id: other.id },
    });
    expect(refused.status()).toBe(403);

    // The only location offered is the staff member's own, already chosen.
    const widget = await openWidget(page, product.id);
    await widget.getByRole("button", { name: "Receive" }).click();
    const select = widget.getByRole("combobox", { name: "Add to the stock at" });
    await expect(select).toHaveText(location.name);
    await select.click();
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.getByRole("option", { name: location.name, exact: true }).click();
    await widget.getByRole("button", { name: "Receive" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Add to stock" }).click();
    await expect(page.getByText("Received: stock updated").first()).toBeVisible();
    await expect.poll(() => stockAt(owner, item, location.id)).toBe(2);
    expect(await stockAt(owner, item, other.id)).toBeUndefined();
  });
});

test.describe("without stock.edit (Support, read-only)", () => {
  test.use({ storageState: staffState("support_readonly") });

  test("sees the records and no actions, and the API refuses", async ({ page }) => {
    const owner = await staffApi("owner");
    const support = await staffApi("support_readonly");
    const sku = `E2E-EXV-${Date.now()}`;
    const { product, variantId, location, item } = await soldOutProduct(owner, sku);
    const record = await addRecord(owner, variantId, 6);

    const widget = await openWidget(page, product.id);
    await expect(widget.getByRole("listitem").filter({ hasText: "6 units" })).toBeVisible();
    await expect(widget.getByRole("button")).toHaveCount(0);

    const by = `/admin/expected-restocks/${record.id}`;
    const refused = [
      await support.post("/admin/expected-restocks", {
        data: { variant_id: variantId, quantity: 1, expected_date: shopDay(3).iso },
      }),
      await support.post(by, { data: { quantity: 7 } }),
      await support.post(`${by}/cancel`, { data: {} }),
      await support.post(`${by}/receive`, { data: { location_id: location.id } }),
    ];
    expect(refused.map((r) => r.status())).toEqual([403, 403, 403, 403]);
    expect((await records(owner, product.id))[0]).toMatchObject({ status: "open", quantity: 6 });
    expect(await stockAt(owner, item, location.id)).toBe(0);
  });
});

test.describe("without stock.view (Writer)", () => {
  test.use({ storageState: staffState("writer") });

  test("sees no widget, and the API refuses the list", async ({ page }) => {
    const owner = await staffApi("owner");
    const writer = await staffApi("writer");
    const { product, variantId } = await soldOutProduct(owner, `E2E-EXW-${Date.now()}`);
    await addRecord(owner, variantId, 3);

    await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: product.title }).first()).toBeVisible();
    await expect(page.locator("main .animate-pulse")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Expected restocks" })).toHaveCount(0);
    const list = await writer.get(`/admin/expected-restocks?product_id=${product.id}`);
    expect(list.status()).toBe(403);
  });
});
