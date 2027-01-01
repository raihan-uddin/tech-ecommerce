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
import { createFulfillment, loaded, staffState } from "../../staff.ts";

// Medusa's own order pages (issue 2089, patches/@medusajs__dashboard): packing, a return, receiving
// it, a claim and an exchange send no email, so they show no "Send notification" and say so to the
// server. The parcel's own emails still go out afterwards.

test.use({ storageState: staffState("owner") });

/** The page has no switch to notify; `save` sends one request to `path`, without a notification. */
async function savesWithoutEmail(page: Page, path: RegExp, save: () => Promise<void>) {
  await loaded(page, `the form for ${path}`);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Send notification", { exact: true })).toHaveCount(0);
  const answered = page.waitForResponse(
    (r) => r.request().method() === "POST" && path.test(new URL(r.url()).pathname),
  );
  await save();
  const answer = await answered;
  expect(answer.ok(), `${path} → ${answer.status()}`).toBe(true);
  expect(answer.request().postDataJSON()).toMatchObject({ no_notification: true });
}

const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

/** A button whose form asks "Are you sure?" first. */
async function confirm(page: Page, name: string) {
  await press(page, name);
  await page.getByRole("alertdialog").getByRole("button", { name: "Continue" }).click();
}

test("pack, return, receive, claim and exchange: no switch, no notification; the parcel's emails still go out", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const owner = await staffApi("owner");
  const store = await storeApi(owner);
  const sku = `E2E-NOMAIL-${Date.now()}`;
  const location = await firstLocation(owner);
  const product = await createProduct(owner, { sku, manageInventory: true });
  const variant_id = product.variants[0]!.id;
  await setStock(owner, sku, location.id, 9);

  /** An order packed on the page, then sent and delivered: its product, for the next page. */
  const delivered = async () => {
    const { id } = await placeOrder(owner, store, variant_id);
    const url = `/admin/orders/${id}`;
    await page.goto(`/app/orders/${id}/fulfillment?requires_shipping=true`, {
      waitUntil: "domcontentloaded",
    });
    await savesWithoutEmail(page, /\/admin\/orders\/\w+\/fulfillments$/, () =>
      createFulfillment(page),
    );
    type Order = { items: { id: string }[]; fulfillments: { id: string }[] };
    const { order } = await ok<{ order: Order }>(
      await owner.get(`${url}?fields=items.id,fulfillments.id`),
    );
    const items = order.items.map((i) => ({ id: i.id, quantity: 1 }));
    const parcel = `${url}/fulfillments/${order.fulfillments[0]!.id}`;
    const additional_data = { courier: "own_delivery" };
    await ok(
      await owner.post(`${parcel}/shipments`, { data: { items, labels: [], additional_data } }),
    );
    await ok(await owner.post(`${parcel}/mark-as-delivered`, { data: {} }));

    const templates = async () => {
      const { notifications } = await ok<{
        notifications: { template: string; data: { order_id?: string } | null }[];
      }>(await owner.get("/admin/notifications?channel=email&limit=100&fields=template,data"));
      return notifications.filter((n) => n.data?.order_id === id).map((n) => n.template);
    };
    await expect
      .poll(templates, { timeout: 20_000 })
      .toEqual(expect.arrayContaining(["order-shipped", "order-delivered"]));
    return { id, items };
  };

  /** Opens a page that begins a change of the order, and returns what it began. */
  const begin = async (path: string, kind: "return" | "claim" | "exchange") => {
    const begun = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === `/admin/${kind}s`,
    );
    await page.goto(`/app/orders/${path}`, { waitUntil: "domcontentloaded" });
    return ((await (await begun).json()) as Record<string, { id: string }>)[kind]!.id;
  };

  const first = await delivered();
  const returnId = await begin(`${first.id}/returns`, "return");
  await ok(await owner.post(`/admin/returns/${returnId}`, { data: { location_id: location.id } }));
  await ok(
    await owner.post(`/admin/returns/${returnId}/request-items`, { data: { items: first.items } }),
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await savesWithoutEmail(page, /\/admin\/returns\/\w+\/request$/, () =>
    confirm(page, "Confirm Return"),
  );
  await page.waitForURL(`**/app/orders/${first.id}`);

  await page.goto(`/app/orders/${first.id}/returns/${returnId}/receive`, {
    waitUntil: "domcontentloaded",
  });
  await savesWithoutEmail(page, /\/admin\/returns\/\w+\/receive\/confirm$/, () =>
    press(page, "Save"),
  );
  await page.waitForURL(`**/app/orders/${first.id}`);

  for (const [kind, button] of [
    ["claim", "Confirm Claim"],
    ["exchange", "Confirm Exchange"],
  ] as const) {
    const order = await delivered();
    const change = `/admin/${kind}s/${await begin(`${order.id}/${kind}s`, kind)}`;
    await ok(await owner.post(`${change}/inbound/items`, { data: { items: order.items } }));
    const items = [{ variant_id, quantity: 1 }];
    await ok(await owner.post(`${change}/outbound/items`, { data: { items } }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await savesWithoutEmail(page, new RegExp(`/admin/${kind}s/\\w+/request$`), () =>
      confirm(page, button),
    );
    await page.waitForURL(`**/app/orders/${order.id}`);
  }
});
