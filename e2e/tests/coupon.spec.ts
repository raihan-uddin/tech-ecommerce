import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addFromProductPage, newCustomer, signIn, typeArea } from "./helpers.ts";

// Coupons (issue 912) on the mock Store API (E2E_MOCK=1). The mock shop's codes: SAVE10 (10 %
// off the items), WINTER500 and LAPTOP2K (the design's two samples, issue 351), BIG500 (৳500 off from ৳5,000 of items), OLD10 (expired). Product: i=2
// Hikvision IPC2102-4MP, ৳3,200; delivery inside Dhaka ৳60.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";

/** The amount on screen, in taka: "− ৳320" → 320. */
const taka = (text: string | null) => Number((text ?? "").replace(/[^\d]/g, ""));
const summaryAmount = (page: Page, label: string | RegExp) =>
  page.locator("dt", { hasText: label }).locator("xpath=../dd").first();
/** The cart's total: the summary's Total row on desktop, the sticky bar on phones and tablets. */
const cartTotal = (page: Page, sticky: boolean) =>
  sticky ? page.locator("[data-cart-sticky] span").nth(1) : summaryAmount(page, /^Total$/);
const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

async function cartWithProduct(page: Page, isMobile: boolean, prefix = "") {
  await addFromProductPage(
    page,
    `${prefix}${PRODUCT}`,
    isMobile,
    prefix ? "কার্টে যোগ করুন" : "Add to Cart",
  );
  await page.goto(`${prefix}/cart`);
  return page.getByTestId("coupon");
}

/** Checkout with home delivery inside Dhaka filled in; the new shopper's phone. */
async function checkoutDhaka(page: Page) {
  await page.goto("/checkout");
  await page.getByLabel("Full name").fill("Rahim Ahmed");
  const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  await page.getByLabel("Mobile number").fill(phone);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await page.getByLabel("Division").selectOption("dhaka");
  await page.getByLabel("District").selectOption("dhaka");
  await typeArea(page, "Upazila / Thana", "Mirpur");
  await page.getByLabel("Full address").fill("House 12, Road 4, Section 10");
  return phone;
}

/**
 * A placed order's summary (order confirmation, account order page; issue 917): the items before
 * the coupon, the coupon line or none, delivery inside Dhaka, and a total they add up to.
 */
async function expectOrderLines(
  page: Page,
  o: { subtotal: number; coupon?: [label: string, amount: number] },
  total: number,
) {
  const delivery = 60;
  expect(taka(await summaryAmount(page, /^Subtotal$/).textContent())).toBe(o.subtotal);
  if (o.coupon) {
    await expect(summaryAmount(page, o.coupon[0])).toHaveText(`− ৳${o.coupon[1]}`);
  } else {
    await expect(page.locator("dt", { hasText: /^(Coupon|Discount)/ })).toHaveCount(0);
  }
  expect(taka(await summaryAmount(page, /^Delivery$/).textContent())).toBe(delivery);
  expect(taka(await summaryAmount(page, /^Total$/).textContent())).toBe(total);
  expect(o.subtotal - (o.coupon?.[1] ?? 0) + delivery).toBe(total);
}

/** A COD order placed straight on the mock as that customer, with the discounts given. */
async function placeOrderApi(
  request: APIRequestContext,
  token: string,
  code?: string,
  itemsOff = 0,
) {
  const post = async (path: string, data: object = {}) =>
    (await (
      await request.post(`${MOCK}${path}`, { data, headers: { authorization: `Bearer ${token}` } })
    ).json()) as Record<string, unknown>;
  const { cart } = (await post("/store/carts")) as { cart: { id: string } };
  await post(`/store/carts/${cart.id}/line-items`, { variant_id: "variant_2", quantity: 1 });
  await request.post(`${MOCK}/store/carts/${cart.id}/customer`, {
    headers: { authorization: `Bearer ${token}` },
  });
  await post(`/__mock/carts/${cart.id}/prices`, { items_off: itemsOff });
  if (code)
    expect(
      (
        await request.post(`${MOCK}/store/carts/${cart.id}/coupon`, {
          data: { code },
          headers: { authorization: `Bearer ${token}` },
        })
      ).ok(),
    ).toBe(true);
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
  });
  await post(`/store/carts/${cart.id}/shipping-methods`, { option_id: "so_dhaka" });
  const { payment_collection } = (await post("/store/payment-collections", {
    cart_id: cart.id,
  })) as { payment_collection: { id: string } };
  await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
    provider_id: "pp_system_default",
  });
  const done = (await post(`/store/carts/${cart.id}/complete`)) as {
    order: { id: string; total: number };
  };
  return done.order;
}

