import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Shipments screen (issues 492 and 856): real packed orders, one of them sent by hand. No courier
// is connected here and none is ever contacted: the second test answers the courier requests in
// the browser (a made-up Pathao and eCourier). The server side is tested with a fake courier in
// apps/backend/integration-tests/http/{shipments,courier-connector}.spec.ts.

test.use({ storageState: staffState("owner") });
// Each test places and packs its own orders first.
test.setTimeout(60_000);

type Parcel = { orderId: string; displayId: number; id: string };

/** Two or more packed orders of a new product. */
async function packed(owner: APIRequestContext, count: number): Promise<Parcel[]> {
  const store = await storeApi(owner);
  const product = await createProduct(owner, {
    sku: `E2E-SHP-${Date.now()}`,
    manageInventory: false,
  });
  const parcels: Parcel[] = [];
  for (let i = 0; i < count; i++) {
    const order = await placeOrder(owner, store, product.variants[0]!.id);
    await ok(
      await owner.post(`/admin/orders/${order.id}/fulfillments`, {
        data: { items: await lines(owner, order.id) },
      }),
    );
    const { order: full } = await ok<{ order: { fulfillments: { id: string }[] } }>(
      await owner.get(`/admin/orders/${order.id}?fields=fulfillments.id`),
    );
    parcels.push({
      orderId: order.id,
      displayId: order.display_id,
      id: full.fulfillments[0]!.id,
    });
  }
  return parcels;
}

async function lines(owner: APIRequestContext, orderId: string) {
  const { order } = await ok<{ order: { items: { id: string; quantity: number }[] } }>(
    await owner.get(`/admin/orders/${orderId}?fields=items.id,items.quantity`),
  );
  return order.items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
}

const row = (page: Page, p: Parcel) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name: `#${p.displayId}` }) });
const tick = (page: Page, p: Parcel) =>
  page.getByRole("checkbox", { name: `Select parcel #${p.displayId}` }).check();
