import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  createProduct,
  deleteLocation,
  firstLocation,
  ok,
  placeOrder,
  setStock,
  shopChannel,
  staffApi,
  stockAt,
  storeApi,
} from "../../api.ts";
import { doubleClick, staffState } from "../../staff.ts";

// Packing by stock location (issue 1779), as the Owner on a phone: an order whose stock is
// reserved at the second location is packed from there; the usual order shows nothing extra.

test.use({ storageState: staffState("owner"), viewport: { width: 390, height: 844 } });

test("packs an order from the location that holds its stock", async ({ page, browser }) => {
  test.slow();
  const owner = await staffApi("owner");
  const store = await storeApi(owner);
  const stamp = Date.now();
  const main = await firstLocation(owner);
  const { stock_location: branch } = await ok<{ stock_location: { id: string; name: string } }>(
    await owner.post("/admin/stock-locations", { data: { name: `E2E packing branch ${stamp}` } }),
  );
  await ok(
    await owner.post(`/admin/stock-locations/${branch.id}/sales-channels`, {
      data: { add: [await shopChannel(owner)] },
    }),
  );
  const orders: string[] = [];
  try {
    const orderAt = async (sku: string, location: string) => {
      const product = await createProduct(owner, { sku, manageInventory: true });
      const item = await setStock(owner, sku, location, 5);
      const order = await placeOrder(owner, store, product.variants[0]!.id);
      orders.push(order.id);
      return { item, order };
    };
    const usual = await orderAt(`E2E-PACK-A-${stamp}`, main.id);
    const elsewhere = await orderAt(`E2E-PACK-B-${stamp}`, branch.id);
    const stuck = await orderAt(`E2E-PACK-C-${stamp}`, branch.id);

    const button = page.getByRole("button", { name: `Pack from ${branch.name}` });
    const title = page.getByRole("heading", { name: "Pack this order here" });
    const answer = (id: string) =>
      page.waitForResponse((r) => r.url().endsWith(`/admin/orders/${id}/packing-locations`));

    const first = answer(usual.order.id);
    await page.goto(`/app/orders/${usual.order.id}`, { waitUntil: "domcontentloaded" });
    expect((await first).status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Invoice" })).toBeVisible();
    await expect(title).toHaveCount(0);

    await page.goto(`/app/orders/${elsewhere.order.id}`, { waitUntil: "domcontentloaded" });
    await expect(title).toBeVisible();
    await expect(button).toBeVisible();
    // Nothing of the section is wider than the phone.
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);

    // In Bangla too, with the switch every widget follows.
    await page.getByRole("button", { name: "বাংলা", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "এই অর্ডার এখান থেকে প্যাক করুন" })).toBeVisible();
    await page.getByRole("button", { name: "EN", exact: true }).first().click();

    await button.click();
    await expect(page.getByText("Marked as packed").first()).toBeVisible();
    await expect.poll(() => stockAt(owner, elsewhere.item, branch.id)).toBe(4);
    await expect(title).toHaveCount(0);

    // Its location is deleted: the steps, and whom to ask for who cannot do them (issue 1779). The
    // admin refuses that now (issue 2027), so the answer is changed to what such an old order gets.
    const locationGone = (on: Page) =>
      on.route(`**/admin/orders/${stuck.order.id}/packing-locations`, async (route) => {
        const res = await route.fetch();
        const plan = (await res.json()) as { locations: object[] };
        await route.fulfill({
          response: res,
          json: { ...plan, locations: plan.locations.map((l) => ({ ...l, name: null })) },
        });
      });
    await locationGone(page);
    const steps = /This stock is reserved at a deleted location/;
    const ask = /ask the Owner/;
    await page.goto(`/app/orders/${stuck.order.id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(steps)).toBeVisible();
    await expect(page.getByText(`Order ID: ${stuck.order.id}`)).toBeVisible();
    await expect(page.getByText(ask)).toHaveCount(0);
    const context = await browser.newContext({
      storageState: staffState("order_manager"),
      viewport: { width: 390, height: 844 },
    });
    const manager = await context.newPage();
    await locationGone(manager);
    await manager.goto(`/app/orders/${stuck.order.id}`, { waitUntil: "domcontentloaded" });
    await expect(manager.getByText(steps)).toBeVisible();
    await expect(manager.getByText(ask)).toBeVisible();
    await context.close();
  } finally {
    // The other specs run in a shop with one location that sells.
    await deleteLocation(owner, branch.id, orders);
  }
});

// The answers are played: the order only gives the page.
test("a double-click packs one location, not the next one too (issue 2499)", async ({ page }) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-PACK-2X-${Date.now()}`,
    manageInventory: false,
  });
  const order = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const sent: string[] = [];
  const all = [1, 2, 3].map((n) => ({ id: `e2e_${n}`, name: `Made-up branch ${n}` }));
  await page.route(`**/admin/orders/${order.id}/packing-locations`, (route) => {
    const locations = all
      .filter((l) => !sent.includes(l.id))
      .map((l) => ({ ...l, editable: true }));
    return route.fulfill({
      json: {
        lines: locations.map((l) => ({
          id: `line_${l.id}`,
          title: "Made-up camera",
          quantity: 1,
          short: 0,
          requires_shipping: true,
          location_ids: [l.id],
        })),
        locations,
        form_location_id: "e2e_form",
        takes_reserved: false,
        uses_reserved: false,
        without_stock: [],
      },
    });
  });
  await page.route(`**/admin/orders/${order.id}/fulfillments`, (route) => {
    sent.push((route.request().postDataJSON() as { location_id: string }).location_id);
    return route.fulfill({ json: {} });
  });
  await page.goto(`/app/orders/${order.id}`, { waitUntil: "domcontentloaded" });
  const pack = page.getByRole("button", { name: /^Pack from / });
  await expect(pack).toHaveCount(3);
  // The second click comes when the next location's button is there and can be pressed.
  await doubleClick(page, pack.first(), async () => {
    await expect(pack).toHaveCount(2);
    await expect(pack.first()).toBeEnabled();
  });
  await expect(pack).toHaveCount(2);
  expect(sent).toEqual(["e2e_1"]);
  await pack.first().click();
  await expect(pack).toHaveCount(1);
  expect(sent).toEqual(["e2e_1", "e2e_2"]);
});

