import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import {
  accountGreeting,
  axeViolations,
  expectRoomForBar,
  lowContrast,
  holdScripts,
  typeArea,
} from "./helpers.ts";

// The account area (#220-#224, #238) on the mock Store API (E2E_MOCK=1): dashboard, my orders
// (tabs, search, pages), order detail with the shipment timeline, address book, profile and
// security, and the track-order page's link. The mock follows the real shapes: GET /store/orders
// (own orders, `fulfillment_status`), GET /store/orders/:id/tracking (#624; 404 for someone else's
// order), core's customer address routes and POST /store/customers/me (no `email`, no new phone). EN and /bn; desktop and
// mobile (playwright projects).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
/** Test-only password for mock accounts (matches the 10+ characters with a digit rule). */
const PASSWORD = `camera-${"pass"}1`;
/** The publishable key matters on a real backend (the mock ignores it). */
const PK = { "x-publishable-api-key": process.env.MEDUSA_PUBLISHABLE_KEY ?? "pk_mock" };
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

type Json = Record<string, unknown>;
type Placed = { id: string; display_id: number; total: number };

/** A customer created straight on the mock, and their session token. */
async function customer(
  request: APIRequestContext,
  phone: string,
  first = "Karim",
  email?: string,
) {
  const reg = await request.post(`${MOCK}/auth/customer/phonepass/register`, {
    data: { phone, password: PASSWORD, ...(email ? { email } : {}) },
  });
  const { token: registration } = (await reg.json()) as { token: string };
  await request.post(`${MOCK}/store/customers`, {
    headers: { ...PK, authorization: `Bearer ${registration}` },
    data: { first_name: first, last_name: "Ahmed", ...(email ? { email } : {}) },
  });
  const login = await request.post(`${MOCK}/auth/customer/phonepass`, {
    data: { identifier: phone, password: PASSWORD },
  });
  return ((await login.json()) as { token: string }).token;
}

/** An order placed on the mock API as that customer (the checkout page has its own spec). */
async function placeOrder(
  request: APIRequestContext,
  token: string,
  o: { variants?: string[]; pickup?: boolean } = {},
): Promise<Placed> {
  const post = async (path: string, data: Json = {}) =>
    (await (
      await request.post(`${MOCK}${path}`, { data, headers: { authorization: `Bearer ${token}` } })
    ).json()) as Json;
  const { cart } = (await post("/store/carts")) as { cart: { id: string } };
  for (const variant_id of o.variants ?? ["variant_2"]) {
    await post(`/store/carts/${cart.id}/line-items`, { variant_id, quantity: 1 });
  }
  await request.post(`${MOCK}/store/carts/${cart.id}/customer`, {
    headers: { authorization: `Bearer ${token}` },
  });
  await post(`/store/carts/${cart.id}`, {
    shipping_address: {
      first_name: "Karim Ahmed",
      phone: "01700000000",
      address_1: "House 12, Road 4",
      address_2: "Mirpur",
      city: "Dhaka",
      province: "Dhaka",
      country_code: "bd",
    },
    metadata: { locale: "en", note: "ring the bell" },
  });
  await post(`/store/carts/${cart.id}/shipping-methods`, {
    option_id: o.pickup ? "so_pickup" : "so_dhaka",
  });
  const { payment_collection } = (await post("/store/payment-collections", {
    cart_id: cart.id,
  })) as { payment_collection: { id: string } };
  await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
    provider_id: o.pickup ? "pp_showroom_default" : "pp_system_default",
  });
  const done = (await post(`/store/carts/${cart.id}/complete`)) as { order: Placed };
  return done.order;
}

/** What staff do in admin: cancel, mark ready for pickup, book a courier (#624). */
const staff = (request: APIRequestContext, orderId: string, data: Json) =>
  request.post(`${MOCK}/__mock/orders/${orderId}`, { data });

async function signIn(page: Page, phone: string, next: string, bn = false) {
  await page.goto(`${bn ? "/bn" : ""}/account/login?next=${encodeURIComponent(next)}`);
  await page.getByRole("textbox", { name: bn ? "মোবাইল নম্বর" : "Mobile number" }).fill(phone);
  await page.getByLabel(bn ? "পাসওয়ার্ড" : "Password").fill(PASSWORD);
  await page.getByRole("button", { name: bn ? "লগইন" : "Sign in", exact: true }).click();
  // "load" also waits for prefetched routes (the trace sat on the sign-in page until the test
  // clock ran out, issue 952). The document being parsed is the sign-in having finished.
  await page.waitForURL((u) => u.pathname === next, { waitUntil: "domcontentloaded" });
}

const noindex = (page: Page) =>
  expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