/** Opens a select and takes an option by keyboard: the list sits over the box. */
async function choose(page: Page, box: string, option: string) {
  await page.getByRole("combobox", { name: box, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).press("Enter");
}
const open = async (page: Page) => {
  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/shipments");
};

test("shows parcels sent by hand and offers no booking while no courier is connected", async ({
  page,
  browser,
}) => {
  const owner = await staffApi("owner");
  const [hand, waiting, own] = (await packed(owner, 3)) as [Parcel, Parcel, Parcel];
  await ok(
    await owner.post(`/admin/orders/${own.orderId}/fulfillments/${own.id}/shipments`, {
      data: {
        items: await lines(owner, own.orderId),
        labels: [],
        additional_data: { courier: "own_delivery", carried_by: "Test Rider" },
      },
    }),
  );
  // A typed link leads to the website of a courier whose link the Owner saved.
  const couriers = (tracking_url_templates: object) =>
    owner.post("/admin/settings/couriers", { data: { value: { tracking_url_templates } } });
  await ok(await couriers({ sundarban: "https://courier.example/{tracking_number}" }));
  await ok(
    await owner.post(`/admin/orders/${hand.orderId}/fulfillments/${hand.id}/shipments`, {
      data: {
        items: await lines(owner, hand.orderId),
        labels: [
          {
            tracking_number: "E2E-HAND-1",
            tracking_url: "https://courier.example/E2E-HAND-1",
            label_url: "",
          },
        ],
        additional_data: { courier: "Sundarban Courier" },
      },
    }),
  );
  await ok(await couriers({}));

  await open(page);
  await expect(row(page, hand)).toContainText("Sent by hand");
  await expect(row(page, hand)).toContainText("Handed to courier");
  await expect(row(page, hand).getByRole("link", { name: "E2E-HAND-1" })).toHaveAttribute(
    "href",
    "https://courier.example/E2E-HAND-1",
  );
  await expect(row(page, waiting)).toContainText("Waiting for a courier");
  await expect(row(page, own)).toContainText("Own delivery");
  await expect(row(page, own)).toContainText("Test Rider");
  await expect(row(page, own)).toContainText("On the way");
  await expect(row(page, own)).not.toContainText("Sent by hand");
  await expect(page.getByText(/^Cash your own team still has to collect: ৳/)).toBeVisible();
  await expect(page.getByText("No courier is connected.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Book selected/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Courier price and areas" })).toHaveCount(0);

  // Counters match the rows of their tab, and the filters narrow both.
  await page.getByRole("tab", { name: /^Waiting for a courier/ }).click();
  await expect(row(page, waiting)).toBeVisible();
  await expect(row(page, hand)).toHaveCount(0);
  await page.getByRole("tab", { name: /^All/ }).click();
  await choose(page, "Courier", "Sundarban Courier");
  await expect(row(page, hand)).toBeVisible();
  await expect(row(page, waiting)).toHaveCount(0);
  await expect(row(page, own)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Waiting for a courier (0)" })).toBeVisible();
  await choose(page, "Courier", "Own delivery");
  await expect(row(page, own)).toBeVisible();
  await expect(row(page, hand)).toHaveCount(0);

  // The parcel leads to its order.
  await page.getByRole("link", { name: `#${own.displayId}` }).click();
  await expect(page).toHaveURL(new RegExp(`/app/orders/${own.orderId}$`));

  // The warehouse works from this list without the customers' phone numbers.
  const phone = /\+?(88)?01\d{9}/;
  await openScreen(page, "/shipments");
  await expect(row(page, waiting)).toContainText(phone);
  const warehouse = await browser.newContext({ storageState: staffState("warehouse_stock") });
  const theirs = await warehouse.newPage();
  await open(theirs);
  await expect(row(theirs, waiting)).toBeVisible();
  await expect(row(theirs, waiting)).not.toContainText(phone);
  await warehouse.close();
});

test("books ticked parcels, shows each result, and asks a courier for areas and a price", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const [first, second, third] = (await packed(owner, 3)) as [Parcel, Parcel, Parcel];

  const asked: string[] = [];
  const bookings: { courier: string; sandbox: boolean; parcels: Record<string, unknown>[] }[] = [];
  await page.route("**/admin/couriers", async (route) => {
    const res = await route.fetch();
    const { couriers } = (await res.json()) as { couriers: { code: string }[] };
    const on: Record<string, object> = {
      pathao: { api: true, actions: ["check", "quote", "areas"] },
      ecourier: {
        api: true,
        actions: ["areas"],
        destination: ["city", "thana", "area", "zip"],
        sandbox: true,
      },
    };
    await route.fulfill({
      response: res,
      json: { couriers: couriers.map((c) => ({ ...c, ...on[c.code] })) },
    });
  });
  await page.route("**/admin/couriers/*/areas*", (route) => {
    const url = new URL(route.request().url());
    asked.push(url.pathname.split("/").at(-2) + url.search);
    const key = [...url.searchParams.keys()].at(-1) ?? "none";
    const place: Record<string, string> = {
      none: "Test City",
      city_id: "Test Zone",
      zone_id: "Test Area",
      city: "Test Thana",
      thana: "1207",
      postcode: "Test Area",
    };
    return route.fulfill({ json: { areas: [{ id: "11", name: place[key] }] } });
  });
  await page.route("**/admin/couriers/*/quote*", (route) => {
    asked.push(`quote${new URL(route.request().url()).search}`);
    return route.fulfill({ json: { quote: { delivery_fee: 60, cod_fee: 50 } } });
  });
  await page.route("**/admin/courier-bookings", (route) => {
    const body = route.request().postDataJSON() as (typeof bookings)[number];
    bookings.push(body);
    const results = body.parcels.map((p) =>
      p.fulfillment_id === first.id
        ? { fulfillment_id: p.fulfillment_id, ok: true, booking: { tracking_number: "TC-1" } }
        : p.fulfillment_id === second.id
          ? { fulfillment_id: p.fulfillment_id, ok: false, message: "The courier said no." }
          : {
              fulfillment_id: p.fulfillment_id,
              ok: false,
              message: "The courier did not answer.",
              unclear: true,
            },
    );
    return route.fulfill({ json: { results } });
  });

  await open(page);

  // Price and areas.
  await page.getByRole("button", { name: "Courier price and areas" }).click();
  const show = page.getByRole("button", { name: "Show the price" });
  await expect(show).toBeDisabled();
  await choose(page, "City", "Test City");
  await choose(page, "Zone", "Test Zone");
  await page.getByLabel("Cash to collect (৳)").fill("5000");
  await show.click();
  await expect(page.getByText("Delivery charge: ৳60 · Cash collection charge: ৳50")).toBeVisible();
  expect(asked).toContain("quote?recipient_city=11&recipient_zone=11&cod_amount=5000");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();

  // Booking: one request per parcel, and one refusal does not hide the other results.
  await expect(page.getByRole("button", { name: "Book selected (0)" })).toBeDisabled();
  await tick(page, first);
  await tick(page, second);
  await tick(page, third);
  await page.getByRole("button", { name: "Book selected (3)" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Cash on delivery: ৳", { exact: false }).first()).toBeVisible();
  await drawer.getByRole("button", { name: "Book with Pathao" }).click();
  await expect(drawer.getByText("Booked: TC-1")).toBeVisible();
  await expect(drawer.getByText("Problem: The courier said no.")).toBeVisible();
  await expect(drawer.getByText("Not certain: The courier did not answer.")).toBeVisible();
  await expect(drawer.getByRole("status")).toHaveText(
    "1 booked, 1 not certain, 1 with a problem, 0 to go",
  );
  await expect(drawer.getByRole("button", { name: "Book with Pathao" })).toHaveCount(0);
  expect(bookings).toHaveLength(3);
  expect(bookings).toContainEqual({
    courier: "pathao",
    sandbox: false,
    parcels: [{ order_id: first.orderId, fulfillment_id: first.id }],
  });
  await drawer.getByRole("button", { name: "Close" }).last().click();

  // A courier that needs the destination in its own names: chosen from its own lists.
  await tick(page, first);
  await page.getByRole("button", { name: "Book selected (1)" }).click();
  await choose(page, "Courier", "eCourier (test)");
  await expect(drawer.getByText("This courier is in test mode")).toBeVisible();
  const book = drawer.getByRole("button", { name: "Book with eCourier (test)" });
  await expect(book).toBeDisabled();
  await choose(page, "City", "Test City");
  await choose(page, "Thana", "Test Thana");
  await choose(page, "Post code", "1207");
  await choose(page, "Area", "Test Area");
  await book.click();
  await expect(drawer.getByText("Booked: TC-1")).toBeVisible();
  expect(bookings.at(-1)).toEqual({
    courier: "ecourier",
    sandbox: true,
    parcels: [
      {
        order_id: first.orderId,
        fulfillment_id: first.id,
        destination: { city: "Test City", thana: "Test Thana", area: "Test Area", zip: "1207" },
      },
    ],
  });

  // On a tablet and a phone the page itself never scrolls sideways, nor does the open drawer.
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const box of [page.locator("html"), drawer])
      expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    // Polled: a drawer slides in again when the layout changes.
    await expect
      .poll(async () => {
        const at = (await drawer.boundingBox())!;
        return at.x >= 0 && at.x + at.width <= width;
      })
      .toBe(true);
  }
});

