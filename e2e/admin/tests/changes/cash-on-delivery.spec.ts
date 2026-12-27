import { expect, test } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Cash on delivery (issue 499), as Accounts on a phone (390 px): the orders one person delivered,
// ticked together, compared with the cash in hand and recorded; the list is empty of them after.

test.use({ storageState: staffState("accounts"), viewport: { width: 390, height: 844 } });

test("records the cash of several delivered orders at once", async ({ page }) => {
  test.setTimeout(90_000); // two orders are placed, packed, shipped and delivered first
  const owner = await staffApi("owner");
  const store = await storeApi(owner);
  const stamp = Date.now();
  const product = await createProduct(owner, { sku: `E2E-COD-${stamp}`, manageInventory: false });
  const person = `Rider ${stamp}`;

  const orders: { id: string; display_id: number }[] = [];
  for (const n of [1, 2]) {
    const order = await placeOrder(owner, store, product.variants[0]!.id);
    orders.push(order);
    const { order: full } = await ok<{ order: { items: { id: string; quantity: number }[] } }>(
      await owner.get(`/admin/orders/${order.id}?fields=items.id,items.quantity`),
    );
    const items = full.items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
    const base = `/admin/orders/${order.id}/fulfillments`;
    await ok(await owner.post(base, { data: { items } }));
    const { order: packed } = await ok<{ order: { fulfillments: { id: string }[] } }>(
      await owner.get(`/admin/orders/${order.id}?fields=fulfillments.id`),
    );
    const parcel = `${base}/${packed.fulfillments[0]!.id}`;
    await ok(
      await owner.post(`${parcel}/shipments`, {
        data: {
          items,
          labels: [{ tracking_number: `OWN-${stamp}-${n}`, tracking_url: "", label_url: "" }],
          additional_data: { courier: person },
        },
      }),
    );
    await ok(await owner.post(`${parcel}/mark-as-delivered`));
  }
  const { orders: listed } = await ok<{ orders: { order_id: string; amount: number }[] }>(
    await owner.get("/admin/cod-cash"),
  );
  const total = listed
    .filter((r) => orders.some((o) => o.id === r.order_id))
    .reduce((sum, r) => sum + r.amount, 0);
  expect(total).toBeGreaterThan(0);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/cash-on-delivery");
  await page.getByRole("combobox", { name: "Courier or person" }).click();
  await page.getByRole("option", { name: `${person} (2)`, exact: true }).press("Enter");
  const boxes = page.getByRole("checkbox", { name: /^Select order / });
  await expect(boxes).toHaveCount(2);

  // The table scrolls in its own box, the page never sideways.
  const wide = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    return main.scrollWidth - main.clientWidth;
  });
  expect(wide).toBeLessThanOrEqual(1);

  const confirm = page.getByRole("button", { name: "Cash received" });
  await expect(confirm).toBeDisabled();
  await page.getByRole("checkbox", { name: "Select all" }).click();
  await page.getByLabel("Cash in hand (৳)").fill(String(total - 100));
  await expect(page.getByText("৳100 less than the ticked orders")).toBeVisible();
  // A difference needs a reason; none is asked for when the cash matches.
  await expect(confirm).toBeDisabled();
  const reason = page.getByLabel("Why does it differ?");
  await expect(page.getByText("No customer names, phone numbers or addresses")).toBeVisible();
  await reason.fill("Courier's charge");
  await expect(confirm).toBeEnabled();
  await page.getByLabel("Cash in hand (৳)").fill(String(total));
  await expect(page.getByText("The cash matches the total.")).toBeVisible();
  await expect(reason).toHaveCount(0);
  await page.getByLabel("Cash in hand (৳)").fill(String(total - 100));
  await expect(reason).toHaveValue("Courier's charge");

  await confirm.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("for 2 orders?");
  await expect(dialog).toContainText("are saved in the activity log");
  await dialog.getByRole("button", { name: "Cash received" }).click();

  await expect(
    page.getByText(/^Cash recorded: 2 orders.*was ৳100 less than the ticked orders/).first(),
  ).toBeVisible();
  for (const o of orders) {
    await expect(page.getByRole("checkbox", { name: `Select order ${o.display_id}` })).toHaveCount(
      0,
    );
    const { order } = await ok<{ order: { payment_status: string } }>(
      await owner.get(`/admin/orders/${o.id}?fields=payment_status`),
    );
    expect(order.payment_status).toBe("captured");
  }
});