test("dashboard: a new customer sees empty states and the account menu", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  await signIn(page, phone, "/account");
  await noindex(page);
  const main = page.locator("main");
  // Phones: the h1 is visually hidden (M10 draws the profile card instead) but still the heading.
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(accountGreeting("Karim"));
  await expect(main).toContainText(phone);
  await expect(main.getByText("Total orders")).toBeVisible();
  await expect(main.getByRole("heading", { name: "No orders yet" })).toBeVisible();
  // An order placed without signing in is not listed here: the way to find it (issue 2112).
  await expect(main).toContainText("Ordered without signing in?");
  await expect(main.getByRole("link", { name: "Track it here" })).toHaveAttribute(
    "href",
    "/track-order",
  );
  await expect(main.getByRole("link", { name: "Start Shopping" })).toHaveAttribute("href", "/");
  // One menu is shown: the sidebar from tablet up, the list on phones (M10).
  const menu = main.getByRole("navigation", { name: "Account menu" });
  await expect(menu).toHaveCount(1);
  if (!isMobile) {
    await expect(menu.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
  await menu.getByRole("link", { name: "My Orders" }).click();
  await page.waitForURL((u) => u.pathname === "/account/orders");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("My Orders");
  await expect(main.getByRole("heading", { name: "No orders yet" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Track it here" })).toHaveAttribute(
    "href",
    "/track-order",
  );
  if (isMobile) {
    // Phones: back to the account menu.
    await main.getByRole("link", { name: "My Account" }).click();
    await page.waitForURL((u) => u.pathname === "/account");
  }
});

test("dashboard: order tiles and the active order link to its tracking", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const delivered = await placeOrder(request, token);
  await staff(request, delivered.id, {
    created_at: "2026-11-20T08:00:00.000Z",
    shipments: [
      {
        courier: "Pathao",
        tracking_number: "PX1",
        tracking_url: null,
        shipped_at: "2026-11-21T08:00:00.000Z",
        delivered_at: "2026-11-22T08:00:00.000Z",
      },
    ],
  });
  const active = await placeOrder(request, token, { variants: ["variant_2", "variant_6"] });
  await signIn(page, phone, "/account");
  const main = page.locator("main");
  const tile = (label: string) => main.locator("dl > div").filter({ hasText: label }).locator("dd");
  await expect(tile("Total orders")).toHaveText("2");
  await expect(tile("In progress")).toHaveText("1");
  if (isMobile) {
    // Phones show the profile, three stats and the menu. The active-order card is from tablet up.
    await main.getByRole("link", { name: "My Orders" }).click();
    await page.waitForURL((u) => u.pathname === "/account/orders");
    await main.getByRole("link", { name: `Details of order #${active.display_id}` }).click();
  } else {
    const card = main.getByRole("region", { name: "Active order" });
    await expect(card).toContainText(`#${active.display_id}`);
    await expect(card).toContainText("+ 1 more");
    await card.getByRole("link", { name: "Track", exact: true }).click();
  }
  await page.waitForURL((u) => u.pathname === `/account/orders/${active.id}`);
});

test("my orders: status tabs with counts, search by order number, 10 per page", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const placed: Placed[] = [];
  for (let i = 0; i < 12; i++) {
    placed.push(
      await placeOrder(request, token, { variants: [i === 0 ? "variant_6" : "variant_2"] }),
    );
    // Distinct, increasing times, so "newest first" is the order they were placed in.
    await staff(request, placed[i]!.id, {
      created_at: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
    });
  }
  const [first, shipped, cancelled] = placed as [Placed, Placed, Placed];
  await staff(request, shipped.id, {
    shipments: [
      {
        courier: "Steadfast",
        tracking_number: "SF123",
        tracking_url: null,
        shipped_at: "2026-11-03T08:00:00.000Z",
        delivered_at: null,
      },
    ],
  });
  await staff(request, cancelled.id, { canceled: true });

  await signIn(page, phone, "/account/orders");
  await noindex(page);
  const main = page.locator("main");
  const cards = main.getByTestId("order-card");
  const tabs = main.getByRole("navigation", { name: "Filter orders by status" });
  await expect(main.getByText("12 orders", { exact: true })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "All (12)" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // Newest first, 10 per page.
  await expect(cards).toHaveCount(10);
  await expect(cards.first()).toContainText(`#${placed[11]!.display_id}`);
  await main.getByRole("link", { name: "Page 2" }).click();
  await page.waitForURL((u) => u.searchParams.get("page") === "2");
  await expect(cards).toHaveCount(2);
  await expect(cards.last()).toContainText(`#${first.display_id}`);

  await tabs.getByRole("link", { name: "Shipped (1)" }).click();
  await page.waitForURL((u) => u.searchParams.get("status") === "shipped");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText(`#${shipped.display_id}`);
  await expect(cards.first().getByTestId("order-status").filter({ visible: true })).toHaveText(
    "Shipped",
  );
  // Each row action names its order (ten rows per page).
  await expect(
    cards.first().getByRole("link", { name: `Track order #${shipped.display_id}`, exact: true }),
  ).toBeVisible();
  await tabs.getByRole("link", { name: "Cancelled (1)" }).click();
  await expect(cards.first()).toContainText(`#${cancelled.display_id}`);
  // No invoice for a cancelled order.
  await expect(cards.first().getByRole("link", { name: /^Invoice/ })).toHaveCount(0);
  await tabs.getByRole("link", { name: "Processing (10)" }).click();
  await expect(
    cards
      .first()
      .getByRole("link", { name: `Invoice for order #${placed[11]!.display_id}`, exact: true }),
  ).toHaveAttribute("href", new RegExp(`/api/account/orders/${placed[11]!.id}/invoice`));
  await expect(tabs.getByRole("link", { name: "Processing (10)" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Delivered (0)" })).toBeVisible();

  // Search by order number (with or without "#"), then by product name.
  await page.goto("/account/orders");
  // Issue 799: the orders search is a named landmark, apart from the header's product search.
  expect(await axeViolations(page)).toEqual([]);
  await main
    .getByRole("searchbox", { name: "Search by order number or product" })
    .fill(`#${first.display_id}`);
  await main.getByRole("searchbox", { name: "Search by order number or product" }).press("Enter");
  await page.waitForURL((u) => u.searchParams.get("q") === `#${first.display_id}`);
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText(`#${first.display_id}`);
  // Prices keep Latin digits and the BD grouping.
  await expect(cards.first()).toContainText(`৳${first.total.toLocaleString("en-IN")}`);
  await page.goto("/account/orders?q=no-such-product");
  await expect(main.getByRole("heading", { name: "No orders match" })).toBeVisible();
  await main.getByRole("link", { name: "Show all orders" }).click();
  await expect(cards).toHaveCount(10);
  // Issue 2112: older orders placed without signing in may be missing from the list.
  await expect(main).toContainText("Ordered without signing in?");
  await expect(main.getByRole("link", { name: "Track it here" })).toHaveAttribute(
    "href",
    "/track-order",
  );
  await page.goto("/bn/account/orders");
  await expect(cards).toHaveCount(10);
  await expect(main).toContainText("লগইন না করে অর্ডার করেছেন?");
  await expect(main.getByRole("link", { name: "অর্ডারটি এখানে ট্র্যাক করুন" })).toHaveAttribute(
    "href",
    "/bn/track-order",
  );
});

test("my orders: Buy again puts a delivered order's lines in the cart and reports refused ones", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const order = await placeOrder(request, token, { variants: ["variant_2", "variant_6"] });
  const delivered = {
    shipments: [
      {
        courier: "Steadfast",
        tracking_number: "SF9",
        tracking_url: null,
        shipped_at: "2026-11-03T08:00:00.000Z",
        delivered_at: "2026-11-04T08:00:00.000Z",
      },
    ],
  };
  await staff(request, order.id, delivered);
  await signIn(page, phone, "/account/orders");
  const main = page.locator("main");
  const again = main.getByRole("button", { name: `Buy again: order #${order.display_id}` });
  await expect(again.filter({ visible: true })).toHaveCount(1);
  // A line that is no longer sold (an id the backend does not know): skipped and reported.
  await again.filter({ visible: true }).evaluate((button) => {
    const form = button.closest("form")!;
    for (const [name, value] of [
      ["variant_id", "variant_gone"],
      ["quantity", "1"],
    ]) {
      const input = document.createElement("input");
      Object.assign(input, { type: "hidden", name, value });
      form.append(input);
    }
  });
  await again.filter({ visible: true }).click();
  await page.waitForURL((u) => u.pathname === "/cart" && u.searchParams.get("skipped") === "1");
  await expect(main.getByTestId("cart-line")).toHaveCount(2);
  await expect(main.getByText("1 item from your order could not be added")).toBeVisible();

  // Nothing can be added: back to the orders page with a message, not an empty cart.
  await page.goto("/account/orders");
  await again.filter({ visible: true }).evaluate((button) => {
    for (const input of button
      .closest("form")!
      .querySelectorAll<HTMLInputElement>('input[name="variant_id"]')) {
      input.value = "variant_gone";
    }
  });
  await again.filter({ visible: true }).click();
  await page.waitForURL((u) => u.pathname === "/account/orders" && u.searchParams.has("again"));
  await expect(main.getByText(/None of those items can be ordered right now/)).toBeVisible();
});

test("order detail: timeline, courier and tracking link once shipped, then delivered", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const order = await placeOrder(request, token, { variants: ["variant_2", "variant_6"] });
  await signIn(page, phone, "/account/orders");
  const main = page.locator("main");
  await main.getByRole("link", { name: `Details of order #${order.display_id}` }).click();
  await page.waitForURL((u) => u.pathname === `/account/orders/${order.id}`);
  await noindex(page);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(`Order #${order.display_id}`);
  await expect(main.getByTestId("order-status")).toHaveText("Processing");
  const steps = main.getByTestId("timeline-step");
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText("Order placed");
  await expect(steps.nth(0)).toHaveAttribute("data-done", "true");
  await expect(steps.nth(1)).toContainText("Sent");
  await expect(steps.nth(1)).toHaveAttribute("data-done", "false");
  // An order without delivery milestones (issue 789) reads exactly as before: no ETA either.
  await expect(main.getByTestId("eta")).toHaveCount(0);
  await expect(
    main.getByText(/Delivery details appear here when your order is sent/),
  ).toBeVisible();
  await expect(main.getByTestId("order-item")).toHaveCount(2);
  await expect(main.getByTestId("order-item").first()).toContainText("12 months warranty");
  await expect(main.getByTestId("order-total")).toHaveText(
    `৳${order.total.toLocaleString("en-IN")}`,
  );
  await expect(main.getByRole("region", { name: "Delivery address" })).toContainText(
    "House 12, Road 4, Mirpur, Dhaka",
  );
  await expect(main.getByRole("region", { name: "Payment" })).toContainText("Cash on Delivery");
  // The shopper's note for staff and other private metadata never reach the page.
  await expect(main).not.toContainText("ring the bell");

  await staff(request, order.id, {
    shipments: [
      {
        courier: "Pathao",
        tracking_number: "PX-88213345",
        tracking_url: "https://courier.example.com/track/PX-88213345",
        shipped_at: "2026-12-02T09:05:00.000Z",
        delivered_at: null,
        courier_status: "in_transit",
        courier_status_at: "2026-12-02T10:05:00.000Z",
      },
    ],
  });
  await page.reload();
  await expect(main.getByTestId("order-status")).toHaveText("Shipped");
  await expect(steps.nth(1)).toHaveAttribute("data-done", "true");
  // Dhaka time (UTC+6), Latin digits.
  await expect(steps.nth(1).locator("time")).toHaveText(/Dec 2, 3:05\sPM/i);
  const shipment = main.getByTestId("shipment");
  await expect(shipment).toContainText("Courier: Pathao");
  await expect(shipment).toContainText("Tracking number: PX-88213345");
  const link = shipment.getByRole("link", { name: /Track on the courier's website/ });
  await expect(link).toHaveAttribute("href", "https://courier.example.com/track/PX-88213345");
  await expect(link).toHaveAttribute("rel", /noopener/);
  // What the courier last reported, as on /track-order (issue 1717).
  await expect(shipment.getByTestId("courier-status")).toHaveText(
    /^Courier status: In transit · updated .*4:05/,
  );
  expect(await axeViolations(page)).toEqual([]);

  // Booked by hand from here on: no courier status, nothing extra shown.
  await staff(request, order.id, {
    shipments: [
      {
        courier: "Pathao",
        tracking_number: "PX-88213345",
        tracking_url: null,
        shipped_at: "2026-12-02T09:05:00.000Z",
        delivered_at: "2026-12-03T05:00:00.000Z",
      },
    ],
  });
  await page.reload();
  await expect(steps.nth(2)).toContainText("Delivered");
  await expect(steps.nth(2)).toHaveAttribute("data-done", "true");
  await expect(shipment.getByRole("link")).toHaveCount(0);
  await expect(shipment.getByTestId("courier-status")).toHaveCount(0);
});

// Delivery milestones staff set in admin (issue 789): packed, out for delivery and the ETA.
for (const bn of [false, true]) {
  test(`${bn ? "/bn " : ""}order detail: packed, out for delivery and the estimated delivery date`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await customer(request, phone);
    const order = await placeOrder(request, token);
    await staff(request, order.id, {
      tracking: { packed_at: "2026-12-02T04:00:00.000Z", eta: "2030-01-15" },
    });
    const path = `${bn ? "/bn" : ""}/account/orders/${order.id}`;
    await signIn(page, phone, path, bn);
    const main = page.locator("main");
    const steps = main.getByTestId("timeline-step");
    await expect(steps).toHaveCount(4);
    await expect(steps.nth(1)).toContainText(bn ? "প্যাক করা হয়েছে" : "Packed");
    await expect(steps.nth(1)).toHaveAttribute("data-done", "true");
    // Dhaka time (UTC+6), Latin digits.
    await expect(steps.nth(1).locator("time")).toHaveText(
      bn ? /^2 ডিসে, 10:00/ : /Dec 2, 10:00\sAM/i,
    );
    await expect(steps.nth(2)).toHaveAttribute("data-done", "false");
    const eta = main.getByTestId("eta");
    await expect(eta).toHaveText(
      bn ? "আনুমানিক ডেলিভারি: 15 জানুয়ারি, 2030" : "Estimated delivery: January 15, 2030",
    );
    // Still being prepared.
    await expect(main.getByTestId("order-status")).toHaveText(bn ? "প্রস্তুত হচ্ছে" : "Processing");

    await staff(request, order.id, {
      tracking: {
        packed_at: "2026-12-02T04:00:00.000Z",
        out_for_delivery_at: "2026-12-03T03:30:00.000Z",
        eta: "2030-01-15",
      },
      shipments: [
        {
          courier: "Pathao",
          tracking_number: "PX-789",
          tracking_url: null,
          shipped_at: "2026-12-02T09:05:00.000Z",
          delivered_at: null,
        },
      ],
    });
    await page.reload();
    await expect(steps).toHaveCount(5);
    await expect(steps.nth(3)).toContainText(bn ? "ডেলিভারি দিতে বের হয়েছে" : "Out for delivery");
    await expect(steps.nth(3)).toHaveAttribute("data-done", "true");
    await expect(steps.nth(4)).toHaveAttribute("data-done", "false");
    await expect(main.getByTestId("order-status")).toHaveText(bn ? "পাঠানো হয়েছে" : "Shipped");
    expect(await main.getByTestId("timeline-step").allInnerTexts()).not.toContainEqual(
      expect.stringMatching(/[০-৯]/),
    );
    await expect(eta).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);

    // Delivered: the ETA goes away.
    await staff(request, order.id, {
      shipments: [
        {
          courier: "Pathao",
          tracking_number: "PX-789",
          tracking_url: null,
          shipped_at: "2026-12-02T09:05:00.000Z",
          delivered_at: "2026-12-03T08:00:00.000Z",
        },
      ],
    });
    await page.reload();
    await expect(steps.nth(4)).toHaveAttribute("data-done", "true");
    await expect(eta).toHaveCount(0);
  });
}

test("order detail: store pickup becomes ready; a cancelled order says so", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const pickup = await placeOrder(request, token, { pickup: true });
  const cancelled = await placeOrder(request, token);
  await staff(request, pickup.id, { pickup_ready: "2026-12-02T04:00:00.000Z" });
  await staff(request, cancelled.id, { canceled: true });
  await signIn(page, phone, `/account/orders/${pickup.id}`);
  const main = page.locator("main");
  const badge = main.getByTestId("order-status");
  await expect(badge).toHaveText("Ready for pickup");
  const steps = main.getByTestId("timeline-step");
  await expect(steps.nth(1)).toContainText("Ready for pickup");
  await expect(steps.nth(1)).toHaveAttribute("data-done", "true");
  await expect(steps.nth(2)).toContainText("Collected");
  await expect(steps.nth(2)).toHaveAttribute("data-done", "false");
  // The showroom address comes from business settings.
  await expect(main.getByRole("region", { name: "Store Pickup" })).toContainText("Sample Tower");
  await expect(main.getByRole("region", { name: "Payment" })).toContainText("Pay at showroom");

  // Picked up at the counter: delivered without ever being shipped.
  await staff(request, pickup.id, {
    shipments: [
      {
        courier: null,
        tracking_number: null,
        tracking_url: null,
        shipped_at: null,
        delivered_at: "2026-12-03T05:00:00.000Z",
      },
    ],
  });
  await page.reload();
  await expect(badge).toHaveText("Delivered");
  await expect(steps.nth(2)).toHaveAttribute("data-done", "true");
  await expect(steps.nth(2).locator("time")).toHaveAttribute(
    "datetime",
    "2026-12-03T05:00:00.000Z",
  );
  await expect(main.getByTestId("shipment")).toHaveCount(0);

  await page.goto(`/account/orders/${cancelled.id}`);
  await expect(badge).toHaveText("Cancelled");
  await expect(main.getByText(/This order was cancelled/)).toBeVisible();
});

test("order detail on phones: status banner and the sticky invoice and help bar (#923)", async ({
  page,
  request,
  isMobile,
}) => {
  test.skip(!isMobile, "phone layout (M20)");
  const phone = newPhone();
  const token = await customer(request, phone);
  const order = await placeOrder(request, token);
  const cancelled = await placeOrder(request, token);
  await staff(request, cancelled.id, { canceled: true });
  await signIn(page, phone, `/account/orders/${order.id}`);
  const main = page.locator("main");
  await expect(main.getByTestId("status-banner")).toHaveText("We are preparing your order.");
  const bar = main.getByTestId("order-actions");
  await expect(bar).toBeVisible();
  const invoice = bar.getByRole("link", { name: "Download invoice" });
  await expect(invoice).toHaveAttribute(
    "href",
    `/api/account/orders/${order.id}/invoice?locale=en&back=order`,
  );
  const help = bar.getByRole("link", { name: "Get help" });
  for (const link of [invoice, help]) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  // The header buttons are the desktop copy: one visible invoice link on phones.
  await expect(main.getByRole("link", { name: "Download invoice" })).toHaveCount(1);

  await page.goto(`/account/orders/${cancelled.id}`);
  await expect(main.getByTestId("status-banner")).toHaveCount(0);
});

test("order detail on phones: the room kept for the bar is its height and the menu's (#2507)", async ({
  page,
  request,
  isMobile,
}) => {
  test.skip(!isMobile, "phone layout (M20)");
  const phone = newPhone();
  const order = await placeOrder(request, await customer(request, phone));
  await signIn(page, phone, `/account/orders/${order.id}`);
  for (const prefix of ["", "/bn"]) {
    await page.goto(`${prefix}/account/orders/${order.id}`);
    await expectRoomForBar(page, page.getByTestId("order-actions"));
  }
});

test("someone else's order is not found; signed out goes to login and back", async ({
  page,
  request,
}) => {
  const owner = await customer(request, newPhone());
  const order = await placeOrder(request, owner);
  const phone = newPhone();
  await customer(request, phone, "Rahim");

  // Signed out: login, then back to the page that was asked for (here: not this customer's).
  await page.goto(`/account/orders/${order.id}`);
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe(`/account/orders/${order.id}`);
  await page.getByRole("textbox", { name: "Mobile number" }).fill(phone);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === `/account/orders/${order.id}`);
  await expect(page.locator("main")).not.toContainText(`#${order.display_id}`);
  const res = await page.goto(`/account/orders/${order.id}`);
  expect(res?.status()).toBe(404);
  // And it is not in their list.
  await page.goto("/account/orders");
  await expect(page.locator("main").getByTestId("order-card")).toHaveCount(0);

  await page.context().clearCookies();
  await page.goto("/account/orders?status=shipped");
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/account/orders?status=shipped");
});

test("/bn: dashboard, orders and order detail in Bangla with Latin digits", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const order = await placeOrder(request, token);
  await staff(request, order.id, {
    shipments: [
      {
        courier: "Pathao",
        tracking_number: "PX-1",
        tracking_url: "https://courier.example.com/track/PX-1",
        shipped_at: "2026-12-02T09:05:00.000Z",
        delivered_at: null,
        courier_status: "in_transit",
        courier_status_at: "2026-12-02T10:05:00.000Z",
      },
    ],
  });
  await signIn(page, phone, "/bn/account", true);
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  const main = page.locator("main");
  // Phones: the h1 is visually hidden (M10 draws the profile card instead) but still the heading.
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(accountGreeting("Karim", "bn"));
  if (!isMobile) {
    await expect(main.getByRole("region", { name: "চলমান অর্ডার" })).toContainText(
      `#${order.display_id}`,
    );
  }
  await main
    .getByRole("navigation", { name: "অ্যাকাউন্ট মেনু" })
    .getByRole("link", {
      name: "আমার অর্ডার",
    })
    .click();
  await page.waitForURL((u) => u.pathname === "/bn/account/orders");
  await expect(main.getByText("1টি অর্ডার", { exact: true })).toBeVisible();
  await expect(main.getByRole("link", { name: "পাঠানো হয়েছে (1)" })).toBeVisible();
  const card = main.getByTestId("order-card");
  await expect(card.getByTestId("order-status").filter({ visible: true })).toHaveText(
    "পাঠানো হয়েছে",
  );
  await expect(card).toContainText(`৳${order.total.toLocaleString("en-IN")}`);
  await card.getByRole("link", { name: "বিস্তারিত" }).click();
  await page.waitForURL((u) => u.pathname === `/bn/account/orders/${order.id}`);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(`অর্ডার #${order.display_id}`);
  await expect(main.getByTestId("shipment")).toContainText("ট্র্যাকিং নম্বর: PX-1");
  await expect(main.getByTestId("courier-status")).toHaveText(
    /^কুরিয়ারের স্ট্যাটাস: পথে আছে · আপডেট .*4:05/,
  );
  // No Bangla digits anywhere on the page (owner decision).
  await expect(main).not.toContainText(/[০-৯]/);
});

