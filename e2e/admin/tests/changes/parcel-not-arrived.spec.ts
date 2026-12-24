import { expect, test } from "@playwright/test";
import {
  createProduct,
  firstLocation,
  ok,
  placeOrder,
  setStock,
  staffApi,
  stockAt,
  storeApi,
} from "../../api.ts";
import { staffState } from "../../staff.ts";

// A parcel that was sent and never delivered (issue 1965): staff say on the order page, here on a
// phone, that it came back or is lost.

test.use({ viewport: { width: 390, height: 844 } });
test.setTimeout(90_000);

/** An order whose only parcel is on its way; one unit of its product was in stock. */
async function onItsWay() {
  const owner = await staffApi("owner");
  const sku = `E2E-BACK-${Date.now()}`;
  const product = await createProduct(owner, { sku, manageInventory: true });
  const { id: location } = await firstLocation(owner);
  const item = await setStock(owner, sku, location, 1);
  const { id } = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const path = `/admin/orders/${id}`;
  const { order } = await ok<{ order: { items: { id: string }[] } }>(
    await owner.get(`${path}?fields=items.id`),
  );
  const items = [{ id: order.items[0]!.id, quantity: 1 }];
  await ok(await owner.post(`${path}/fulfillments`, { data: { items } }));
  const packed = await ok<{ order: { fulfillments: { id: string }[] } }>(
    await owner.get(`${path}?fields=fulfillments.id`),
  );
  await ok(
    await owner.post(`${path}/fulfillments/${packed.order.fulfillments[0]!.id}/shipments`, {
      data: {
        items,
        labels: [{ tracking_number: "E2EBACK1", tracking_url: "", label_url: "" }],
        additional_data: { courier: "Pathao" },
      },
    }),
  );
  return { id, title: product.title, stock: () => stockAt(owner, item, location) };
}
const OPEN = "The parcel came back or is lost";
const BACK = "It came back, and the products can be sold again";
const SAVED = "Saved. Pack the order again or cancel it. Call the customer.";

test.describe("packing staff", () => {
  test.use({ storageState: staffState("order_manager") });
  test("say that it came back; the products are in stock again", async ({ page }) => {
    const { id, stock } = await onItsWay();
    expect(await stock()).toBe(0);
    await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: OPEN }).click();
    const form = page.getByTestId("parcel-not-arrived");
    await expect(form.getByRole("radio")).toHaveCount(2);
    await expect(form.getByText("Is it lost? Ask the Owner or the Manager.")).toBeVisible();
    const save = form.getByRole("button", { name: "Save" });
    await expect(save).toBeDisabled();
    await form.getByLabel(BACK).click();
    const box = (await form.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await save.click();
    await expect(page.getByText(SAVED).first()).toBeVisible();
    await expect(page.getByTestId("parcel-closed")).toContainText("Came back · E2EBACK1");
    await expect(page.getByRole("button", { name: OPEN })).toHaveCount(0);
    expect(await stock()).toBe(1);
  });
});

test.describe("the Owner", () => {
  test.use({ storageState: staffState("owner") });
  test("says that it is lost, with the reason; the order says what is short", async ({ page }) => {
    const { id, title, stock } = await onItsWay();
    await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: OPEN }).click();
    const form = page.getByTestId("parcel-not-arrived");
    await form.getByLabel("It is lost").click();
    const save = form.getByRole("button", { name: "Save" });
    await expect(save).toBeDisabled();
    await form.getByLabel("Reason").fill("The courier cannot find it");
    await save.click();
    await expect(page.getByText(SAVED).first()).toBeVisible();
    await expect(page.getByTestId("parcel-closed")).toContainText("Lost · E2EBACK1");
    await expect(page.getByTestId("not-enough-stock")).toContainText(`"${title}" is 1 short.`);
    expect(await stock()).toBe(0);

    await page.goto("/app/order-queue", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Not enough in stock").first()).toBeVisible();
  });
});
