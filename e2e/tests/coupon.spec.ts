import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Coupons (issue 912) on the mock Store API (E2E_MOCK=1). The mock shop's codes: SAVE10 (10 %
// off the items), BIG500 (৳500 off from ৳5,000 of items), OLD10 (expired). Product: i=2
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

  await page.goto("/checkout");
  await page.getByLabel("Full name").fill("Rahim Ahmed");
  const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  await page.getByLabel("Mobile number").fill(phone);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await page.getByLabel("Division").selectOption("dhaka");
  await page.getByLabel("District").selectOption("dhaka");
  await page.getByLabel("Upazila / Thana").fill("Mirpur");
  await page.getByLabel("Full address").fill("House 12, Road 4, Section 10");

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