test("track-order page links to my orders (signed out: via login)", async ({ page, request }) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/bn/track-order");
  await expect(
    page.locator("main").getByRole("link", { name: "আপনার অর্ডার দেখুন" }),
  ).toHaveAttribute("href", "/bn/account/orders");
  await page.goto("/track-order");
  await page.locator("main").getByRole("link", { name: "See your orders" }).click();
  await page.waitForURL((u) => u.pathname === "/account/login");
  await page.getByRole("textbox", { name: "Mobile number" }).fill(phone);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/account/orders");
});

/** Save / set-default / delete: a server-action POST to the address page (issue 952). */
function addressPost(page: Page) {
  return page.waitForResponse((res) => {
    const req = res.request();
    if (req.method() !== "POST" || !req.headers()["next-action"]) return false;
    return new URL(res.url()).pathname.endsWith("/account/addresses");
  });
}

/**
 * The address form prevents the native submit and starts the server action after the click
 * returns, so the click does not wait for the redirect. A 5s expect on the card list then
 * fails while Save is still disabled and the previous card is the only one (issue 952).
 * Wait for that POST, and when it leaves the form, for the list document.
 */
async function settleAddress(page: Page, act: () => Promise<unknown>, backToList: boolean) {
  const post = addressPost(page);
  const listed = backToList
    ? page.waitForURL((u) => u.pathname.endsWith("/account/addresses") && u.search === "", {
        waitUntil: "domcontentloaded",
      })
    : null;
  await act();
  await post;
  if (listed) await listed;
}

