import { expect, test, type APIRequestContext } from "@playwright/test";
import { axeViolations, lowContrast, newCustomer, signIn } from "./helpers.ts";

// Guest order lookup on /track-order (#710) on the mock Store API (E2E_MOCK=1): order number +
// the mobile number given when ordering, no account. The mock follows the backend's
// POST /store/orders/lookup: one 404 for every miss, 429 + Retry-After after 5 misses for one
// order number, and an answer without the order id. EN and /bn; desktop and mobile.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

type Json = Record<string, unknown>;

/** A guest order placed on the mock API (the checkout page has its own spec). */
async function guestOrder(request: APIRequestContext, phone: string, pickup = false) {
  const post = async (path: string, data: Json = {}) =>
    (await (await request.post(`${MOCK}${path}`, { data })).json()) as Json;
  const { cart } = (await post("/store/carts")) as { cart: { id: string } };
  await post(`/store/carts/${cart.id}/line-items`, { variant_id: "variant_2", quantity: 1 });
  await post(`/store/carts/${cart.id}`, {
    shipping_address: {
      first_name: "Rahima Khatun",
      phone,
      address_1: "House 7, Road 2",
      city: "Dhaka",
      country_code: "bd",
    },
    metadata: { locale: "en" },
  });
  await post(`/store/carts/${cart.id}/shipping-methods`, {
    option_id: pickup ? "so_pickup" : "so_dhaka",
  });
  const { payment_collection } = (await post("/store/payment-collections", {
    cart_id: cart.id,
  })) as { payment_collection: { id: string } };
  await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
    provider_id: pickup ? "pp_showroom_default" : "pp_system_default",
  });
  const done = (await post(`/store/carts/${cart.id}/complete`)) as {
    order: { id: string; display_id: number };
  };
  return done.order;
}

