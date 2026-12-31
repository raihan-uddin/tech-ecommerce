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

// Our cards on the order page follow Medusa's own buttons without a reload, and without asking the
// server on a timer; the queue shows a replacement that still has to leave (issue 2090).

test.use({ storageState: staffState("owner") });
test.setTimeout(120_000);

const HINT = "First create the fulfilment (Fulfill items) above, then book the courier.";

async function newOrder(pickup = false) {
  const owner = await staffApi("owner");
  const sku = `E2E-CARDS-${Date.now()}`;
  const product = await createProduct(owner, { sku, manageInventory: true });
  await setStock(owner, sku, (await firstLocation(owner)).id, 9);
  const variant_id = product.variants[0]!.id;
  const store = await storeApi(owner);
  return { owner, variant_id, ...(await placeOrder(owner, store, variant_id, undefined, pickup)) };
}

/** Opens the order. `sameLoad` fails when the page was loaded again since. */
async function openOrder(page: Page, id: string) {
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  await loaded(page, "the order page");
  await page.evaluate(() => document.documentElement.setAttribute("data-first-load", ""));
  return {
    sameLoad: () => expect(page.locator("html[data-first-load]")).toHaveCount(1),
  };
}

/** One of Medusa's own boxes on the page, by its heading. */
const box = (page: Page, heading: string) =>
  page
    .locator("main div")
    .filter({ has: page.getByRole("heading", { name: heading, exact: true }) })
    .filter({ has: page.getByRole("button") })
    .last();

async function choose(page: Page, heading: string, item: string) {
  await box(page, heading).getByRole("button").last().click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

async function fulfil(page: Page) {
  await choose(page, "Unfulfilled Items", "Fulfill items");
  await loaded(page, "the packing form");
  await page.getByRole("button", { name: "Create Fulfillment", exact: true }).click();
}

test("the courier form comes with the parcel and goes with it; no request while nothing happens", async ({
  page,
}) => {
  const { id } = await newOrder();
  const { sameLoad } = await openOrder(page, id);
  const hint = page.getByText(HINT);
  const ship = page.locator("button[data-courier-ship]");
  await expect(hint).toBeVisible();
  await expect(ship).toHaveCount(0);

  await fulfil(page);
  await expect(ship).toBeVisible();
  await expect(hint).toHaveCount(0);
  // The history card too, not only the box for the parcel.
  await expect(page.getByRole("cell", { name: /fulfil/ }).first()).toBeVisible();

  await loaded(page, "after packing");
  const asked: string[] = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith("/admin/orders/")) asked.push(path);
  });
  await page.waitForTimeout(5_000);
  expect(asked).toEqual([]);

  await choose(page, "Fulfillment #1", "Cancel");
  await page.getByRole("alertdialog").getByRole("button", { name: "Continue" }).click();
  await expect(hint).toBeVisible();
  await expect(ship).toHaveCount(0);
  await sameLoad();
});

test("the showroom payment box comes when the order is picked up", async ({ page }) => {
  const { id } = await newOrder(true);
  const { sameLoad } = await openOrder(page, id);
  const payment = page.getByText("Showroom payment", { exact: true });
  await fulfil(page);
  const pickedUp = page.getByRole("button", { name: "Mark as picked up", exact: true });
  await expect(pickedUp).toBeVisible();
  await expect(payment).toHaveCount(0);
  await pickedUp.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Continue" }).click();
  await expect(payment).toBeVisible();
  await sameLoad();
});

test("a confirmed exchange shows on the order page and is work to do in the queue", async ({
  page,
}) => {
  const { owner, id, display_id, variant_id } = await newOrder();
  const url = `/admin/orders/${id}`;
  const post = async <T = unknown>(path: string, data: object = {}) =>
    ok<T>(await owner.post(path, { data }));
  type Order = {
    items: { id: string }[];
    fulfillments: { id: string }[];
    shipping_methods: { shipping_option_id: string }[];
  };
  const fields = "items.id,fulfillments.id,shipping_methods.shipping_option_id";
  const read = async () =>
    (await ok<{ order: Order }>(await owner.get(`${url}?fields=${fields}`))).order;
  const placed = await read();
  const items = placed.items.map((i) => ({ id: i.id, quantity: 1 }));
  const delivery = placed.shipping_methods[0]!.shipping_option_id;
  await post(`${url}/fulfillments`, { items });
  const parcel = `${url}/fulfillments/${(await read()).fulfillments[0]!.id}`;
  const additional_data = { courier: "own_delivery" };
  await post(`${parcel}/shipments`, { items, labels: [], additional_data });
  await post(`${parcel}/mark-as-delivered`);

  // Medusa's own exchange page begins the exchange when it opens.
  const begun = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/admin/exchanges",
  );
  await page.goto(`/app/orders/${id}/exchanges`, { waitUntil: "domcontentloaded" });
  const { exchange } = (await (await begun).json()) as { exchange: { id: string } };
  await post(`/admin/exchanges/${exchange.id}/inbound/items`, { items });
  await post(`/admin/exchanges/${exchange.id}/outbound/items`, {
    items: [{ variant_id, quantity: 1 }],
  });
  // Without a delivery method Medusa reserves nothing for the new product, and it cannot be packed.
  await post(`/admin/exchanges/${exchange.id}/outbound/shipping-method`, {
    shipping_option_id: delivery,
    custom_amount: 0,
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await loaded(page, "the exchange form");
  const card = page.getByText("Exchange: old product not here yet");
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Confirm Exchange", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(`**/app/orders/${id}`);
  await expect(card).toBeVisible();

  await page.goto("/app/order-queue", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: /^Parcel to send \([1-9]/ }).click();
  await loaded(page, "the tab Parcel to send");
  const row = page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: `#${display_id}`, exact: true }) });
  await expect(row).toContainText("Return");
  await expect(row).toContainText("1 left to pack");
  await row.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Mark packed", exact: true }).click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("1 of them already had a parcel");
  await question.getByRole("button", { name: "Mark packed", exact: true }).click();
  // Packed is not sent: it stays in the tab until the parcel leaves.
  await expect(row).toContainText("Packed, not sent yet");
});