async function fillAddress(page: Page, division: string, district: string, line: string) {
  const form = page.locator("main form").filter({ hasText: "Save Address" });
  await form.getByLabel("Division").selectOption(division);
  const districtField = form.getByLabel("District");
  await expect(districtField).toBeEnabled();
  await districtField.selectOption(district);
  await typeArea(form, "Upazila / Thana", "Sadar");
  await form.getByLabel("Full address").fill(line);
  return form;
}

test("address book: add, set default, edit and delete", async ({ page, request }) => {
  const phone = newPhone();
  await customer(request, phone);
  await signIn(page, phone, "/account");
  const main = page.locator("main");
  await main
    .getByRole("navigation", { name: "Account menu" })
    .getByRole("link", { name: "Address Book" })
    .click();
  await page.waitForURL((u) => u.pathname === "/account/addresses");
  await noindex(page);
  await expect(main.getByRole("heading", { name: "No saved addresses yet" })).toBeVisible();
  await main.getByRole("link", { name: "Add new address" }).click();
  await page.waitForURL((u) => u.searchParams.has("add"));

  // The customer's own name and number are filled in; the rest is checked before saving.
  const form = main.locator("form").filter({ hasText: "Save Address" });
  await expect(form.getByLabel("Full name")).toHaveValue("Karim Ahmed");
  await expect(form.getByLabel("Mobile", { exact: true })).toHaveValue(phone);
  await form.getByRole("button", { name: "Save Address" }).click();
  await expect(form.getByText("This field is required.")).toHaveCount(4);
  await expect(form.getByLabel("Division")).toBeFocused();
  await fillAddress(page, "dhaka", "dhaka", "House 12, Road 4");
  await form.getByRole("radio", { name: "Office" }).check();
  // The first address is the default unless the customer says otherwise.
  await expect(form.getByLabel("Use as my default delivery address")).toBeChecked();
  await settleAddress(
    page,
    () => form.getByRole("button", { name: "Save Address" }).click({ noWaitAfter: true }),
    true,
  );
  const cards = main.getByTestId("address-card");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Office");
  await expect(cards.first()).toContainText("Default");
  await expect(cards.first()).toContainText(`Karim Ahmed · ${phone}`);
  // C-46/C-48: the default card has the 2 px brand border; on desktop and tablet the add
  // tile is 170 px tall (max 400).
  await expect(cards.first()).toHaveCSS("border-top-width", "2px");
  if ((page.viewportSize()?.width ?? 0) >= 768) {
    const tile = await main.getByTestId("add-address").boundingBox();
    expect(Math.round(tile!.height)).toBe(170);
    expect(tile!.width).toBeLessThanOrEqual(400);
  }
  // Dhaka district in Dhaka division is said once.
  await expect(cards.first()).toContainText("House 12, Road 4, Sadar, Dhaka");
  await expect(cards.first()).not.toContainText("Dhaka, Dhaka");

  await main.getByRole("link", { name: "Add new address" }).click();
  await fillAddress(page, "chattogram", "chattogram", "Level 7, Agrabad");
  await expect(form.getByLabel("Use as my default delivery address")).not.toBeChecked();
  await settleAddress(
    page,
    () => form.getByRole("button", { name: "Save Address" }).click({ noWaitAfter: true }),
    true,
  );
  await expect(cards).toHaveCount(2);
  const second = cards.filter({ hasText: "Level 7, Agrabad" });
  await expect(second).toContainText("Home");
  await settleAddress(
    page,
    () => second.getByRole("button", { name: /^Set as default/ }).click({ noWaitAfter: true }),
    false,
  );
  await expect(second).toContainText("Default");
  // One default at a time, shown first.
  await expect(main.getByText("Default", { exact: true })).toHaveCount(1);
  await expect(cards.first()).toContainText("Level 7, Agrabad");

  await second.getByRole("link", { name: /^Edit address/ }).click();
  await page.waitForURL((u) => u.searchParams.has("edit"));
  // The form opens below the cards: the page goes to it (issue 2113).
  await expect(main.getByRole("heading", { name: "Edit address" })).toBeInViewport();
  await expect(form.getByLabel("Division")).toHaveValue("chattogram");
  await expect(form.getByLabel("District")).toHaveValue("chattogram");
  await form.getByLabel("Full address").fill("Level 9, Agrabad");
  await settleAddress(
    page,
    () => form.getByRole("button", { name: "Save Address" }).click({ noWaitAfter: true }),
    true,
  );
  await expect(cards.first()).toContainText("Level 9, Agrabad, Sadar, Chattogram");

  // Delete asks first (issue 2113): "Keep" has the focus, and Escape or "Keep" changes nothing.
  await page.goto("/account/addresses");
  const isDefault = cards.filter({ hasText: "Level 9, Agrabad" });
  await isDefault.getByRole("button", { name: /^Delete address/ }).click();
  const ask = isDefault.getByRole("group", { name: "Delete this address?" });
  await expect(ask.getByRole("button", { name: "Keep" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(isDefault.getByRole("button", { name: /^Delete address/ })).toBeFocused();
  await expect(cards).toHaveCount(2);

  // Deleting the default: the page says so, and the address that is left becomes the default.
  await isDefault.getByRole("button", { name: /^Delete address/ }).click();
  await settleAddress(
    page,
    () => ask.getByRole("button", { name: "Delete", exact: true }).click({ noWaitAfter: true }),
    false,
  );
  await expect(
    main.getByText("Address deleted. Another address is now your default."),
  ).toBeFocused();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("House 12, Road 4");
  await expect(cards.first()).toContainText("Default");

  // The last one: just "Address deleted.", and the empty state.
  await cards
    .first()
    .getByRole("button", { name: /^Delete address/ })
    .click();
  await settleAddress(
    page,
    () =>
      main
        .getByRole("group", { name: "Delete this address?" })
        .getByRole("button", { name: "Delete", exact: true })
        .click({ noWaitAfter: true }),
    false,
  );
  // A second deletion in a row moves the focus to its line as well.
  await expect(main.getByText("Address deleted.", { exact: true })).toBeFocused();
  await expect(main.getByRole("heading", { name: "No saved addresses yet" })).toBeVisible();
});

test("checkout starts from the default saved address", async ({ page, request, isMobile }) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const save = (line: string, city: string, is_default_shipping: boolean) =>
    request.post(`${MOCK}/store/customers/me/addresses`, {
      headers: { ...PK, authorization: `Bearer ${token}` },
      data: {
        address_name: "home",
        first_name: "Karim Ahmed",
        phone,
        address_1: line,
        address_2: "Sadar",
        city,
        province: city,
        country_code: "bd",
        is_default_shipping,
      },
    });
  await save("House 12, Road 4", "Dhaka", false);
  await save("Level 9, Agrabad", "Chattogram", true);
  await signIn(page, phone, "/account");
  await page.goto("/hikvision-ipc2102-4mp");
  const add = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? add.last() : add.first()).click();
  await page.getByRole("dialog").waitFor();
  await page.goto("/checkout");
  await expect(page.getByLabel("Full name")).toHaveValue("Karim Ahmed");
  await expect(page.getByLabel("Mobile number")).toHaveValue(phone);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await expect(page.getByLabel("Division")).toHaveValue("chattogram");
  await expect(page.getByLabel("District")).toHaveValue("chattogram");
  await expect(page.getByLabel("Full address")).toHaveValue("Level 9, Agrabad");
  // Outside Dhaka: that fee is already in the total.
  await expect(page.locator("main")).toContainText("৳3,320");
});

// Issue 2503: a long address of an import or the API was cut to 200 characters without a word.
test("a saved address or a name that is too long: an error at its field, nothing cut", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const line = "বাড়ি ".repeat(30).trimEnd().padEnd(201, "১");
  await request.post(`${MOCK}/store/customers/me/addresses`, {
    headers: { ...PK, authorization: `Bearer ${token}` },
    data: {
      address_name: "home",
      first_name: "রহিমা ".repeat(11).trim(),
      phone,
      address_1: line,
      address_2: "Sadar",
      city: "Chattogram",
      province: "Chattogram",
      country_code: "bd",
      is_default_shipping: true,
    },
  });
  await signIn(page, phone, "/account");
  await addToCart(page, isMobile);

  const errorOf = async (field: Locator, text: string) => {
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(text);
  };
  await page.goto("/checkout");
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Place Order" }).click();
  const name = page.getByLabel("Full name");
  const address = page.getByLabel("Full address");
  await expect(name).toBeFocused();
  await errorOf(name, "Please use at most 60 characters.");
  await errorOf(address, "Please use at most 200 characters.");
  await expect(address).toHaveValue(line);
  expect(new URL(page.url()).pathname).toBe("/checkout");

  await page.goto("/bn/account/addresses");
  const main = page.locator("main");
  await main.getByTestId("address-card").getByRole("link").first().click();
  const book = main.locator("form").filter({ has: page.locator('[name="address.line"]') });
  await book.locator('button[type="submit"]').click();
  await errorOf(book.locator('[name="name"]'), "সর্বোচ্চ 60 অক্ষর লিখতে পারবেন।");
  await errorOf(book.locator('[name="address.line"]'), "সর্বোচ্চ 200 অক্ষর লিখতে পারবেন।");
  await expect(book.locator('[name="address.line"]')).toHaveValue(line);

  // Shortened: saved as it stands.
  await book.locator('[name="name"]').fill("রহিমা বেগম");
  await book.locator('[name="address.line"]').fill(line.slice(0, 200));
  await settleAddress(
    page,
    () => book.locator('button[type="submit"]').click({ noWaitAfter: true }),
    true,
  );
  await expect(main.getByTestId("address-card")).toContainText(line.slice(0, 200));
});