test("a guest finds an order by number + phone: status, timeline, courier tracking", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const order = await guestOrder(request, phone);
  await page.goto("/track-order");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Track your order");
  await expect(main.getByRole("heading", { level: 1 })).toHaveCount(1);
  // The examples are ones the fields accept: digits only, and no real-looking phone number.
  await expect(main.getByRole("textbox", { name: "Order ID" })).toHaveAttribute(
    "placeholder",
    "1024",
  );
  await expect(main.getByText("It is in your order confirmation, for example 1024.")).toBeVisible();
  await expect(main.getByRole("textbox", { name: "Phone number" })).toHaveAttribute(
    "placeholder",
    "01XXXXXXXXX",
  );

  // Empty and malformed input: errors in the browser, nothing sent.
  const submit = main.getByRole("button", { name: "Track Order" });
  await submit.click();
  await expect(main.getByText("This field is required.")).toHaveCount(2);
  const number = main.getByRole("textbox", { name: "Order ID" });
  await expect(number).toBeFocused();
  await number.fill("abc");
  await main.getByRole("textbox", { name: "Phone number" }).fill("12345");
  await submit.click();
  await expect(main.getByText("Please enter the order number in digits only.")).toBeVisible();
  await expect(main.getByText("Please enter a valid 11-digit mobile number")).toBeVisible();

  // Placed, not shipped yet. "#1001" and "+880…" are accepted.
  await number.fill(`#${order.display_id}`);
  await main.getByRole("textbox", { name: "Phone number" }).fill(`+88${phone}`);
  await submit.click();
  const result = main.getByTestId("track-result");
  await expect(result.getByRole("heading", { level: 2 })).toContainText(
    `Order #${order.display_id}`,
  );
  await expect(result.getByTestId("order-status")).toHaveText("Processing");
  await expect(result.getByTestId("timeline-step")).toHaveCount(3);
  await expect(result.getByTestId("eta")).toHaveCount(0); // no milestones (issue 789)
  await expect(
    result.getByText(/Delivery details appear here when your order is sent/),
  ).toBeVisible();
  // What the shopper typed is still there, and nothing personal is shown.
  await expect(number).toHaveValue(`#${order.display_id}`);
  await expect(result).not.toContainText("Rahima");
  await expect(result).not.toContainText("House 7");
  expect(await axeViolations(page)).toEqual([]);

  // Staff book a courier: the same lookup now shows it.
  await request.post(`${MOCK}/__mock/orders/${order.id}`, {
    data: {
      shipments: [
        {
          courier: "Pathao",
          tracking_number: "PX-710",
          tracking_url: "https://courier.example.com/track/PX-710",
          shipped_at: "2026-12-04T06:00:00.000Z",
          delivered_at: null,
        },
      ],
    },
  });
  await submit.click();
  await expect(result.getByTestId("order-status")).toHaveText("Shipped");
  const shipment = result.getByTestId("shipment");
  await expect(shipment).toContainText("Courier: Pathao");
  await expect(shipment).toContainText("Tracking number: PX-710");
  await expect(
    shipment.getByRole("link", { name: /Track on the courier's website/ }),
  ).toHaveAttribute("href", "https://courier.example.com/track/PX-710");
});

test("a wrong phone and a wrong number get the same message; then a rate-limit message", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const order = await guestOrder(request, phone);
  await page.goto("/track-order");
  const main = page.locator("main");
  const number = main.getByRole("textbox", { name: "Order ID" });
  const mobile = main.getByRole("textbox", { name: "Phone number" });
  const submit = main.getByRole("button", { name: "Track Order" });
  const notFound = main.getByText(
    "We could not find an order with this order number and mobile number.",
    { exact: false },
  );

  await number.fill(String(order.display_id));
  await mobile.fill("01811111111");
  await submit.click();
  await expect(notFound).toBeVisible();
  await expect(main.getByTestId("track-result")).toHaveCount(0);

  await number.fill("999999");
  await mobile.fill(phone);
  await submit.click();
  await expect(notFound).toBeVisible();

  // Five misses for one order number (the mock's limit, like the backend's), then "wait".
  await number.fill(String(order.display_id));
  await mobile.fill("01811111111");
  for (let i = 0; i < 4; i++) {
    await submit.click();
    await expect(submit).not.toHaveAttribute("aria-busy", "true");
  }
  await submit.click();
  await expect(
    main.getByText(
      "Too many attempts. Please wait 15 minutes and try again, sign in to see your orders, or call us.",
    ),
  ).toBeVisible();
});

test("/bn: the form and a store-pickup order in Bangla, Latin digits", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const order = await guestOrder(request, phone, true);
  await request.post(`${MOCK}/__mock/orders/${order.id}`, {
    data: { pickup_ready: "2026-12-04T05:00:00.000Z" },
  });
  await page.goto("/bn/track-order");
  // Translated page: no redirect to English.
  expect(new URL(page.url()).pathname).toBe("/bn/track-order");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("আপনার অর্ডার ট্র্যাক করুন");
  await main.getByRole("textbox", { name: "অর্ডার নম্বর" }).fill(String(order.display_id));
  await main.getByRole("textbox", { name: "মোবাইল নম্বর" }).fill(phone);
  await main.getByRole("button", { name: "অর্ডার ট্র্যাক করুন" }).click();
  const result = main.getByTestId("track-result");
  await expect(result.getByTestId("order-status")).toHaveText("শোরুম থেকে নেওয়ার জন্য প্রস্তুত");
  await expect(result.getByTestId("timeline-step")).toHaveCount(3);
  await expect(result.locator('[data-testid="timeline-step"][data-done="true"]')).toHaveCount(2);
  await expect(main).not.toContainText(/[০-৯]/);
  expect(await axeViolations(page)).toEqual([]);
});

