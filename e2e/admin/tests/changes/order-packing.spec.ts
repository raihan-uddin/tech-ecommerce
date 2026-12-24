import { expect, test } from "@playwright/test";
import {
  createProduct,
  firstLocation,
  ok,
  placeOrder,
  setStock,
  shopChannel,
  staffApi,
  stockAt,
  storeApi,
} from "../../api.ts";
import { staffState } from "../../staff.ts";

// Packing by stock location (issue 1779), as the Owner on a phone: an order whose stock is
// reserved at the second location is packed from there; the usual order shows nothing extra.

test.use({ storageState: staffState("owner"), viewport: { width: 390, height: 844 } });

test("packs an order from the location that holds its stock", async ({ page }) => {
  const owner = await staffApi("owner");
  const store = await storeApi(owner);
  const stamp = Date.now();
  const main = await firstLocation(owner);
  const { stock_location: branch } = await ok<{ stock_location: { id: string; name: string } }>(
    await owner.post("/admin/stock-locations", { data: { name: `E2E packing branch ${stamp}` } }),
  );
  await ok(
    await owner.post(`/admin/stock-locations/${branch.id}/sales-channels`, {
      data: { add: [await shopChannel(owner)] },
    }),
  );
  try {
    const orderAt = async (sku: string, location: string) => {
      const product = await createProduct(owner, { sku, manageInventory: true });
      const item = await setStock(owner, sku, location, 5);
      return { item, order: await placeOrder(owner, store, product.variants[0]!.id) };
    };
    const usual = await orderAt(`E2E-PACK-A-${stamp}`, main.id);
    const elsewhere = await orderAt(`E2E-PACK-B-${stamp}`, branch.id);

    const button = page.getByRole("button", { name: `Pack from ${branch.name}` });
    const title = page.getByRole("heading", { name: "Pack this order here" });
    const answer = (id: string) =>
      page.waitForResponse((r) => r.url().endsWith(`/admin/orders/${id}/packing-locations`));

    const first = answer(usual.order.id);
    await page.goto(`/app/orders/${usual.order.id}`, { waitUntil: "domcontentloaded" });
    expect((await first).status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Invoice" })).toBeVisible();
    await expect(title).toHaveCount(0);

    await page.goto(`/app/orders/${elsewhere.order.id}`, { waitUntil: "domcontentloaded" });
    await expect(title).toBeVisible();
    await expect(button).toBeVisible();
    // Nothing of the section is wider than the phone.
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);

    // In Bangla too, with the switch every widget follows.
    await page.getByRole("button", { name: "বাংলা", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "এই অর্ডার এখান থেকে প্যাক করুন" })).toBeVisible();
    await page.getByRole("button", { name: "EN", exact: true }).first().click();

    await button.click();
    await expect(page.getByText("Marked as packed").first()).toBeVisible();
    await expect.poll(() => stockAt(owner, elsewhere.item, branch.id)).toBe(4);
    await expect(title).toHaveCount(0);
  } finally {
    // The other specs run in a shop with one location that sells.
    await owner.delete(`/admin/stock-locations/${branch.id}`);
  }
});
