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
import { loaded, staffState } from "../../staff.ts";

// Medusa's own return pages (issue 1941, patches/@medusajs__dashboard): after staff confirm a
// return, receive its products or close the form, the page starts no second, empty one.

test.use({ storageState: staffState("owner") });

/** What the page itself changed about returns, e.g. "POST /admin/returns/:id/request". */
function changes(page: Page) {
  const sent: string[] = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() !== "GET" && path.startsWith("/admin/returns")) {
      sent.push(`${r.method()} ${path.replace(/return_\w+/, ":id")}`);
    }
  });
  return sent;
}

test("confirms, receives and closes a return by clicking; no change stays open", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const owner = await staffApi("owner");
  const sku = `E2E-RETURN-${Date.now()}`;
  const location = await firstLocation(owner);
  const product = await createProduct(owner, { sku, manageInventory: true });
  await setStock(owner, sku, location.id, 5);
  const { id } = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const url = `/admin/orders/${id}`;
  type Order = { items: { id: string }[]; fulfillments: { id: string }[] };
  const read = async () =>
    (await ok<{ order: Order }>(await owner.get(`${url}?fields=items.id,fulfillments.id`))).order;
  const items = (await read()).items.map((i) => ({ id: i.id, quantity: 1 }));
  await ok(await owner.post(`${url}/fulfillments`, { data: { items } }));
  const parcel = `${url}/fulfillments/${(await read()).fulfillments[0]!.id}`;
  const additional_data = { courier: "own_delivery" };
  await ok(
    await owner.post(`${parcel}/shipments`, { data: { items, labels: [], additional_data } }),
  );
  await ok(await owner.post(`${parcel}/mark-as-delivered`, { data: {} }));
  const openChange = async () =>
    (await ok<{ order: { order_change: unknown } }>(await owner.get(`${url}/preview`))).order
      .order_change ?? null;

  // The page begins the return itself; the product is added here.
  const sent = changes(page);
  const begun = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/admin/returns",
  );
  await page.goto(`/app/orders/${id}/returns`, { waitUntil: "domcontentloaded" });
  const { return: made } = (await (await begun).json()) as { return: { id: string } };
  await ok(await owner.post(`/admin/returns/${made.id}`, { data: { location_id: location.id } }));
  await ok(await owner.post(`/admin/returns/${made.id}/request-items`, { data: { items } }));
  await page.reload({ waitUntil: "domcontentloaded" });
  expect(sent).toEqual(["POST /admin/returns"]);

  await page.getByRole("button", { name: "Confirm Return" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(`**/app/orders/${id}`);
  await loaded(page, "after the confirmation");
  expect(sent.slice(1)).toEqual(["POST /admin/returns/:id/request"]);
  expect(await openChange()).toBeNull();

  sent.length = 0;
  await page.goto(`/app/orders/${id}/returns/${made.id}/receive`, {
    waitUntil: "domcontentloaded",
  });
  const receive = ["POST /admin/returns/:id/receive", "POST /admin/returns/:id/receive-items"];
  await expect.poll(() => sent).toEqual(receive);
  await loaded(page, "the receive form");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(`**/app/orders/${id}`);
  await loaded(page, "after receiving");
  expect(sent).toEqual([...receive, "POST /admin/returns/:id/receive/confirm"]);
  expect(await openChange()).toBeNull();

  // Closing the form cancels its return and begins no other; the page still works the next time.
  for (let i = 0; i < 3; i++) {
    sent.length = 0;
    await page.goto(`/app/orders/${id}/returns`, { waitUntil: "domcontentloaded" });
    await expect.poll(() => sent).toEqual(["POST /admin/returns"]);
    await loaded(page, "the return form");
    await page.keyboard.press("Escape");
    await page.waitForURL(`**/app/orders/${id}`);
    await loaded(page, "after closing the form");
    expect(sent).toEqual(["POST /admin/returns", "DELETE /admin/returns/:id/request"]);
    expect(await openChange()).toBeNull();
  }
});