// Delivery milestones (issue 789): the guest lookup shows packed and the ETA, in EN and বাংলা.
for (const prefix of ["", "/bn"] as const) {
  test(`${prefix || "/en"}: the lookup shows the packed step and the estimated delivery date`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const order = await guestOrder(request, phone);
    await request.post(`${MOCK}/__mock/orders/${order.id}`, {
      data: { tracking: { packed_at: "2026-12-02T04:00:00.000Z", eta: "2030-01-15" } },
    });
    await page.goto(`${prefix}/track-order`);
    const main = page.locator("main");
    const bn = prefix === "/bn";
    await main
      .getByRole("textbox", { name: bn ? "অর্ডার নম্বর" : "Order ID" })
      .fill(String(order.display_id));
    await main.getByRole("textbox", { name: bn ? "মোবাইল নম্বর" : "Phone number" }).fill(phone);
    await main.locator('form button[type="submit"]').click();
    const result = main.getByTestId("track-result");
    const steps = result.getByTestId("timeline-step");
    await expect(steps).toHaveCount(4);
    await expect(steps.nth(1)).toContainText(bn ? "প্যাক করা হয়েছে" : "Packed");
    await expect(steps.nth(1)).toHaveAttribute("data-done", "true");
    await expect(result.getByTestId("eta")).toHaveText(
      bn ? "আনুমানিক ডেলিভারি: 15 জানুয়ারি, 2030" : "Estimated delivery: January 15, 2030",
    );
    expect(await result.innerText()).not.toMatch(/[০-৯]/);
    expect(await axeViolations(page)).toEqual([]);
  });
}

// Guest self-cancel (issue 1554): the lookup result offers "Cancel order" until staff pack it.
for (const prefix of ["", "/bn"] as const) {
  test(`${prefix || "/en"}: a guest cancels a looked-up order; a packed one has no button`, async ({
    page,
    request,
  }) => {
    const bn = prefix === "/bn";
    const phone = newPhone();
    const order = await guestOrder(request, phone);
    const packed = await guestOrder(request, phone);
    await request.post(`${MOCK}/__mock/orders/${packed.id}`, {
      data: { tracking: { packed_at: "2026-12-02T04:00:00.000Z" } },
    });
    await page.goto(`${prefix}/track-order`);
    const main = page.locator("main");
    const number = main.getByRole("textbox", { name: bn ? "অর্ডার নম্বর" : "Order ID" });
    await number.fill(String(order.display_id));
    await main.getByRole("textbox", { name: bn ? "মোবাইল নম্বর" : "Phone number" }).fill(phone);
    const submit = main.locator('form button[type="submit"]');
    await submit.click();
    const result = main.getByTestId("track-result");
    const button = result.getByRole("button", {
      name: bn ? "অর্ডার বাতিল করুন" : "Cancel order",
      exact: true,
    });
    await button.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading")).toHaveText(
      bn ? `অর্ডার #${order.display_id} বাতিল করবেন?` : `Cancel order #${order.display_id}?`,
    );
    await dialog
      .getByRole("button", { name: bn ? "হ্যাঁ, অর্ডার বাতিল করুন" : "Yes, cancel order" })
      .click();
    await expect(result.getByTestId("order-status")).toHaveText(bn ? "বাতিল" : "Cancelled");
    await expect(
      result.getByText(bn ? "আপনার অর্ডার বাতিল হয়েছে।" : "Your order is cancelled."),
    ).toBeVisible();
    await expect(button).toHaveCount(0);
    expect(await result.innerText()).not.toMatch(/[০-৯]/);
    expect(await axeViolations(page)).toEqual([]);

    // Looked up again it stays cancelled, with no button; a packed order never has one.
    await submit.click();
    await expect(result.getByTestId("order-status")).toHaveText(bn ? "বাতিল" : "Cancelled");
    await expect(button).toHaveCount(0);
    await number.fill(String(packed.display_id));
    await submit.click();
    await expect(result.getByRole("heading", { level: 2 })).toContainText(`#${packed.display_id}`);
    await expect(button).toHaveCount(0);
  });
}