/** The product in the cart (the cart drawer has opened). */
async function addToCart(page: Page, isMobile: boolean) {
  await page.goto("/hikvision-ipc2102-4mp");
  const add = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? add.last() : add.first()).click();
  await page.getByRole("dialog").waitFor();
}

/** Place a store-pickup order through the checkout page; a guest gives a name and number. */
async function checkoutPickup(page: Page, guestPhone?: string) {
  await page.goto("/checkout");
  if (guestPhone) {
    await page.getByLabel("Full name").fill("Rahim Ahmed");
    await page.getByLabel("Mobile number").fill(guestPhone);
  }
  await page.getByRole("radio", { name: /Store Pickup/ }).check();
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Place Order" }).click();
  await page.waitForURL((u) => u.pathname === "/order-confirmed");
}

test("order confirmation: Download Invoice for the customer's own order (#916)", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  // Signing in hands the cart to the customer, so the order placed from it is theirs.
  await addToCart(page, isMobile);
  await signIn(page, phone, "/account");
  await checkoutPickup(page);
  const { orders } = (await (
    await request.get(`${MOCK}/store/orders`, {
      headers: { ...PK, authorization: `Bearer ${token}` },
    })
  ).json()) as { orders: Placed[] };
  expect(orders).toHaveLength(1);
  const own = orders[0]!;
  await expect(page.getByTestId("order-number")).toHaveText(`Order #${own.display_id}`);
  const invoice = page.getByRole("link", { name: "Download Invoice (PDF)" });
  await expect(invoice).toHaveAttribute(
    "href",
    `/api/account/orders/${own.id}/invoice?locale=en&back=confirmed`,
  );
  // Without `download`: when the PDF cannot be had, the answer is this page with a message.
  await expect(invoice).not.toHaveAttribute("download");
  // The link works: this order's PDF.
  const pdf = await page.request.get((await invoice.getAttribute("href"))!);
  expect(pdf.status()).toBe(200);
  expect(await pdf.text()).toContain(`mock invoice ${own.display_id} en`);
});

test("order confirmation: no Download Invoice for an order that is not this account's (#916)", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  const invoice = page.getByRole("link", { name: "Download Invoice (PDF)" });
  // Placed as a guest, then signed in on the same device: the invoice route would answer 404
  // for this order, so there is no link.
  await addToCart(page, isMobile);
  await checkoutPickup(page, newPhone());
  const number = await page.getByTestId("order-number").textContent();
  await expect(invoice).toHaveCount(0);
  await signIn(page, phone, "/account");
  await page.goto("/order-confirmed");
  await expect(page.getByTestId("order-number")).toHaveText(number!);
  await expect(invoice).toHaveCount(0);
});

test("/bn address book: Bangla labels and place names; another customer's list is separate", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  await signIn(page, phone, "/bn/account/addresses", true);
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("ঠিকানার তালিকা");
  await main.getByRole("link", { name: "নতুন ঠিকানা যোগ করুন" }).click();
  const form = main.locator("form").filter({ hasText: "ঠিকানা সেভ করুন" });
  await form.getByLabel("বিভাগ", { exact: true }).selectOption("chattogram");
  const district = form.getByLabel("জেলা", { exact: true });
  await expect(district).toBeEnabled();
  await district.selectOption("chattogram");
  await typeArea(form, "উপজেলা / থানা", "সদর");
  await form.getByLabel("পূর্ণ ঠিকানা").fill("বাড়ি 12");
  await settleAddress(
    page,
    () => form.getByRole("button", { name: "ঠিকানা সেভ করুন" }).click({ noWaitAfter: true }),
    true,
  );
  const card = main.getByTestId("address-card");
  await expect(card).toContainText("বাসা");
  await expect(card).toContainText("ডিফল্ট");
  await expect(card).toContainText("বাড়ি 12, সদর, চট্টগ্রাম");
  await expect(main).not.toContainText(/[০-৯]/);

  // Someone else signs in on the same browser: none of it is theirs.
  const other = newPhone();
  await customer(request, other, "Rahim");
  await page.context().clearCookies();
  await signIn(page, other, "/account/addresses");
  // Count 0 is true of a page that has not rendered yet. The empty heading is the list.
  await expect(page.getByRole("heading", { name: "No saved addresses yet" })).toBeVisible();
  await expect(page.locator("main").getByTestId("address-card")).toHaveCount(0);

  // A failed delete or "make default" comes back here with a message, said once (issue 2141).
  await page.goto("/account/addresses?failed=1");
  await expect(page.locator("main").getByRole("alert")).toHaveText(
    "That didn't work. Please try again.",
  );
  await expect(page).toHaveURL((u) => u.pathname === "/account/addresses" && !u.search);
});

test("profile: change the name; mobile and email are read-only; password by emailed link", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const email = `${phone}@example.com`;
  await customer(request, phone, "Karim", email);
  await signIn(page, phone, "/account/profile");
  await noindex(page);
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Profile & Security");
  // The mobile number is the login: shown, not editable, and not sent.
  const mobile = main.getByLabel("Mobile number");
  await expect(mobile).toHaveValue(phone);
  await expect(mobile).not.toBeEditable();
  await expect(
    main.getByText(
      "Your mobile number is your login and can't be changed. To use another number, create a new account.",
    ),
  ).toBeVisible();
  await expect(main.getByLabel("Email", { exact: true })).not.toBeEditable();
  await expect(main.getByLabel("Email", { exact: true })).toHaveValue(email);

  await main.getByLabel("First name").fill("");
  await main.getByRole("button", { name: "Save Changes" }).click();
  await expect(main.getByText("This field is required.")).toBeVisible();
  await main.getByLabel("First name").fill("Abdul Karim");
  await main.getByLabel("Last name (optional)").fill("Mia");
  await main.getByRole("button", { name: "Save Changes" }).click();
  await expect(main.getByText("Your details are saved.")).toBeVisible();
  await page.goto("/account");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(accountGreeting("Abdul Karim"));
  await expect(main).toContainText("Abdul Karim Mia");

  // Password change with current password and email change with confirmation link (issue 789).
  await page.goto("/account/profile");
  const pwForm = main.getByTestId("password-change-form");
  // Built at run time, so no literal looks like a real password to a secret scanner.
  const newPassword = ["t", "fresh", "Z9"].join("-");
  await pwForm.getByLabel("Current password").fill(["t", "wrong", "Z9"].join("-"));
  await pwForm.getByLabel("New password", { exact: true }).fill(newPassword);
  await pwForm.getByLabel("Confirm new password").fill(newPassword);
  await pwForm.getByRole("button", { name: "Change password" }).click();
  await expect(pwForm.getByText("Your current password is incorrect.")).toBeVisible();

  await pwForm.getByLabel("Current password").fill(PASSWORD);
  await pwForm.getByRole("button", { name: "Change password" }).click();
  await expect(
    pwForm.getByText("Your password has been changed and other sessions have been signed out."),
  ).toBeVisible();

  const newEmail = `new-${phone}@example.com`;
  const emailForm = main.getByTestId("email-change-form");
  await emailForm.getByLabel("New email address").fill(newEmail);
  await emailForm.getByLabel("Current password").fill(newPassword);
  await emailForm.getByRole("button", { name: "Send confirmation link" }).click();
  await expect(
    emailForm.getByText(`A confirmation link is on its way to ${newEmail}.`, { exact: false }),
  ).toBeVisible();

  const ec = (await (
    await request.get(`${MOCK}/__mock/email-change-token?email=${newEmail}&old=${email}`)
  ).json()) as { token: string | null; locale: string; notices: { stage: string }[] };
  expect(ec.token).toBeTruthy();
  expect(ec.locale).toBe("en");
  expect(ec.notices.some((n) => n.stage === "requested")).toBe(true);

  // The link carries the token in the fragment; the page takes it out of the address bar and
  // sends it only on the button's POST (issue 789).
  await page.goto(`/account/confirm-email#token=${encodeURIComponent(ec.token!)}`);
  await expect(page).toHaveURL((u) => u.pathname === "/account/confirm-email" && !u.hash);
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page.getByText("Your email address has been updated.")).toBeVisible();
  // The new session cookie refreshes the router, which must not write the token back (issue 1588).
  await expect(page).toHaveURL((u) => u.pathname === "/account/confirm-email" && !u.hash);

  await page.goto("/account/profile");
  await expect(main.getByLabel("Email", { exact: true })).toHaveValue(newEmail);
});

