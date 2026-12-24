import { expect, test } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Parcel labels (issue 495): a real order, printed from the order queue as the Owner. Labels
// wait until the order is packed; the link returns one PDF; a role without orders.view is refused.

test.use({ storageState: staffState("owner") });

test("prints the parcel labels of ticked orders from the order queue once they are packed", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-LBL-${Date.now()}`,
    manageInventory: false,
  });
  const order = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const tick = () =>
    page.getByRole("checkbox", { name: `Select order ${order.display_id}` }).check();

  // Not packed yet: no parcel, so no label to print.
  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/order-queue");
  await tick();
  await expect(page.getByRole("button", { name: "Print labels (A4)" })).toBeDisabled();
  await expect(page.getByText("Labels print for packed and shipped orders.")).toBeVisible();
  const refused = await owner.get(`/admin/parcel-labels?order_ids=${order.id}`);
  expect(refused.status()).toBe(400);

  const { order: full } = await ok<{ order: { items: { id: string; quantity: number }[] } }>(
    await owner.get(`/admin/orders/${order.id}?fields=items.id,items.quantity`),
  );
  await ok(
    await owner.post(`/admin/orders/${order.id}/fulfillments`, {
      data: { items: full.items.map((i) => ({ id: i.id, quantity: i.quantity })) },
    }),
  );

  await page.reload({ waitUntil: "domcontentloaded" });
  await tick();
  const isPdf = async (path: string, role: string) => {
    const res = await (await staffApi(role)).get(path);
    const body = await res.body();
    return {
      status: res.status(),
      pdf:
        res.headers()["content-type"]?.startsWith("application/pdf") &&
        body.subarray(0, 5).toString() === "%PDF-",
    };
  };
  for (const [name, size] of [
    ["Print labels (A4)", "a4"],
    ["Print labels (100 × 150 mm)", "100x150"],
  ] as const) {
    const print = page.getByRole("link", { name });
    await expect(print).toHaveAttribute("href", new RegExp(`size=${size}.*order_ids=${order.id}`));
    expect(await isPdf((await print.getAttribute("href"))!, "owner")).toEqual({
      status: 200,
      pdf: true,
    });
  }

  const one = `/admin/parcel-labels?order_ids=${order.id}`;
  expect(await isPdf(one, "order_manager")).toEqual({ status: 200, pdf: true });
  expect((await isPdf(one, "writer")).status).toBe(403);
});