test("cart: a code typed in small letters applies, shows what it saved, and comes off with Remove", async ({
  page,
  isMobile,
}) => {
  const coupon = await cartWithProduct(page, isMobile);
  // Only coupons exist, so Figma's "Coupon | Gift Voucher | Points" tabs are not drawn.
  await expect(page.getByText("Gift Voucher")).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.locator("dt", { hasText: "Coupon" })).toHaveCount(0);
  expect(taka(await cartTotal(page, isMobile).textContent())).toBe(3200);

  await coupon.getByLabel("Coupon code").fill("save10");
  await coupon.getByLabel("Coupon code").press("Enter");
  await expect(coupon.getByRole("status")).toHaveText("SAVE10 applied — you saved ৳320");
  await expect(coupon.getByTestId("coupon-code")).toHaveText("SAVE10");
  await expect(coupon.getByLabel("Coupon code")).toHaveCount(0);
  // The lines keep their price; the discount is one line of the summary.
  expect(taka(await summaryAmount(page, "Subtotal (1 item)").textContent())).toBe(3200);
  await expect(summaryAmount(page, "Coupon (SAVE10)")).toHaveText("− ৳320");
  expect(taka(await cartTotal(page, isMobile).textContent())).toBe(2880);
  await noSideScroll(page);

  // The discount follows the quantity, and a reload keeps the coupon.
  await page.getByTestId("cart-line").getByRole("button", { name: "Increase quantity" }).click();
  await expect(summaryAmount(page, "Coupon (SAVE10)")).toHaveText("− ৳640");
  await page.reload();
  await expect(coupon.getByRole("status")).toHaveText("SAVE10 applied — you saved ৳640");
  expect(taka(await cartTotal(page, isMobile).textContent())).toBe(5760);

  await coupon.getByRole("button", { name: "Remove" }).click();
  await expect(coupon.getByLabel("Coupon code")).toHaveValue("");
  await expect(page.locator("dt", { hasText: "Coupon" })).toHaveCount(0);
  expect(taka(await cartTotal(page, isMobile).textContent())).toBe(6400);
});

test("cart: a wrong, an expired and an under-the-minimum code each say why; nothing is taken off", async ({
  page,
  isMobile,
}) => {
  const coupon = await cartWithProduct(page, isMobile);
  const field = coupon.getByLabel("Coupon code");
  const apply = coupon.getByRole("button", { name: "Apply" });
  const error = coupon.getByRole("alert");

  // Nothing typed: nothing is sent and nothing is said.
  await apply.click();
  await expect(error).toHaveCount(0);

  await field.fill("NOPE");
  await apply.click();
  await expect(error).toHaveText("This coupon code is not valid. Check it and try again.");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  // Typing again clears the message.
  await field.fill("OLD10");
  await expect(error).toHaveCount(0);
  await apply.click();
  await expect(error).toHaveText("This coupon has expired.");

  await field.fill("BIG500");
  await apply.click();
  await expect(error).toHaveText("This coupon needs an order of ৳5,000 or more.");
  await expect(page.locator("dt", { hasText: "Coupon" })).toHaveCount(0);
  expect(taka(await cartTotal(page, isMobile).textContent())).toBe(3200);
  await noSideScroll(page);

  // Two units reach the minimum: the same code now applies.
  await page.getByTestId("cart-line").getByRole("button", { name: "Increase quantity" }).click();
  await expect(page.getByText("Subtotal (2 items)")).toBeVisible();
  await field.fill("BIG500");
  await apply.click();
  await expect(coupon.getByRole("status")).toHaveText("BIG500 applied — you saved ৳500");
  expect(taka(await cartTotal(page, isMobile).textContent())).toBe(5900);

  // Back under the minimum: the coupon is off the cart and the field is back.
  await page.getByTestId("cart-line").getByRole("button", { name: "Decrease quantity" }).click();
  await expect(page.getByText("Subtotal (1 item)")).toBeVisible();
  await expect(coupon.getByLabel("Coupon code")).toBeVisible();
  // And the cart says so (issue 2106), until a code is typed again.
  await expect(coupon.getByTestId("coupon-dropped")).toHaveText(
    "Coupon BIG500 no longer fits this cart and was removed.",
  );
  expect(taka(await cartTotal(page, isMobile).textContent())).toBe(3200);
});

