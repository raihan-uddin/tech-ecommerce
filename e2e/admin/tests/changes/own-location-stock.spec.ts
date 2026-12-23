import { expect, test } from "@playwright/test";
import { createProduct, firstLocation, ok, setStock, staffApi, stockAt } from "../../api.ts";

// Own-location stock limit (issue 853): a location-scoped role (Warehouse / Stock, seeded on the
// first stock location) changes stock at its own location only. Not enforced yet: stock writes
// need stock.edit and do not look at the staff location (issue 1541). Remove the fixme when
// issue 1541 is done; the body is the check.

test.fixme("a location-scoped role cannot change another location's stock (issue 1541)", async () => {
  const owner = await staffApi("owner");
  const warehouse = await staffApi("warehouse_stock");
  const sku = `E2E-LOC-${Date.now()}`;
  await createProduct(owner, { sku, manageInventory: true });
  const own = await firstLocation(owner);
  const { stock_location: other } = await ok<{ stock_location: { id: string } }>(
    await owner.post("/admin/stock-locations", { data: { name: `E2E other ${sku}` } }),
  );
  const item = await setStock(owner, sku, own.id, 5);
  await setStock(owner, sku, other.id, 5);

  const set = (locationId: string, quantity: number) =>
    warehouse.post(`/admin/inventory-items/${item}/location-levels/${locationId}`, {
      data: { stocked_quantity: quantity },
    });
  expect((await set(own.id, 7)).status()).toBe(200);
  expect((await set(other.id, 9)).status()).toBe(403);
  expect(await stockAt(owner, item, own.id)).toBe(7);
  expect(await stockAt(owner, item, other.id)).toBe(5);
});
