import { expect, test } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Order queue courier filter (issue 340), as the Owner: an order handed to a courier shows
// under that courier's name, a new order under "No courier yet", and neither under the other.

test.use({ storageState: staffState("owner") });
// It places and packs its own orders first.
test.setTimeout(60_000);

test("filters the order queue by courier and by no courier yet", async ({ page }) => {
  const owner = await staffApi("owner");
  const store = await storeApi(owner);
  const product = await createProduct(owner, {
    sku: `E2E-OQC-${Date.now()}`,
    manageInventory: false,
  });
  const variant = product.variants[0]!.id;
  const sent = await placeOrder(owner, store, variant);
  const waiting = await placeOrder(owner, store, variant);

  // Pack and ship the first order with a courier, as the order page does.
  const { order: full } = await ok<{ order: { items: { id: string; quantity: number }[] } }>(
    await owner.get(`/admin/orders/${sent.id}?fields=items.id,items.quantity`),
  );
  const items = full.items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
  await ok(await owner.post(`/admin/orders/${sent.id}/fulfillments`, { data: { items } }));
  const { order: packed } = await ok<{ order: { fulfillments: { id: string }[] } }>(
    await owner.get(`/admin/orders/${sent.id}?fields=fulfillments.id`),
  );
  await ok(
    await owner.post(
      `/admin/orders/${sent.id}/fulfillments/${packed.fulfillments[0]!.id}/shipments`,
      {
        data: {
          items,
          labels: [{ tracking_number: "E2E-10001", tracking_url: "", label_url: "" }],
          additional_data: { courier: "pathao" },
        },
      },
    ),
  );

  const row = (order: { display_id: number }) =>
    page.getByRole("checkbox", { name: `Select order ${order.display_id}` });
  const pick = async (option: string) => {
    await page.getByRole("combobox", { name: "Courier" }).click();
    // By keyboard: the open list sits over the box, so a second mouse pick can miss its option.
    await page.getByRole("option", { name: option, exact: true }).press("Enter");
  };

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/order-queue");
  await expect(row(sent)).toBeVisible();
  await expect(row(waiting)).toBeVisible();

  await pick("No courier yet");
  await expect(row(waiting)).toBeVisible();
  await expect(row(sent)).toHaveCount(0);

  await pick("Pathao");
  await expect(row(sent)).toBeVisible();
  await expect(row(waiting)).toHaveCount(0);
});