test("checkout: the coupon line, delivery and the online-payment fee add up, and the order is placed for that total", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const coupon = await cartWithProduct(page, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  // bKash at 2 % for this cart only.
  const method = (code: string, en: string, fee_percent: number) => ({
    code,
    name: { en, bn: "" },
    min_order: null,
    max_order: null,
    districts: [],
    fee_percent,
  });
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/payment-rules`, {
    data: { methods: [method("cod", "Cash on Delivery", 0), method("bkash", "bKash", 2)] },
  });
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
    data: { state: "unpaid", gateways: ["bkash"] },
  });
  await coupon.getByLabel("Coupon code").fill("SAVE10");
  await coupon.getByRole("button", { name: "Apply" }).click();
  await expect(coupon.getByRole("status")).toBeVisible();

  const phone = await checkoutDhaka(page);

  // T-07 198:7890: "Coupon WINTER500" under the subtotal; no coupon field on this page.
  const total = summaryAmount(page, "Total payable");
  expect(taka(await summaryAmount(page, "Subtotal (1 item)").textContent())).toBe(3200);
  await expect(summaryAmount(page, "Coupon SAVE10")).toHaveText("− ৳320");
  await expect(page.getByTestId("coupon")).toHaveCount(0);
  await expect.poll(async () => taka(await total.textContent())).toBe(2880 + 60);

  // bKash: 2 % of the items after the coupon + delivery, rounded up.
  const payment = page.getByRole("group", { name: "Payment Method" });
  const fee = Math.ceil((2940 * 2) / 100);
  await payment.getByRole("radio", { name: /bKash/ }).check();
  expect(taka(await summaryAmount(page, "Payment fee").textContent())).toBe(fee);
  await expect.poll(async () => taka(await total.textContent())).toBe(2940 + fee);

  // Cash on delivery and placed: the order is for the total shown.
  await payment.getByRole("radio", { name: /Cash on Delivery/ }).check();
  await expect.poll(async () => taka(await total.textContent())).toBe(2940);
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Place Order" }).click();
  await expect(page).toHaveURL(/\/order-confirmed/);
  const orders = (await (
    await page.request.get(`${MOCK}/__mock/orders?phone=${phone}`)
  ).json()) as { orders: { total: number; discount_total: number }[] };
  expect(orders.orders).toHaveLength(1);
  expect(orders.orders[0]).toMatchObject({ total: 2940, discount_total: 320 });

  // The confirmation shows the same lines, and they add up to the total (issue 917).
  await expectOrderLines(page, { subtotal: 3200, coupon: ["Coupon (SAVE10)", 320] }, 2940);
});

test("an automatic discount and a coupon: a line each in cart, checkout and confirmation (issue 2045)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const coupon = await cartWithProduct(page, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  // 5 % off everything, on top of the coupon.
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/prices`, { data: { items_off: 5 } });
  await page.reload();
  await expect(summaryAmount(page, /^Discount$/)).toHaveText("− ৳160");
  await expect(page.locator("dt", { hasText: "Coupon" })).toHaveCount(0);

  await coupon.getByLabel("Coupon code").fill("SAVE10");
  await coupon.getByRole("button", { name: "Apply" }).click();
  await expect(coupon.getByRole("status")).toHaveText("SAVE10 applied — you saved ৳320");
  const lines = async (couponLabel: string) => {
    await expect(summaryAmount(page, /^Discount$/)).toHaveText("− ৳144");
    await expect(summaryAmount(page, couponLabel)).toHaveText("− ৳320");
  };
  await lines("Coupon (SAVE10)");
  expect(taka(await cartTotal(page, isMobile).textContent())).toBe(3200 - 320 - 144);
  await page.goto("/bn/cart");
  await expect(summaryAmount(page, /^ছাড়$/)).toHaveText("− ৳144");
  await expect(summaryAmount(page, "কুপন (SAVE10)")).toHaveText("− ৳320");

  await checkoutDhaka(page);
  await lines("Coupon SAVE10");
  const total = summaryAmount(page, "Total payable");
  await expect.poll(async () => taka(await total.textContent())).toBe(2736 + 60);
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Place Order" }).click();
  await expect(page).toHaveURL(/\/order-confirmed/);
  await lines("Coupon (SAVE10)");
  expect(taka(await summaryAmount(page, /^Subtotal$/).textContent())).toBe(3200);
  expect(taka(await summaryAmount(page, /^Total$/).textContent())).toBe(2796);
});