test("/bn profile without an email: password & email change forms in Bangla; signed out goes to login", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/bn/account/profile");
  await page.waitForURL((u) => u.pathname === "/bn/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/bn/account/profile");
  await page.getByRole("textbox", { name: "মোবাইল নম্বর" }).fill(phone);
  await page.getByLabel("পাসওয়ার্ড").fill(PASSWORD);
  await page.getByRole("button", { name: "লগইন", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/bn/account/profile");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("প্রোফাইল ও নিরাপত্তা");
  await expect(main.getByTestId("password-change-form")).toBeVisible();
  // Only an account with Google is told what a change does to it.
  await expect(main.getByTestId("password-change-form")).not.toContainText("Google");
  await expect(main.getByTestId("email-change-form")).toBeVisible();
  await expect(main.getByPlaceholder("এই অ্যাকাউন্টে কোনো ইমেইল নেই")).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/account/addresses?add=1");
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/account/addresses?add=1");
});

for (const [prefix, labels] of [
  [
    "",
    {
      current: "Current password",
      password: "New password",
      confirm: "Confirm new password",
      save: "Change password",
      help: "Google sign-in is removed if its email is not on this account.",
      text: "Google sign-in was removed because its email is not on this account. From now on, sign in with your mobile number and password.",
    },
  ],
  [
    "/bn",
    {
      current: "বর্তমান পাসওয়ার্ড",
      password: "নতুন পাসওয়ার্ড",
      confirm: "নতুন পাসওয়ার্ড আবার দিন",
      save: "পাসওয়ার্ড বদলান",
      help: "Google লগইনের ইমেইল এই অ্যাকাউন্টে না থাকলে Google লগইন সরানো হবে।",
      text: "Google লগইন সরানো হয়েছে, কারণ এর ইমেইল এই অ্যাকাউন্টে নেই। এখন থেকে মোবাইল নম্বর ও পাসওয়ার্ড দিয়ে লগইন করুন।",
    },
  ],
] as const) {
  test(`${prefix || "/"} a password change says that Google sign-in was removed`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    await customer(request, phone);
    expect((await request.get(`${MOCK}/__mock/other-google?phone=${phone}`)).status()).toBe(200);
    await signIn(page, phone, "/account/profile");
    await page.goto(`${prefix}/account/profile`);
    const pwForm = page.getByTestId("password-change-form");
    await expect(pwForm.getByText(labels.help)).toBeVisible();
    const newPassword = ["t", "fresh", "Z9"].join("-");
    await pwForm.getByLabel(labels.current).fill(PASSWORD);
    await pwForm.getByLabel(labels.password, { exact: true }).fill(newPassword);
    await pwForm.getByLabel(labels.confirm).fill(newPassword);
    await pwForm.getByRole("button", { name: labels.save }).click();
    await expect(pwForm.getByText(labels.text)).toBeVisible();
  });
}

test("Google-only account with no password sees notices instead of password/email forms (issue 789)", async ({
  page,
  request,
  baseURL,
}) => {
  const email = `google-${Date.now()}@example.com`;
  const created = (await (
    await request.post(`${MOCK}/__mock/google-customer`, {
      data: { email, phone: newPhone(), first_name: "Nadia", last_name: "Rahman" },
    })
  ).json()) as { token: string };
  await page.context().addCookies([
    { name: "tn_auth", value: created.token, url: baseURL! },
    { name: "tn_signed_in", value: "1", url: baseURL! },
  ]);
  await page.goto("/account/profile");
  const main = page.locator("main");
  await expect(
    main.getByText("You sign in with Google, so this account has no password."),
  ).toBeVisible();
  await expect(main.getByText(/Your email comes from your Google account/)).toBeVisible();
  // The number is not this account's login, so staff can still change it (#2000).
  await expect(main.getByText("Call or visit us to change this number.")).toBeVisible();
  await expect(main.getByText(/Your mobile number is your login/)).toHaveCount(0);
  await expect(main.getByTestId("password-change-form")).toHaveCount(0);
  await expect(main.getByTestId("email-change-form")).toHaveCount(0);
});

test("order detail: Download invoice streams the customer's own PDF by page locale", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const order = await placeOrder(request, token);
  const other = await customer(request, newPhone(), "Rahim");
  const othersOrder = await placeOrder(request, other);

  // Signed out: no PDF.
  expect((await page.request.get(`/api/account/orders/${order.id}/invoice`)).status()).toBe(401);

  await signIn(page, phone, `/account/orders/${order.id}`);
  const link = page.locator("main").getByRole("link", { name: "Download invoice" });
  await expect(link).toHaveAttribute(
    "href",
    `/api/account/orders/${order.id}/invoice?locale=en&back=order`,
  );
  // Back from a download that failed: the page says so once, and the address is clean again.
  await page.goto(`/account/orders/${order.id}?invoice=failed`);
  await expect(page.locator("main").getByRole("alert")).toContainText("invoice");
  await expect(page).toHaveURL((u) => !u.searchParams.has("invoice"));
  // Another customer's order has no PDF and no way back to a page of it.
  expect(
    (await page.request.get(`/api/account/orders/${othersOrder.id}/invoice?back=order`)).status(),
  ).toBe(404);
  const en = await page.request.get((await link.getAttribute("href"))!);
  expect(en.status()).toBe(200);
  expect(en.headers()["content-type"]).toBe("application/pdf");
  expect(en.headers()["content-disposition"]).toMatch(/^attachment; filename="invoice-/);
  expect(en.headers()["cache-control"]).toContain("no-store");
  expect(await en.text()).toContain(`mock invoice ${order.display_id} en`);

  // Bangla page, Bangla invoice.
  await page.goto(`/bn/account/orders/${order.id}`);
  const bnLink = page.locator("main").getByRole("link", { name: "ইনভয়েস ডাউনলোড" });
  const bn = await page.request.get((await bnLink.getAttribute("href"))!);
  expect(await bn.text()).toContain(`mock invoice ${order.display_id} bn`);

  // Someone else's order, and a malformed id, are 404.
  expect((await page.request.get(`/api/account/orders/${othersOrder.id}/invoice`)).status()).toBe(
    404,
  );
  expect((await page.request.get("/api/account/orders/a%20b/invoice")).status()).toBe(404);
});

// A division picked while the page's scripts are held never reaches React state, so District
// stays disabled (issue 1044). Desktop and mobile are the two Playwright projects.
for (const locale of [
  {
    name: "EN",
    prefix: "",
    bn: false,
    area: "Upazila / Thana",
    line: "Full address",
    save: "Save Address",
    areaValue: "Sadar",
    lineValue: "House 4, Road 8",
    card: "House 4, Road 8, Sadar, Cox's Bazar, Chattogram",
  },
  {
    name: "বাংলা",
    prefix: "/bn",
    bn: true,
    area: "উপজেলা / থানা",
    line: "পূর্ণ ঠিকানা",
    save: "ঠিকানা সেভ করুন",
    areaValue: "সদর",
    lineValue: "বাড়ি 4",
    card: "বাড়ি 4, সদর, কক্সবাজার, চট্টগ্রাম",
  },
] as const) {
  test(`address book keeps a division picked before hydration (${locale.name})`, async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    const phone = newPhone();
    await customer(request, phone);
    await signIn(page, phone, `${locale.prefix}/account/addresses`, locale.bn);
    const release = await holdScripts(page);
    try {
      await page.goto(`${locale.prefix}/account/addresses?add=1`, { waitUntil: "commit" });
      const form = page.locator("main form").filter({ hasText: locale.save });
      const division = form.locator("select[name='address.division']");
      await division.waitFor({ state: "attached" });
      await expect(division).toBeVisible();
      await division.selectOption("chattogram");
      const district = form.locator("select[name='address.district']");
      await expect(district).toBeDisabled();
      expect(
        await division.evaluate((el) =>
          Object.keys(el).some((key) => key.startsWith("__reactFiber")),
        ),
      ).toBe(false);
      release();
      await expect(division).toHaveValue("chattogram");
      await expect(district).toBeEnabled({ timeout: 15_000 });
      await expect(district.locator("option[value='coxs-bazar']")).toHaveCount(1);
      await expect(district.locator("option[value='gazipur']")).toHaveCount(0);
      await district.selectOption("coxs-bazar");
      await typeArea(form, locale.area, locale.areaValue);
      await form.getByLabel(locale.line).fill(locale.lineValue);
      await settleAddress(
        page,
        () => form.getByRole("button", { name: locale.save }).click({ noWaitAfter: true }),
        true,
      );
      await expect(page.locator("main").getByTestId("address-card")).toContainText(locale.card);
    } finally {
      release();
    }
  });
}

