import { expect, test } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// "Cash received" on the order page when the order's total changed after the parcel left (issue
// 1845). Up: first what was to be collected then, then the rest. Down: staff say what came in.

test.use({ storageState: staffState("owner") });
// Each test places, packs and edits its own order first.
test.setTimeout(60_000);

/** An order of `quantity` that left the shop, was changed to `to`, and was delivered. */
async function changedOnItsWay(quantity: number, to: number) {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-CASH-${Date.now()}`,
    manageInventory: false,
  });
  const { id } = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const setQuantity = async (item: string, n: number) => {
    await post("/admin/order-edits", { order_id: id });
    await post(`/admin/order-edits/${id}/items/item/${item}`, { quantity: n });
    await post(`/admin/order-edits/${id}/confirm`);
  };
  const path = `/admin/orders/${id}`;
  const post = async (to: string, data: object = {}) => ok(await owner.post(to, { data }));
  const read = async () =>
    (
      await ok<{
        order: { total: number; items: { id: string }[]; fulfillments: { id: string }[] };
      }>(await owner.get(`${path}?fields=total,items.id,fulfillments.id`))
    ).order;
  const item = (await read()).items[0]!.id;
  if (quantity > 1) await setQuantity(item, quantity);
  const before = (await read()).total;
  const items = [{ id: item, quantity }];
  await post(`${path}/fulfillments`, { items });
  const parcel = `${path}/fulfillments/${(await read()).fulfillments[0]!.id}`;
  await post(`${parcel}/shipments`, {
    items,
    labels: [{ tracking_number: "E2ECASH1", tracking_url: "", label_url: "" }],
    additional_data: { courier: "Pathao" },
  });
  await setQuantity(item, to);
  await post(`${parcel}/mark-as-delivered`);
  const status = async () =>
    (
      await ok<{ order: { payment_status: string } }>(
        await owner.get(`${path}?fields=payment_status`),
      )
    ).order.payment_status;
  return { id, before, after: (await read()).total, status };
}
const taka = (n: number) => n.toLocaleString("en-IN");

test("total up: records what was to be collected first, then the rest", async ({ page }) => {
  const { id, before, after, status } = await changedOnItsWay(1, 2);
  const amount = (n: number) => new RegExp(`Cash received \\(.*${taka(n)}\\)`);
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("The total went up later.")).toBeVisible();
  await page.getByRole("button", { name: amount(before) }).click();
  await expect(page.getByText("is recorded separately")).toBeVisible();
  await page.getByRole("button", { name: "Cash received", exact: true }).click();
  await expect(page.getByText("It was added after the order left the shop.")).toBeVisible();
  const rest = page.getByRole("button", { name: amount(after - before) });
  await expect(rest).toBeVisible();
  await rest.click();
  await page.getByRole("button", { name: "Cash received", exact: true }).click();
  await expect(page.getByText("Cash on Delivery money")).toHaveCount(0);
  expect(await status()).toBe("captured");
});

test("total down: staff say that only the new amount came in", async ({ page }) => {
  const { id, before, after, status } = await changedOnItsWay(2, 1);
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Record what the shop received.")).toBeVisible();
  const full = page.getByRole("button", { name: new RegExp(`The full .*${taka(before)} came in`) });
  await expect(full).toBeEnabled();
  await full.click();
  await expect(page.getByText("The Owner must then refund")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(`^Only .*${taka(after)} came in$`) }).click();
  await expect(page.getByText("nothing is refunded")).toBeVisible();
  await page.getByRole("button", { name: "Cash received", exact: true }).click();
  await expect(page.getByText("Cash on Delivery money")).toHaveCount(0);
  expect(await status()).toBe("captured");
});
