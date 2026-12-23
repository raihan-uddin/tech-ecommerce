import { expect, test } from "@playwright/test";
import { createProduct, firstLocation, ok, setStock, staffApi, stockAt } from "../../api.ts";

// Own-location stock limit (issues 853 and 1541): a location-scoped role (Warehouse / Stock,
// seeded on the first stock location) changes stock at its own location only. The backend checks
// every location a stock write names (lib/rbac route table and guard).

test("a location-scoped role cannot change another location's stock (issue 1541)", async () => {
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

test("a location-scoped role reserves stock at its own location only (issue 1548)", async () => {
  const owner = await staffApi("owner");
  const warehouse = await staffApi("warehouse_stock");
  const sku = `E2E-RES-${Date.now()}`;
  await createProduct(owner, { sku, manageInventory: true });
  const own = await firstLocation(owner);
  const { stock_location: other } = await ok<{ stock_location: { id: string } }>(
    await owner.post("/admin/stock-locations", { data: { name: `E2E other ${sku}` } }),
  );
  const item = await setStock(owner, sku, own.id, 5);
  await setStock(owner, sku, other.id, 5);

  const reserve = (locationId: string) =>
    warehouse.post("/admin/reservations", {
      data: { inventory_item_id: item, location_id: locationId, quantity: 1 },
    });
  expect((await reserve(own.id)).status()).toBe(200);
  expect((await reserve(other.id)).status()).toBe(403);
});