// Customer self-cancel (issue 1554): a "Cancel order" button until staff pack the order, a
// confirmation with an optional reason, then Cancelled. EN and /bn.
for (const bn of [false, true]) {
  test(`${bn ? "/bn " : ""}order detail: the customer cancels before packing; packed orders cannot`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await customer(request, phone);
    const order = await placeOrder(request, token);
    const packed = await placeOrder(request, token);
    const raced = await placeOrder(request, token);
    const changed = await placeOrder(request, token);
    await staff(request, packed.id, { tracking: { packed_at: "2026-12-02T04:00:00.000Z" } });
    const prefix = bn ? "/bn" : "";
    const words = bn
      ? {
          button: "অর্ডার বাতিল করুন",
          title: `অর্ডার #${order.display_id} বাতিল করবেন?`,
          reason: "কারণ (ঐচ্ছিক)",
          confirm: "হ্যাঁ, অর্ডার বাতিল করুন",
          keep: "অর্ডার রাখুন",
          done: "আপনার অর্ডার বাতিল হয়েছে।",
          cancelled: "বাতিল",
          packed: /অর্ডারটি প্যাক হয়ে গেছে/,
          changeOpen: /একটি পরিবর্তনের কাজ আগে থেকেই চলছে.*আমাদের কল করুন/,
        }
      : {
          button: "Cancel order",
          title: `Cancel order #${order.display_id}?`,
          reason: "Reason (optional)",
          confirm: "Yes, cancel order",
          keep: "Keep order",
          done: "Your order is cancelled.",
          cancelled: "Cancelled",
          packed: /This order is already packed/,
          changeOpen: /already processing a change on this order.*Please call us/,
        };
    await signIn(page, phone, `${prefix}/account/orders/${order.id}`, bn);
    const main = page.locator("main");
    const button = main.getByRole("button", { name: words.button, exact: true });

    // Keep order closes the dialog and changes nothing.
    await button.click();
    const dialog = page.getByRole("dialog", { name: words.title });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel(words.reason)).toBeFocused();
    expect(await axeViolations(page)).toEqual([]);
    await dialog.getByRole("button", { name: words.keep }).click();
    await expect(dialog).toHaveCount(0);

    await button.click();
    await dialog.getByLabel(words.reason).fill("Ordered twice");
    await dialog.getByRole("button", { name: words.confirm }).click();
    await page.waitForURL((u) => u.searchParams.get("cancelled") === "1");
    await expect(main.getByTestId("order-status")).toHaveText(words.cancelled);
    await expect(main.getByText(words.done)).toBeVisible();
    await expect(button).toHaveCount(0);
    await expect(main).not.toContainText(/[০-৯]/);

    // Packed: no button.
    await page.goto(`${prefix}/account/orders/${packed.id}`);
    await expect(main.getByRole("heading", { level: 1 })).toContainText(`#${packed.display_id}`);
    await expect(button).toHaveCount(0);

    // Packed while the dialog was open: the backend refuses and the page says why.
    await page.goto(`${prefix}/account/orders/${raced.id}`);
    await button.click();
    await staff(request, raced.id, { tracking: { packed_at: "2026-12-02T05:00:00.000Z" } });
    await page.getByRole("dialog").getByRole("button", { name: words.confirm }).click();
    await expect(main.getByText(words.packed)).toBeVisible();
    await expect(button).toHaveCount(0);

    // Staff have a change open on the order: refused, and the page asks to call.
    await staff(request, changed.id, { change_open: true });
    await page.goto(`${prefix}/account/orders/${changed.id}`);
    await button.click();
    await page.getByRole("dialog").getByRole("button", { name: words.confirm }).click();
    await expect(main.getByText(words.changeOpen)).toBeVisible();
    await expect(main.getByTestId("order-status")).not.toHaveText(words.cancelled);
  });
}