// Lookup by the courier's tracking number, and what the courier last reported (issue 1619).
for (const prefix of ["", "/bn"] as const) {
  test(`${prefix || "/en"}: a guest finds an order by tracking number + phone; the courier's status shows`, async ({
    page,
    request,
  }) => {
    const bn = prefix === "/bn";
    const phone = newPhone();
    const order = await guestOrder(request, phone);
    const tracking = `DT${phone.slice(3)}AB`;
    const shipment = {
      courier: "Pathao",
      tracking_number: tracking,
      tracking_url: null,
      shipped_at: "2026-12-04T06:00:00.000Z",
      delivered_at: null,
    };
    await request.post(`${MOCK}/__mock/orders/${order.id}`, {
      data: {
        shipments: [
          {
            ...shipment,
            courier_status: "in_transit",
            courier_status_at: "2026-12-05T03:05:00.000Z",
          },
        ],
      },
    });
    await page.goto(`${prefix}/track-order`);
    const main = page.locator("main");
    const choice = main.getByRole("group", {
      name: bn ? "যা দিয়ে অর্ডার খুঁজবেন" : "Find your order by",
    });
    const byOrder = choice.getByRole("radio", { name: bn ? "অর্ডার নম্বর" : "Order ID" });
    const byTracking = choice.getByRole("radio", { name: bn ? "ট্র্যাকিং নম্বর" : "Tracking number" });
    await expect(byOrder).toBeChecked();
    // One intro for both choices (issue 1717).
    await expect(
      main.getByText(
        bn ? /অর্ডার নম্বর অথবা ট্র্যাকিং নম্বর, আর/ : /enter your order ID or tracking number, and/,
      ),
    ).toBeVisible();
    // Keyboard: the arrow key moves the choice, and the field follows it.
    await byOrder.focus();
    await page.keyboard.press("ArrowRight");
    await expect(byTracking).toBeChecked();
    await expect(byTracking).toBeFocused();
    await expect(main.getByRole("textbox", { name: bn ? "অর্ডার নম্বর" : "Order ID" })).toHaveCount(
      0,
    );
    const number = main.getByRole("textbox", { name: bn ? "ট্র্যাকিং নম্বর" : "Tracking number" });
    const mobile = main.getByRole("textbox", { name: bn ? "মোবাইল নম্বর" : "Phone number" });
    const submit = main.locator('form button[type="submit"]');
    expect(await axeViolations(page)).toEqual([]);

    // Empty, then too short: errors in the browser, nothing sent.
    await submit.click();
    await expect(main.getByText(bn ? "এই ঘরটি পূরণ করুন।" : "This field is required.")).toHaveCount(
      2,
    );
    await expect(number).toBeFocused();
    await number.fill("NA");
    await mobile.fill(phone);
    await submit.click();
    await expect(
      main.getByText(
        bn
          ? "পুরো ট্র্যাকিং নম্বর লিখুন (কমপক্ষে 6 অক্ষর)।"
          : "Please enter the full tracking number (at least 6 characters).",
      ),
    ).toBeVisible();

    // A wrong phone and an unknown number: one message.
    const notFound = main.getByText(
      bn
        ? "এই ট্র্যাকিং নম্বর ও মোবাইল নম্বর দিয়ে কোনো অর্ডার পাওয়া যায়নি।"
        : "We could not find an order with this tracking number and mobile number.",
      { exact: false },
    );
    await number.fill(tracking);
    await mobile.fill("01811111111");
    await submit.click();
    await expect(notFound).toBeVisible();
    await expect(main.getByTestId("track-result")).toHaveCount(0);
    await number.fill(`${tracking}X`);
    await mobile.fill(phone);
    await submit.click();
    await expect(notFound).toBeVisible();

    // The right pair: the order, its parcel and the courier's last status with its time.
    await number.fill(` ${tracking} `);
    await submit.click();
    const result = main.getByTestId("track-result");
    await expect(result.getByRole("heading", { level: 2 })).toContainText(`#${order.display_id}`);
    await expect(notFound).toHaveCount(0);
    const parcel = result.getByTestId("shipment");
    await expect(parcel).toContainText(tracking);
    await expect(parcel.getByTestId("courier-status")).toHaveText(
      bn
        ? /^কুরিয়ারের স্ট্যাটাস: পথে আছে · আপডেট .*9:05/
        : /^Courier status: In transit · updated .*9:05/,
    );
    expect(await result.innerText()).not.toMatch(/[০-৯]/);
    await expect(result).not.toContainText("Rahima");
    expect(await axeViolations(page)).toEqual([]);

    // A parcel booked by hand has no courier status: nothing extra is shown.
    await request.post(`${MOCK}/__mock/orders/${order.id}`, { data: { shipments: [shipment] } });
    await submit.click();
    await expect(parcel).toContainText(tracking);
    await expect(result.getByTestId("courier-status")).toHaveCount(0);
    await expect(result.getByTestId("parcel-events")).toHaveCount(0);

    // What our own team entered about the parcel (issue 483).
    const at = "2026-12-05T04:00:00.000Z";
    const events = [
      { status: "at_hub", at: "2026-12-05T03:05:00.000Z", branch: "Sylhet", note: null },
      { status: "out_for_delivery", at, branch: null, note: "Please keep your phone on" },
    ];
    await request.post(`${MOCK}/__mock/orders/${order.id}`, {
      data: { shipments: [{ ...shipment, events }] },
    });
    await submit.click();
    const updates = parcel.getByTestId("parcel-events");
    await expect(updates.getByRole("listitem")).toHaveCount(2);
    await expect(updates.getByRole("listitem").first()).toContainText("Please keep your phone on");
    await expect(updates).toContainText(
      bn ? "ডেলিভারি ব্রাঞ্চে আছে · Sylhet" : "At the delivery branch · Sylhet",
    );
    await expect(
      result.getByTestId("timeline-step").filter({
        hasText: bn ? "ডেলিভারি দিতে বের হয়েছে" : "Out for delivery",
      }),
    ).toHaveAttribute("data-done", "true");
    expect(await updates.innerText()).not.toMatch(/[০-৯]/);
    expect(await axeViolations(page)).toEqual([]);

    // Five misses for one tracking number, then the same "wait" message as for an order number.
    await mobile.fill("01811111111");
    for (let i = 0; i < 4; i++) {
      await submit.click();
      await expect(submit).not.toHaveAttribute("aria-busy", "true");
    }
    await submit.click();
    await expect(
      main.getByText(
        bn ? /অনেকবার চেষ্টা করা হয়েছে। 15 মিনিট পর/ : /Too many attempts. Please wait 15 minutes/,
      ),
    ).toBeVisible();
  });
}