test("a reload half way: what is booked, being booked and not started shows, and nothing is offered twice", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const [first, second, third] = (await packed(owner, 3)) as [Parcel, Parcel, Parcel];
  await page.route("**/admin/couriers", async (route) => {
    const res = await route.fetch();
    const { couriers } = (await res.json()) as { couriers: { code: string }[] };
    await route.fulfill({
      response: res,
      json: {
        couriers: couriers.map((c) => (c.code === "pathao" ? { ...c, api: true, actions: [] } : c)),
      },
    });
  });
  // The first booking goes through (the parcel really leaves, as the server does it), the second
  // gets no answer.
  const sent: unknown[] = [];
  await page.route("**/admin/courier-bookings", async (route) => {
    const [p] = (route.request().postDataJSON() as { parcels: { fulfillment_id: string }[] })
      .parcels;
    sent.push(p!.fulfillment_id);
    if (sent.length > 1) return; // never answered
    const parcel = [first, second, third].find((x) => x.id === p!.fulfillment_id)!;
    await ok(
      await owner.post(`/admin/orders/${parcel.orderId}/fulfillments/${parcel.id}/shipments`, {
        data: {
          items: await lines(owner, parcel.orderId),
          labels: [{ tracking_number: "E2E-TC-9", tracking_url: "", label_url: "" }],
          additional_data: { courier: "Pathao" },
        },
      }),
    );
    await route.fulfill({
      json: {
        results: [
          { fulfillment_id: parcel.id, ok: true, booking: { tracking_number: "E2E-TC-9" } },
        ],
      },
    });
  });

  await open(page);
  for (const p of [first, second, third]) await tick(page, p);
  await page.getByRole("button", { name: "Book selected (3)" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("button", { name: "Book with Pathao" }).click();
  const item = (p: Parcel) => drawer.getByRole("listitem").filter({ hasText: `#${p.displayId}` });
  // Booked in the order of the list: last packed first.
  await expect(item(third)).toContainText("Booked: E2E-TC-9");
  await expect(item(second)).toContainText("Booking now…");
  await expect(item(first)).toContainText("Not started yet");
  await expect(drawer.getByText("Booking is running. Keep this page open")).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Close" }).last()).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeVisible();

  // The browser asks before it leaves; staff leave all the same.
  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.type());
    void d.accept();
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  expect(asked).toEqual(["beforeunload"]);
  await expect(row(page, third)).toContainText("E2E-TC-9");
  await expect(row(page, second)).toContainText("Waiting for a courier");
  await expect(row(page, first)).toContainText("Waiting for a courier");
  for (const p of [first, second, third]) await tick(page, p);
  await expect(page.getByRole("button", { name: "Book selected (2)" })).toBeVisible();
  expect(sent).toEqual([third.id, second.id]);
});