// Customer return request (issue 230): "Request return" on a delivered order while the shop's
// return window is open (7 days in the mock's business settings), the form, and what the order
// page says afterwards. Not before delivery, not after the window. EN and /bn.
for (const bn of [false, true]) {
  test(`${bn ? "/bn " : ""}order detail: request a return inside the window; not before delivery or after it`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await customer(request, phone);
    const delivered = await placeOrder(request, token, { variants: ["variant_2", "variant_6"] });
    const placed = await placeOrder(request, token);
    const old = await placeOrder(request, token);
    const theirs = await placeOrder(request, await customer(request, newPhone()));
    const DAY = 86_400_000;
    const deliver = (id: string, daysAgo: number) =>
      staff(request, id, {
        shipments: [
          {
            courier: "pathao",
            tracking_number: "PA-RETURN",
            tracking_url: "",
            shipped_at: new Date(Date.now() - (daysAgo + 1) * DAY).toISOString(),
            delivered_at: new Date(Date.now() - daysAgo * DAY).toISOString(),
          },
        ],
      });
    await deliver(delivered.id, 1);
    await deliver(old.id, 8);
    await deliver(theirs.id, 1);
    const prefix = bn ? "/bn" : "";
    const words = bn
      ? {
          button: "রিটার্নের অনুরোধ করুন",
          until: /পর্যন্ত রিটার্নের অনুরোধ করতে পারবেন/,
          policy: "রিটার্ন নীতি",
          title: "রিটার্নের অনুরোধ",
          reason: "কারণ",
          wrong: "ভুল পণ্য এসেছে",
          note: "নোট (ঐচ্ছিক)",
          submit: "রিটার্নের অনুরোধ পাঠান",
          itemRequired: "রিটার্নের জন্য অন্তত একটি পণ্য বেছে নিন।",
          reasonRequired: "একটি কারণ বেছে নিন।",
          sent: "আপনার রিটার্নের অনুরোধ পাঠানো হয়েছে।",
          policyNote: "পাঠানোর আগে আমাদের রিটার্ন ও ওয়ারেন্টি নীতি পড়ে নিন।",
          policyLink: "রিটার্ন ও ওয়ারেন্টি নীতি",
          changeOpen: /এই অর্ডারে একটি পরিবর্তনের কাজ আগে থেকেই চলছে/,
          asked: /রিটার্নের অনুরোধ আমরা পেয়েছি.*রিফান্ড নিশ্চিত হয় না/,
          accepted: /এই রিটার্নের পণ্য ফেরত দিতে পারবেন.*রিফান্ড নিশ্চিত হয় না/,
          received: /এই রিটার্নের পণ্য আমরা পেয়েছি/,
          declined: /এই রিটার্নের অনুরোধটি আমরা গ্রহণ করতে পারিনি/,
          stateClosed: /এই রিটার্নটি বন্ধ করা হয়েছে/,
          closed: /রিটার্নের সময় শেষ হয়ে গেছে/,
          limit: /আপনার আগের রিটার্নের অনুরোধগুলো আমরা গ্রহণ করতে পারিনি/,
        }
      : {
          button: "Request return",
          until: /You can request a return for this order until \w+ \d{1,2}, \d{4}/,
          policy: "Returns policy",
          title: "Request a return",
          reason: "Reason",
          wrong: "Wrong item received",
          note: "Note (optional)",
          submit: "Send return request",
          itemRequired: "Choose at least one item to return.",
          reasonRequired: "Choose a reason.",
          sent: "Your return request has been sent.",
          policyNote: "Please read our return and warranty policy before you send this.",
          policyLink: "return and warranty policy",
          changeOpen: /We are already processing a change on this order\. Please call us\./,
          asked: /We have your return request.*does not confirm a return or a refund/,
          accepted: /This return has been accepted.*does not confirm a refund/,
          received: /We have received products from this return/,
          declined: /We could not accept this return request/,
          stateClosed: /This return was closed/,
          closed: /The return period for this order has ended/,
          limit: /We could not accept your earlier return requests for this order/,
        };
    const orderPath = (id: string) => `${prefix}/account/orders/${id}`;
    await signIn(page, phone, orderPath(delivered.id), bn);
    const main = page.locator("main");
    const block = main.getByTestId("return-request");
    const button = block.getByRole("link", { name: words.button, exact: true });

    // Delivered yesterday: the button, the last day and the policy link.
    await expect(block).toContainText(words.until);
    const policy = block.getByRole("link", { name: words.policy, exact: true });
    await expect(policy).toHaveAttribute("href", `${prefix}/warranty`);
    expect(await axeViolations(page)).toEqual([]);

    // The form: both lines, nothing ticked.
    await button.click();
    await page.waitForURL((u) => u.pathname === `${orderPath(delivered.id)}/return`);
    await noindex(page);
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(words.title);
    const rows = main.getByTestId("return-item");
    await expect(rows).toHaveCount(2);
    // The shop's own conditions are on its policy page: linked above the button, on both clients.
    await expect(main.getByText(words.policyNote)).toBeVisible();
    await expect(main.getByText(bn ? /আনবক্সিং ভিডিও/ : /unboxing video/i)).toBeVisible();
    await expect(main.getByRole("link", { name: words.policyLink, exact: true })).toHaveAttribute(
      "href",
      `${prefix}/warranty`,
    );
    const reason = main.getByLabel(words.reason, { exact: true });
    const note = main.getByLabel(words.note);
    const submit = main.getByRole("button", { name: words.submit });
    const box = rows.first().getByRole("checkbox");
    expect(await axeViolations(page)).toEqual([]);
    expect(await lowContrast(page, "form:has([name=reason_id])")).toEqual([]);

    // Keyboard only. Nothing chosen: each field has its own error, and focus is on the first one.
    await note.fill("The box held another model");
    await submit.focus();
    await page.keyboard.press("Enter");
    await expect(box).toBeFocused();
    await expect(box).toHaveAccessibleDescription(words.itemRequired);
    await expect(reason).toHaveAccessibleDescription(words.reasonRequired);
    expect(await axeViolations(page)).toEqual([]);
    // Ticked: its error goes. The reason is still missing, so focus goes there; the note is kept.
    await page.keyboard.press("Space");
    await expect(main.getByText(words.itemRequired)).toHaveCount(0);
    await submit.focus();
    await page.keyboard.press("Enter");
    await expect(reason).toBeFocused();
    await expect(reason).toHaveAccessibleDescription(words.reasonRequired);
    await expect(box).toBeChecked();
    await expect(note).toHaveValue("The box held another model");

    // Staff opened a change on the order meanwhile: a clear message, here and on the order page.
    await staff(request, delivered.id, { change_open: true });
    await reason.selectOption({ label: words.wrong });
    await submit.focus();
    await page.keyboard.press("Enter");
    const refusal = main.getByRole("alert").filter({ hasText: words.changeOpen });
    await expect(refusal).toBeFocused();
    await expect(box).toBeChecked();
    expect(await lowContrast(page, "form:has([name=reason_id])")).toEqual([]);
    await page.goto(orderPath(delivered.id));
    await expect(block).toContainText(words.changeOpen);
    await expect(button).toHaveCount(0);
    await staff(request, delivered.id, { change_open: false });
    await page.goto(`${orderPath(delivered.id)}/return`);

    // One of the two lines, with a reason and a note.
    await box.check();
    await reason.selectOption({ label: words.wrong });
    await note.fill("The box held another model");
    await submit.click();
    await page.waitForURL(
      (u) => u.pathname === orderPath(delivered.id) && u.searchParams.get("return") === "requested",
    );
    await expect(main.getByRole("status").filter({ hasText: words.sent })).toBeFocused();
    // One request at a time: it waits for staff, so nothing more can be asked for.
    await expect(block).toContainText(words.asked);
    expect(await axeViolations(page)).toEqual([]);
    expect(await lowContrast(page, "[data-testid=return-request]")).toEqual([]);
    await expect(button).toHaveCount(0);
    await expect(main).not.toContainText(/[০-৯]/);
    // The form is gone too: its address goes back to the order.
    await page.goto(`${orderPath(delivered.id)}/return`);
    await page.waitForURL((u) => u.pathname === orderPath(delivered.id));

    // Staff decide: every state has its own text, and only one at a time. After a refusal the
    // customer may ask again.
    for (const state of ["accepted", "received", "declined", "closed"] as const) {
      await staff(request, delivered.id, { return_state: state });
      await page.goto(orderPath(delivered.id));
      const texts = {
        asked: words.asked,
        accepted: words.accepted,
        received: words.received,
        declined: words.declined,
        closed: words.stateClosed,
      };
      for (const [name, text] of Object.entries(texts)) {
        if (name === state) await expect(block).toContainText(text);
        else await expect(block).not.toContainText(text);
      }
      await expect(main.getByText(words.sent)).toHaveCount(0);
      await expect(button).toBeVisible();
    }

    // Staff declined two requests: the last refusal shows only when it has the shop's message.
    const why = "The lens is scratched";
    for (const message of [why, undefined]) {
      await staff(request, delivered.id, {
        return_state: "declined",
        return_limit: true,
        return_message: message,
      });
      await page.goto(orderPath(delivered.id));
      await expect(block).toContainText(words.limit);
      await expect(button).toHaveCount(0);
      if (message) {
        await expect(block).toContainText(words.declined);
        await expect(block).toContainText(why);
      } else {
        await expect(block).not.toContainText(words.declined);
        await expect(block).not.toContainText(why);
      }
    }

    // Not delivered yet: nothing about returns.
    await page.goto(orderPath(placed.id));
    await expect(main.getByRole("heading", { level: 1 })).toContainText(`#${placed.display_id}`);
    await expect(block).toHaveCount(0);

    // One parcel of two delivered: nothing about returns either.
    await staff(request, placed.id, {
      shipments: [1, 0].map((delivered) => ({
        courier: "pathao",
        tracking_number: `PA-PART-${delivered}`,
        tracking_url: "",
        shipped_at: new Date(Date.now() - 2 * DAY).toISOString(),
        delivered_at: delivered ? new Date(Date.now() - DAY).toISOString() : null,
      })),
    });
    await page.goto(orderPath(placed.id));
    await expect(main.getByRole("heading", { level: 1 })).toContainText(`#${placed.display_id}`);
    await expect(block).toHaveCount(0);
    await page.goto(`${orderPath(placed.id)}/return`);
    await page.waitForURL((u) => u.pathname === orderPath(placed.id));

    // Delivered eight days ago: the window is over; no button, and no form.
    await page.goto(orderPath(old.id));
    await expect(block).toContainText(words.closed);
    await expect(button).toHaveCount(0);
    await page.goto(`${orderPath(old.id)}/return`);
    await page.waitForURL((u) => u.pathname === orderPath(old.id));

    // Someone else's delivered order: not found.
    expect((await page.goto(`${orderPath(theirs.id)}/return`))?.status()).toBe(404);
  });
}

// An exchange (issue 2098): signed in, the replacement and the product to return are named, and
// marked on the order's own lines.
for (const bn of [false, true]) {
  test(`${bn ? "/bn " : ""}order detail: the replacement and the product to return`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await customer(request, phone);
    const order = await placeOrder(request, token, { variants: ["variant_2", "variant_6"] });
    const { order: read } = (await (
      await request.get(`${MOCK}/store/orders/${order.id}`, {
        headers: { authorization: `Bearer ${token}` },
      })
    ).json()) as { order: { items: { id: string; title: string }[] } };
    const [old, fresh] = read.items;
    const at = "2026-12-20T06:00:00.000Z";
    const parcel = { courier: "Pathao", tracking_url: null, shipped_at: at, delivered_at: null };
    await staff(request, order.id, {
      shipments: [{ ...parcel, tracking_number: "PA-FIRST", delivered_at: at }],
      exchanges: [
        {
          type: "exchange",
          begun_at: at,
          replacement: [{ item_id: fresh!.id, title: "New camera", quantity: 1 }],
          to_return: [{ item_id: old!.id, title: "Old camera", quantity: 1, received: 0 }],
          parcels: [{ ...parcel, tracking_number: "PA-NEW" }],
          waiting: 0,
          pickup: false,
          pickup_ready: false,
        },
      ],
      money: { to_return: 5000, paid: 5080, due: 2000 },
    });
    await signIn(page, phone, `${bn ? "/bn" : ""}/account/orders/${order.id}`, bn);
    const main = page.locator("main");
    const block = main.getByTestId("exchange-states");
    await expect(block).toContainText(
      bn ? "ফেরত দিন: Old camera (1টি)" : "Please return: Old camera (1)",
    );
    await expect(block).toContainText(
      bn ? "রিপ্লেসমেন্ট: New camera (1টি)" : "Replacement: New camera (1)",
    );
    await expect(block.getByTestId("replacement-parcel")).toContainText("PA-NEW");
    // The first delivery keeps its own parcel only.
    await expect(main.getByTestId("shipment")).toHaveCount(1);
    const lines = main.getByTestId("order-item");
    await expect(lines.nth(0)).toContainText(bn ? "ফেরত দিতে হবে: 1" : "To return: 1");
    await expect(lines.nth(1)).toContainText(bn ? "রিপ্লেসমেন্ট পণ্য" : "Replacement");
    await expect(lines.nth(0)).not.toContainText(bn ? "রিপ্লেসমেন্ট" : "Replacement");
    // What is paid and still to pay, under the total.
    const totals = main.locator("section[aria-labelledby=payment]");
    await expect(totals).toContainText(
      bn ? "যে পণ্য ফেরত দেবেন− ৳5,000" : "Items to return− ৳5,000",
    );
    await expect(totals).toContainText(bn ? "পেমেন্ট হয়েছে৳5,080" : "Paid৳5,080");
    await expect(totals).toContainText(bn ? "দেওয়া বাকি৳2,000" : "Still to pay৳2,000");
    expect(await axeViolations(page)).toEqual([]);
    expect(await lowContrast(page, "[data-testid=exchange-states]")).toEqual([]);
    expect(await lowContrast(page, "section[aria-labelledby=payment]")).toEqual([]);
  });
}