// How a return stands (issue 230): the guest reads the same text as the account's order page.
for (const prefix of ["", "/bn"] as const) {
  test(`${prefix || "/en"}: the lookup shows how each return of the order stands`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const order = await guestOrder(request, phone);
    const staff = (data: Json) => request.post(`${MOCK}/__mock/orders/${order.id}`, { data });
    const main = page.locator("main");
    const states = main.getByTestId("return-states");
    const look = async () => {
      await page.goto(`${prefix}/track-order`);
      const fields = main.getByRole("textbox");
      await fields.nth(0).fill(String(order.display_id));
      await fields.nth(1).fill(phone);
      await main.locator('button[type="submit"]').click();
      await expect(main.getByTestId("track-result")).toContainText(`#${order.display_id}`);
    };
    await look();
    await expect(states).toHaveCount(0);
    for (const [state, text] of [
      ["accepted", prefix ? /এই রিটার্নের পণ্য ফেরত দিতে পারবেন/ : /This return has been accepted/],
      ["received", prefix ? /এই রিটার্নের পণ্য আমরা পেয়েছি/ : /We have received products/],
      // A refund is recorded (issue 2098): it does not say that the money was sent.
      [
        "refund_noted",
        prefix
          ? /টাকা পাঠানো হয়েছে কি না, তা এখানে দেখা যায় না/
          : /does not show whether the money/,
      ],
      ["declined", prefix ? /অনুরোধটি আমরা গ্রহণ করতে পারিনি/ : /We could not accept this return/],
    ] as const) {
      expect((await staff({ return_state: state })).ok()).toBe(true);
      await look();
      await expect(states.getByRole("listitem")).toHaveCount(1);
      await expect(states).toContainText(text);
      await expect(states).not.toContainText(/[০-৯]/);
    }
    // Staff's own words with a refusal (issue 1835), and a received return they are done with.
    const message = "The lens is scratched.\nPlease call us.";
    await staff({ return_state: "declined", return_message: message });
    await look();
    await expect(states).toContainText(prefix ? "দোকানের মেসেজ" : "Message from the shop");
    await expect(states.getByText("The lens is scratched.")).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    expect(await lowContrast(page, "[data-testid=return-states]")).toEqual([]);
    await staff({ return_state: "finished" });
    await look();
    await expect(states).toContainText(prefix ? /আমাদের টিমের কাজ শেষ হয়েছে/ : /finished its work/);
    await expect(states).not.toContainText("The lens is scratched.");
    expect(await axeViolations(page)).toEqual([]);
    expect(await lowContrast(page, "[data-testid=return-states]")).toEqual([]);
  });
}