test("the browser's Back button stops the booking; no answer from the server is not certain", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const parcels = await packed(owner, 3);
  await page.route("**/admin/couriers", async (route) => {
    const res = await route.fetch();
    const { couriers } = (await res.json()) as { couriers: { code: string }[] };
    await route.fulfill({
      response: res,
      json: {
        couriers: couriers.map((c) => (c.code === "pathao" ? { ...c, api: true, actions: [] } : c)),
      },
    });
  });
  // The connection breaks on the first parcel; the second one's answer waits for the test.
  let sent = 0;
  let answer = () => {};
  const waiting = new Promise<void>((r) => (answer = r));
  await page.route("**/admin/courier-bookings", async (route) => {
    if (++sent === 1) return route.abort();
    await waiting;
    await route.fulfill({
      json: { results: [{ fulfillment_id: "x", ok: false, message: "The courier said no." }] },
    });
  });

  await open(page);
  for (const p of parcels) await tick(page, p);
  await page.getByRole("button", { name: "Book selected (3)" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("button", { name: "Book with Pathao" }).click();
  await expect(drawer.getByText("Not certain: No answer from the server")).toBeVisible();
  await expect(drawer.getByRole("status")).toHaveText(
    "0 booked, 1 not certain, 0 with a problem, 2 to go",
  );
  await expect.poll(() => sent).toBe(2);

  await page.goBack();
  await expect(drawer).toBeHidden();
  const answered = page.waitForResponse("**/admin/courier-bookings");
  answer();
  await answered;
  await page.waitForTimeout(1000); // time enough for a third request, if there were one
  expect(sent).toBe(2);
});
