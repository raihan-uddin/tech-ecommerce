import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  createProduct,
  firstLocation,
  ok,
  placeOrder,
  setStock,
  staffApi,
  storeApi,
} from "../../api.ts";
import { staffState } from "../../staff.ts";

// Parcel updates on the order page (issue 483): a parcel the shop's own people bring, as the
// Warehouse on a phone. They enter what happened, correct it, and read it in Bangla.

test.use({ storageState: staffState("warehouse_stock"), viewport: { width: 390, height: 844 } });

/** An order whose only parcel left with the shop's own people. */
async function sentOrder(sku: string) {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, { sku, manageInventory: true });
  await setStock(owner, sku, (await firstLocation(owner)).id, 5);
  const placed = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const url = `/admin/orders/${placed.id}`;
  type Order = { items: { id: string }[]; fulfillments: { id: string }[] };
  const read = async () =>
    (await ok<{ order: Order }>(await owner.get(`${url}?fields=items.id,fulfillments.id`))).order;
  const items = (await read()).items.map(({ id }) => ({ id, quantity: 1 }));
  await ok(await owner.post(`${url}/fulfillments`, { data: { items } }));
  const parcel = `${url}/fulfillments/${(await read()).fulfillments[0]!.id}`;
  await ok(
    await owner.post(`${parcel}/shipments`, {
      data: { items, labels: [], additional_data: { courier: "own_delivery" } },
    }),
  );
  const enter = async (data: object) =>
    ok(await owner.post(`${parcel}/events`, { data: { key: randomUUID(), ...data } }));
  return { id: placed.id, enter };
}

async function open(page: Page, id: string) {
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  const block = page.getByTestId("parcel-events");
  await expect(block).toBeVisible();
  return block;
}

test("staff enter where a parcel is, and take a wrong entry back", async ({ page }) => {
  test.slow();
  const order = await sentOrder(`E2E-EVENT-${Date.now()}`);
  const block = await open(page, order.id);
  await expect(block.getByRole("listitem")).toHaveCount(0);

  await block.getByRole("combobox").click();
  await page.getByRole("option", { name: "At the delivery branch" }).click();
  await block.getByLabel("Branch (optional)").fill("Mirpur");
  await block
    .getByLabel("Note (optional)")
    .fill("Arrives tomorrow, please call the customer first".repeat(3));
  await block.getByLabel("The customer sees this note").click();
  await expect(block.getByText("Do not write a phone number, address or name.")).toBeVisible();
  const save = block.getByRole("button", { name: "Save" });
  // Nothing of the form is wider than the phone.
  const box = (await save.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await save.click();

  const entry = block.getByRole("listitem");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("At the delivery branch · Mirpur");
  await expect(entry).toContainText("Customer sees the note");

  await page.getByRole("button", { name: "বাংলা", exact: true }).first().click();
  await expect(entry).toContainText("ডেলিভারি ব্রাঞ্চে আছে · Mirpur");
  await page.getByRole("button", { name: "EN", exact: true }).first().click();

  // Beside a long note the button keeps its whole word.
  const remove = entry.getByRole("button", { name: "Remove" });
  expect(await remove.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await remove.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(entry).toHaveCount(0);
});