// An exchange (issue 2098): the guest reads how the replacement stands, never which product it is.
for (const prefix of ["", "/bn"] as const) {
  test(`${prefix || "/en"}: the lookup shows the exchange and the replacement's own parcel`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const order = await guestOrder(request, phone);
    const at = "2026-12-20T06:00:00.000Z";
    const parcel = {
      courier: "Pathao",
      tracking_url: null,
      shipped_at: at,
      delivered_at: null,
      own_delivery: false,
    };
    const exchange = {
      type: "exchange",
      begun_at: at,
      replacement: [{ item_id: "new", title: "Secret camera", quantity: 2 }],
      to_return: [{ item_id: "old", title: "Secret camera", quantity: 2, received: 0 }],
      parcels: [] as Json[],
      waiting: 2,
      pickup: false,
      pickup_ready: false,
    };
    const main = page.locator("main");
    const block = main.getByTestId("exchange-states");
    const parcels = block.getByTestId("replacement-parcel");
    const look = async (over: Json) => {
      const data = {
        shipments: [{ ...parcel, tracking_number: "PA-FIRST", delivered_at: at }],
        exchanges: [{ ...exchange, ...over }],
      };
      expect((await request.post(`${MOCK}/__mock/orders/${order.id}`, { data })).ok()).toBe(true);
      await page.goto(`${prefix}/track-order`);
      const fields = main.getByRole("textbox");
      await fields.nth(0).fill(String(order.display_id));
      await fields.nth(1).fill(phone);
      await main.locator('button[type="submit"]').click();
      await expect(main.getByTestId("track-result")).toContainText(`#${order.display_id}`);
      await expect(main).not.toContainText("Secret camera");
      await expect(block).not.toContainText(/[০-৯]/);
    };

    await look({});
    await expect(block).toContainText(
      prefix
        ? "যে 2টি পণ্য বদলাচ্ছেন, সেগুলো ফেরত দিন।"
        : "Please return the 2 products you are exchanging.",
    );
    await expect(parcels).toHaveText([
      prefix ? "রিপ্লেসমেন্ট পণ্য এখনো পাঠানো হয়নি।" : "The replacement has not been sent yet.",
    ]);
    expect(await axeViolations(page)).toEqual([]);
    expect(await lowContrast(page, "[data-testid=exchange-states]")).toEqual([]);

    // Two parcels, each with its own state; one of the two products came back.
    await look({
      to_return: [{ ...exchange.to_return[0]!, received: 1 }],
      parcels: [
        { ...parcel, tracking_number: "PA-NEW-1", delivered_at: at },
        { ...parcel, tracking_number: "PA-NEW-2" },
      ],
      waiting: 0,
    });
    await expect(block).toContainText(
      prefix
        ? "ফেরত দেওয়ার 2টি পণ্যের মধ্যে 1টি আমরা পেয়েছি।"
        : "We have received 1 of the 2 products to be returned.",
    );
    await expect(parcels).toHaveCount(2);
    await expect(parcels.nth(0)).toContainText(
      prefix ? "ডেলিভারি হয়েছে" : "The replacement has been delivered.",
    );
    await expect(parcels.nth(0)).toContainText("PA-NEW-1");
    await expect(parcels.nth(1)).toContainText(
      prefix ? "কুরিয়ারে দেওয়া হয়েছে" : "The replacement has been handed to the courier.",
    );
    await expect(parcels.nth(1)).toContainText("PA-NEW-2");

    // At the showroom, and everything returned.
    await look({
      to_return: [{ ...exchange.to_return[0]!, received: 2 }],
      pickup: true,
      pickup_ready: true,
    });
    await expect(block).toContainText(
      prefix ? "আপনার ফেরত দেওয়া পণ্য আমরা পেয়েছি।" : "We have received the products you returned.",
    );
    await expect(parcels).toHaveText([
      prefix
        ? "রিপ্লেসমেন্ট পণ্য শোরুম থেকে নেওয়ার জন্য প্রস্তুত।"
        : "The replacement is ready for pickup at the showroom.",
    ]);
  });
}