for (const { code, off, refusal } of [
  { code: "WINTER500", off: 500, refusal: "This coupon needs an order of ৳20,000 or more." },
  { code: "LAPTOP2K", off: 2000, refusal: "This coupon can't be used on this cart." },
]) {
  test(`sample coupon ${code}: refused on a camera alone, then ৳${off.toLocaleString("en")} off up to the placed order`, async ({
    page,
    request,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    await newCustomer(request, phone);
    await signIn(page, phone, "/account");
    const coupon = await cartWithProduct(page, isMobile);
    await coupon.getByLabel("Coupon code").fill(code);
    await coupon.getByRole("button", { name: "Apply" }).click();
    await expect(coupon.getByRole("alert")).toHaveText(refusal);
    expect(taka(await cartTotal(page, isMobile).textContent())).toBe(3200);

    // With the ৳27,850 recorder in the cart both codes apply, one at a time.
    await addFromProductPage(page, "/uniview-nvr4131-8p", isMobile);
    await page.goto("/cart");
    await coupon.getByLabel("Coupon code").fill(code);
    await coupon.getByRole("button", { name: "Apply" }).click();
    await expect(coupon.getByRole("status")).toHaveText(
      `${code} applied — you saved ৳${off.toLocaleString("en")}`,
    );
    expect(taka(await cartTotal(page, isMobile).textContent())).toBe(31_050 - off);

    const orderPhone = await checkoutDhaka(page);
    await expect(summaryAmount(page, `Coupon ${code}`)).toHaveText(
      `− ৳${off.toLocaleString("en")}`,
    );
    const total = summaryAmount(page, "Total payable");
    await expect.poll(async () => taka(await total.textContent())).toBe(31_050 - off);
    await page.getByLabel(/I agree to the/).check();
    await page.getByRole("button", { name: "Place Order" }).click();
    await expect(page).toHaveURL(/\/order-confirmed/);
    await expect(summaryAmount(page, `Coupon (${code})`)).toHaveText(
      `− ৳${off.toLocaleString("en")}`,
    );
    const { orders } = (await (
      await page.request.get(`${MOCK}/__mock/orders?phone=${orderPhone}`)
    ).json()) as { orders: { total: number; discount_total: number }[] };
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ total: 31_050 - off, discount_total: off });
  });
}

test("confirmation without a coupon: no coupon or discount line", async ({ page, isMobile }) => {
  await cartWithProduct(page, isMobile);
  await checkoutDhaka(page);
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Place Order" }).click();
  await expect(page).toHaveURL(/\/order-confirmed/);
  await expectOrderLines(page, { subtotal: 3200 }, 3260);
});

