import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage, typeArea } from "./helpers.ts";

// The customer's online-payment fee (issues 494 and 512) on the mock Store API (E2E_MOCK=1):
// Admin → Payments sets a percent per online method; the checkout summary shows a "Payment fee"
// line for that method only, the total includes it, and the gateway is asked for exactly the
// total shown. The mock applies the rules and switches the gateway on for this test's cart only.
// Product: i=2 Hikvision IPC2102-4MP, ৳3,200; delivery inside Dhaka ৳60.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";

const PROVIDERS = {
  bkash: { name: /bKash/, pages: "https://sandbox.payment.bkash.com/**", percent: 2 },
  sslcommerz: {
    name: /Card, mobile banking or net banking/,
    pages: "https://sandbox.sslcommerz.com/**",
    percent: 1.5,
  },
} as const;
type Provider = keyof typeof PROVIDERS;

/** The amount on screen, in taka: "৳3,326" → 3326. */
const taka = (text: string | null) => Number((text ?? "").replace(/[^\d]/g, ""));
const summaryAmount = (page: Page, label: string | RegExp) =>
  page.locator("dt", { hasText: label }).locator("xpath=../dd").first();

async function checkoutWithFee(page: Page, isMobile: boolean, provider: Provider) {
  const { percent, pages } = PROVIDERS[provider];
  await addFromProductPage(page, PRODUCT, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/payment-rules`, {
    data: {
      methods: [
        {
          code: "cod",
          name: { en: "Cash on Delivery", bn: "ক্যাশ অন ডেলিভারি" },
          min_order: null,
          max_order: null,
          districts: [],
          fee_percent: 0,
        },
        {
          code: provider,
          name: {
            en: provider === "bkash" ? "bKash" : "Card, mobile banking or net banking",
            bn: "",
          },
          min_order: null,
          max_order: null,
          districts: [],
          fee_percent: percent,
        },
      ],
    },
  });
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
    data: { state: "unpaid", gateways: [provider] },
  });
  await page.route(pages, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Gateway</title><h1>Pay here</h1>" }),
  );
  await page.goto("/checkout");
  await page.getByLabel("Full name").fill("Rahim Ahmed");
  await page
    .getByLabel("Mobile number")
    .fill(`017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await page.getByLabel("Division").selectOption("dhaka");
  await page.getByLabel("District").selectOption("dhaka");
  await typeArea(page, "Upazila / Thana", "Mirpur");
  await page.getByLabel("Full address").fill("House 12, Road 4, Section 10");
  return cartId;
}

for (const provider of Object.keys(PROVIDERS) as Provider[]) {
  test(`${provider}: the fee line shows for the online method only and the gateway is asked for the total shown`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { name, percent } = PROVIDERS[provider];
    const cartId = await checkoutWithFee(page, isMobile, provider);
    const payment = page.getByRole("group", { name: "Payment Method" });
    const feeRow = page.locator("dt", { hasText: "Payment fee" });
    const total = summaryAmount(page, "Total payable");

    // Cash on delivery (the default): no fee.
    await expect(payment.getByRole("radio", { name: /Cash on Delivery/ })).toBeChecked();
    await expect(feeRow).toHaveCount(0);
    expect(taka(await total.textContent())).toBe(3260);

    // The online method: items + delivery + ceil(3 260 × percent / 100).
    const fee = Math.ceil((3260 * percent) / 100);
    await payment.getByRole("radio", { name }).check();
    await expect(feeRow).toHaveText(`Payment fee (${percent}%)`);
    expect(taka(await summaryAmount(page, "Payment fee").textContent())).toBe(fee);
    await expect.poll(async () => taka(await total.textContent())).toBe(3260 + fee);

    // Back to cash on delivery: the line goes.
    await payment.getByRole("radio", { name: /Cash on Delivery/ }).check();
    await expect(feeRow).toHaveCount(0);
    await expect.poll(async () => taka(await total.textContent())).toBe(3260);

    // Online again and placed: the payment is opened for exactly the total shown.
    await payment.getByRole("radio", { name }).check();
    const shown = taka(await total.textContent());
    expect(shown).toBe(3260 + fee);
    await page.getByLabel(/I agree to the/).check();
    await page.getByRole("button", { name: "Place Order" }).click();
    await expect(page.getByRole("heading", { name: "Pay here" })).toBeVisible();
    const { cart } = (await (await page.request.get(`${MOCK}/store/carts/${cartId}`)).json()) as {
      cart: { total: number; payment_collection: { payment_sessions: { amount: number }[] } };
    };
    expect(cart.payment_collection.payment_sessions[0]!.amount).toBe(shown);
    expect(cart.total).toBe(shown);
  });
}

test("a paid bKash order shows the fee on the confirmation; the cart never counts it as an item", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const cartId = await checkoutWithFee(page, isMobile, "bkash");
  await page
    .getByRole("group", { name: "Payment Method" })
    .getByRole("radio", { name: /bKash/ })
    .check();
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Place Order" }).click();
  await expect(page.getByRole("heading", { name: "Pay here" })).toBeVisible();

  // While the payment is open the fee is a line on the cart, but never a product: the cart
  // summary still counts one unit at ৳3,200.
  const summary = (await (
    await page.request.get(`${process.env.E2E_BASE_URL}/api/cart/summary`)
  ).json()) as { count: number; subtotal: number };
  expect(summary).toMatchObject({ count: 1, subtotal: 3200 });

  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
    data: { state: "paid", gateways: ["bkash"] },
  });
  await page.goto("/checkout/payment/return?paymentID=TR0011mock&status=success");
  await expect(page).toHaveURL(/\/order-confirmed$/);
  await expect(page.getByText("Payment fee (2%)")).toBeVisible();
  expect(taka(await summaryAmount(page, "Payment fee").textContent())).toBe(66);
  expect(taka(await summaryAmount(page, /^Subtotal$/).textContent())).toBe(3200);
  expect(taka(await summaryAmount(page, /^Total$/).textContent())).toBe(3326);
});
