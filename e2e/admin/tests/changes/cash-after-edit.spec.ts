import { expect, test } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// "Cash received" on the order page when staff add an item after the parcel left (issue 1845): first
// what the courier was told to collect, then the rest. Medusa's own payment is one of the new total.

test.use({ storageState: staffState("owner") });

test("records what the courier collected first, then the rest", async ({ page }) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-CASH-${Date.now()}`,
    manageInventory: false,
  });
  const { id } = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const path = `/admin/orders/${id}`;
  const post = async (to: string, data: object = {}) => ok(await owner.post(to, { data }));
  const read = async () =>
    (
      await ok<{
        order: { total: number; items: { id: string }[]; fulfillments: { id: string }[] };
      }>(await owner.get(`${path}?fields=total,items.id,fulfillments.id`))
    ).order;
  const before = await read();
  const items = [{ id: before.items[0]!.id, quantity: 1 }];
  await post(`${path}/fulfillments`, { items });
  const parcel = `${path}/fulfillments/${(await read()).fulfillments[0]!.id}`;
  await post(`${parcel}/shipments`, {
    items,
    labels: [{ tracking_number: "E2ECASH1", tracking_url: "", label_url: "" }],
    additional_data: { courier: "Pathao" },
  });
  await post("/admin/order-edits", { order_id: id });
  await post(`/admin/order-edits/${id}/items/item/${items[0]!.id}`, { quantity: 2 });
  await post(`/admin/order-edits/${id}/confirm`);
  await post(`${parcel}/mark-as-delivered`);

  const after = await read();
  const amount = (n: number) => new RegExp(`Cash received \\(.*${n.toLocaleString("en-IN")}\\)`);
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: amount(before.total) }).click();
  await page.getByRole("button", { name: "Cash received", exact: true }).click();
  const rest = page.getByRole("button", { name: amount(after.total - before.total) });
  await expect(rest).toBeVisible();
  await rest.click();
  await page.getByRole("button", { name: "Cash received", exact: true }).click();
  await expect(page.getByText("Cash on Delivery money")).toHaveCount(0);
  const { order } = await ok<{ order: { payment_status: string } }>(
    await owner.get(`${path}?fields=payment_status`),
  );
  expect(order.payment_status).toBe("captured");
});