// Issue 2112: a delivered order says how to ask for a return (the shop's phone from the business
// settings), and the sign-in hint under the form is for visitors who are not signed in.
for (const prefix of ["", "/bn"] as const) {
  test(`${prefix || "/en"}: a delivered order says how to ask for a return`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const order = await guestOrder(request, phone);
    const main = page.locator("main");
    const line = main.getByTestId("track-return");
    const look = async () => {
      await page.goto(`${prefix}/track-order`);
      const fields = main.getByRole("textbox");
      await fields.nth(0).fill(String(order.display_id));
      await fields.nth(1).fill(phone);
      await main.locator('button[type="submit"]').click();
      await expect(main.getByTestId("track-result")).toContainText(`#${order.display_id}`);
    };
    await look();
    await expect(line).toHaveCount(0);
    await request.post(`${MOCK}/__mock/orders/${order.id}`, {
      data: {
        shipments: [
          {
            courier: "Pathao",
            tracking_number: "PX-2112",
            tracking_url: null,
            shipped_at: "2026-12-04T06:00:00.000Z",
            delivered_at: "2026-12-05T06:00:00.000Z",
          },
        ],
      },
    });
    await look();
    await expect(line).toContainText(
      prefix ? "এই অর্ডারের কোনো পণ্য রিটার্ন করতে চান?" : "Want to return something from this order?",
    );
    await expect(line.getByRole("link", { name: "01700-000000" })).toHaveAttribute(
      "href",
      "tel:01700000000",
    );
    expect(await axeViolations(page)).toEqual([]);
    expect(await lowContrast(page, "[data-testid=track-return]")).toEqual([]);
  });
}

test("the sign-in hint under the form is not shown to a signed-in customer", async ({
  page,
  request,
}) => {
  await page.goto("/track-order");
  const hint = page.getByTestId("track-sign-in");
  await expect(hint).toContainText("Sign in to see every order");
  const phone = newPhone();
  await newCustomer(request, phone);
  await signIn(page, phone, "/account");
  await page.goto("/track-order");
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toBeVisible();
  await expect(hint).toHaveCount(0);
});