test("account order page: the coupon line on an order with one, none on an order without; EN and /bn", async ({
  page,
  request,
}) => {
  const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const token = await newCustomer(request, phone);
  const withCoupon = await placeOrderApi(request, token, "SAVE10");
  const without = await placeOrderApi(request, token);
  expect([withCoupon.total, without.total]).toEqual([2940, 3260]);

  await signIn(page, phone, `/account/orders/${withCoupon.id}`);
  // The line keeps its price, like the cart; the discount is its own line.
  await expect(page.getByTestId("order-item")).toContainText("৳3,200");
  await expectOrderLines(page, { subtotal: 3200, coupon: ["Coupon (SAVE10)", 320] }, 2940);

  await page.goto(`/bn/account/orders/${withCoupon.id}`);
  await expect(summaryAmount(page, "কুপন (SAVE10)")).toHaveText("− ৳320");

  await page.goto(`/account/orders/${without.id}`);
  await expectOrderLines(page, { subtotal: 3200 }, 3260);

  // With 5 % off everything on top: a line each (issue 2045).
  const both = await placeOrderApi(request, token, "SAVE10", 5);
  expect(both.total).toBe(3200 - 320 - 144 + 60);
  await page.goto(`/account/orders/${both.id}`);
  await expect(summaryAmount(page, /^Discount$/)).toHaveText("− ৳144");
  await expect(summaryAmount(page, "Coupon (SAVE10)")).toHaveText("− ৳320");
  await page.goto(`/bn/account/orders/${both.id}`);
  await expect(summaryAmount(page, /^ছাড়$/)).toHaveText("− ৳144");
});

test("/bn cart: the coupon field, its messages and the applied line are in Bangla", async ({
  page,
  isMobile,
}) => {
  const coupon = await cartWithProduct(page, isMobile, "/bn");
  const field = coupon.getByLabel("কুপন কোড");
  await field.fill("NOPE");
  await coupon.getByRole("button", { name: "প্রয়োগ করুন" }).click();
  await expect(coupon.getByRole("alert")).toHaveText(
    "কুপন কোডটি সঠিক নয়। মিলিয়ে নিয়ে আবার চেষ্টা করুন।",
  );
  await field.fill("BIG500");
  await coupon.getByRole("button", { name: "প্রয়োগ করুন" }).click();
  await expect(coupon.getByRole("alert")).toHaveText(
    "এই কুপনের জন্য কমপক্ষে ৳5,000 মূল্যের অর্ডার করতে হবে।",
  );
  // Limited per customer, and this shopper is a guest.
  await field.fill("ONCE10");
  await coupon.getByRole("button", { name: "প্রয়োগ করুন" }).click();
  await expect(coupon.getByRole("alert")).toHaveText(
    "এই কুপন প্রতি গ্রাহক নির্দিষ্ট সংখ্যক বার ব্যবহার করতে পারেন। ব্যবহার করতে লগইন করুন।",
  );
  await field.fill("SAVE10");
  await coupon.getByRole("button", { name: "প্রয়োগ করুন" }).click();
  await expect(coupon.getByRole("status")).toHaveText("SAVE10 প্রয়োগ হয়েছে — আপনার ৳320 সাশ্রয় হলো");
  await expect(summaryAmount(page, "কুপন (SAVE10)")).toHaveText("− ৳320");
  await expect(coupon.getByRole("button", { name: "সরান" })).toBeVisible();
  await noSideScroll(page);
});

test("tablet (834): the field and the applied line fit the order summary", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "one run at 834 is enough");
  await page.setViewportSize({ width: 834, height: 1194 });
  const coupon = await cartWithProduct(page, false);
  await coupon.getByLabel("Coupon code").fill("SAVE10");
  await coupon.getByRole("button", { name: "Apply" }).click();
  await expect(coupon.getByRole("status")).toHaveText("SAVE10 applied — you saved ৳320");
  expect(taka(await cartTotal(page, true).textContent())).toBe(2880);
  await noSideScroll(page);
  const box = (await coupon.boundingBox())!;
  const card = (await coupon.locator("xpath=ancestor::section[1]").boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(card.x);
  expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
});