// The steps the order page gives for a set with its parts at two locations, done as written.
test("a split set: the steps on the order page lead to one location", async ({ page }) => {
  test.slow();
  const owner = await staffApi("owner");
  const store = await storeApi(owner);
  const stamp = Date.now();
  const main = await firstLocation(owner);
  const { stock_location: branch } = await ok<{ stock_location: { id: string; name: string } }>(
    await owner.post("/admin/stock-locations", { data: { name: `E2E set branch ${stamp}` } }),
  );
  await ok(
    await owner.post(`/admin/stock-locations/${branch.id}/sales-channels`, {
      data: { add: [await shopChannel(owner)] },
    }),
  );
  try {
    const sku = `E2E-SET-${stamp}`;
    const set = await createProduct(owner, { sku, manageInventory: true });
    await setStock(owner, sku, main.id, 1);
    const part = `E2E-MOUNT-${stamp}`;
    const { inventory_item } = await ok<{ inventory_item: { id: string } }>(
      await owner.post("/admin/inventory-items", { data: { sku: part, title: part } }),
    );
    await setStock(owner, part, main.id, 1);
    const variant = set.variants[0]!.id;
    await ok(
      await owner.post(`/admin/products/${set.id}/variants/${variant}/inventory-items`, {
        data: { inventory_item_id: inventory_item.id, required_quantity: 1 },
      }),
    );
    const order = await placeOrder(owner, store, variant);
    // As in orders from before issue 1775: the part is reserved at the other location.
    await setStock(owner, part, branch.id, 1);
    const { reservations } = await ok<{ reservations: { id: string }[] }>(
      await owner.get(`/admin/reservations?inventory_item_id[]=${inventory_item.id}`),
    );
    await ok(
      await owner.post(`/admin/reservations/${reservations[0]!.id}`, {
        data: { location_id: branch.id },
      }),
    );
    const level = `/admin/inventory-items/${inventory_item.id}/location-levels/${main.id}`;
    await ok(await owner.post(level, { data: { stocked_quantity: 0 } }));
    await ok(await owner.delete(level));

    await page.goto(`/app/orders/${order.id}`, { waitUntil: "domcontentloaded" });
    const box = page.getByText(/Cannot be packed yet: its stock is reserved at/);
    await expect(box).toContainText(branch.name);
    const steps = page.locator("main ol.list-decimal > li");
    await expect(steps).toHaveCount(5);
    await expect(page.getByText(`Order ID: ${order.id}`)).toBeVisible();
    for (const step of await steps.all()) {
      const { x, width } = (await step.boundingBox())!;
      expect(x + width).toBeLessThanOrEqual(390);
    }

    // 1. In Inventory, open the part.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/app/inventory?q=${part}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("row").filter({ hasText: part }).getByText(part).first().click();
    const section = (name: string) =>
      page
        .locator("div")
        .filter({ has: page.getByRole("heading", { name, exact: true }) })
        .filter({ has: page.getByRole("table") })
        .last();
    const place = (name: string) => section("Locations").getByRole("row").filter({ hasText: name });
    const drawer = page.getByRole("dialog");
    const save = async () => {
      await drawer.getByRole("button", { name: "Save" }).click();
      await expect(drawer).toHaveCount(0);
    };
    const edit = async (row: Locator) => {
      await row.getByRole("button").last().click();
      await page.getByRole("menuitem", { name: "Edit" }).click();
    };

    // 2. The new location is not in the list yet.
    await expect(place(branch.name)).toBeVisible();
    await expect(place(main.name)).toHaveCount(0);
    await page.getByRole("link", { name: "Manage locations" }).click();
    await drawer.getByText(main.name, { exact: true }).click();
    await save();

    // 3. and 5. "In stock" of a location.
    const setInStock = async (location: string, value: string) => {
      await edit(place(location));
      await drawer.getByLabel("In stock").fill(value);
      await save();
    };
    await setInStock(main.name, "1");
    // 4. This order's reservation, by its Order ID.
    const reservation = section("Reservations").getByRole("row").filter({ hasText: order.id });
    await expect(reservation).toHaveCount(1);
    // The column cuts the end off. An ID starts with "order_" and 10 characters for the time it was
    // made: with those and some more in view, staff can tell the orders apart.
    const inView = (el: HTMLElement) =>
      Math.floor((el.textContent!.length * el.clientWidth) / el.scrollWidth);
    const seen = await reservation.getByText(order.id).evaluate(inView);
    expect(seen).toBeGreaterThanOrEqual(20);
    await edit(reservation);
    await drawer.getByRole("combobox").click();
    await page.getByRole("option", { name: main.name }).click();
    await save();
    await page.goBack();
    await setInStock(branch.name, "0");

    expect(await stockAt(owner, inventory_item.id, main.id)).toBe(1);
    expect(await stockAt(owner, inventory_item.id, branch.id)).toBe(0);
    await page.goto(`/app/orders/${order.id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Invoice" })).toBeVisible();
    await expect(box).toHaveCount(0);
    const { lines } = await ok<{ lines: { id: string; quantity: number }[] }>(
      await owner.get(`/admin/orders/${order.id}/packing-locations`),
    );
    await ok(
      await owner.post(`/admin/orders/${order.id}/fulfillments`, {
        data: { items: lines.map(({ id, quantity }) => ({ id, quantity })) },
      }),
    );
  } finally {
    await deleteLocation(owner, branch.id);
  }
});
