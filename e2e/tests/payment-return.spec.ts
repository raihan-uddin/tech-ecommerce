import { expect, test, type Page } from "@playwright/test";
import {
  addFromProductPage,
  areaField,
  axeViolations,
  newCustomer,
  signIn,
  typeArea,
} from "./helpers.ts";

// Where a payment gateway sends the shopper back to (issues 210 and 512), on the mock Store API,
// which like every installation has no online gateway switched on. The page must never place an
// order by itself: it only confirms a cart that really went to a gateway.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";

test("checkout offers one payment method while no gateway is switched on", async ({
  page,
  isMobile,
}) => {
  await addFromProductPage(page, PRODUCT, isMobile);
  await page.goto("/checkout");
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  const payment = page.getByRole("group", { name: "Payment Method" });
  await expect(payment.getByRole("radio")).toHaveCount(1);
  await expect(payment.getByRole("radio", { name: /Cash on Delivery/ })).toBeChecked();
});

test("opened by hand without a cart: nothing to confirm, no order", async ({ page, isMobile }) => {
  await page.goto("/checkout/payment/return?paymentID=TR0011abc&status=success&tran_id=x");
  await expect(page.getByRole("heading", { name: "Confirming your payment" })).toBeVisible();
  // The gateway's parameters leave the address (issue 558).
  await expect(page).toHaveURL(/\/checkout\/payment\/return$/);
  // The header steps (desktop) name this page's step, Payment, not Checkout.
  const steps = page.getByRole("navigation", { name: "Checkout steps" });
  if (isMobile) await expect(steps).toHaveCount(0);
  else {
    await expect(steps.getByRole("listitem")).toHaveCount(4);
    await expect(steps.locator('[aria-current="step"]')).toHaveText(/Payment$/);
  }
  await expect(page.locator("header a")).toHaveCount(2);
  await expect(page.getByText("There is no payment to confirm here.")).toBeVisible();
  await expect(page.getByRole("link", { name: "View Cart" })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
});

test("a cart that never went to a gateway is not turned into an order", async ({
  page,
  isMobile,
}) => {
  await addFromProductPage(page, PRODUCT, isMobile);
  const before = (await (await page.request.get(`${MOCK}/__mock/orders`)).json()) as {
    orders: unknown[];
  };
  await page.goto("/bn/checkout/payment/return?status=success");
  await expect(page.getByText("এখানে নিশ্চিত করার মতো কোনো পেমেন্ট নেই।")).toBeVisible();
  const after = (await (await page.request.get(`${MOCK}/__mock/orders`)).json()) as {
    orders: unknown[];
  };
  expect(after.orders.length).toBe(before.orders.length);
  // The cart is still there.
  await page.goto("/cart");
  await expect(page.getByRole("link", { name: /Hikvision/ }).first()).toBeVisible();
});

test("a gateway's form POST is forwarded to the return page and its fields are dropped", async ({
  request,
}) => {
  for (const [path, target] of [
    ["/checkout/payment/callback", "/checkout/payment/return"],
    ["/bn/checkout/payment/callback", "/bn/checkout/payment/return"],
  ] as const) {
    const res = await request.post(path, {
      form: { status: "VALID", tran_id: "anything", val_id: "anything" },
      maxRedirects: 0,
    });
    expect(res.status()).toBe(303);
    expect(res.headers().location).toBe(target);
  }
});

// The mock switches the gateway on for this test's cart only (POST /__mock/carts/:id/gateway)
// and answers "unpaid" or "paid" like the backend does after asking the gateway. The gateway's
// own page is never loaded: the browser's request to it is answered here.
//
// How each provider sends the shopper's browser back to the shop, as its documents describe:
// SSLCOMMERZ posts a form to one address for success, fail and cancel alike; bKash opens the
// callback address with `paymentID` and `status` in the query. The stand-in page has one control
// per outcome. Neither the fields nor the query decide anything: the mock's own state does.
const PROVIDERS = {
  sslcommerz: {
    name: /Card, mobile banking or net banking/,
    /** How the confirmation names it ("… through SSLCOMMERZ."). */
    label: "SSLCOMMERZ",
    pages: "https://sandbox.sslcommerz.com/**",
    control: (site: string, label: string, status: string) =>
      `<form method="post" action="${site}/checkout/payment/callback">
         <input type="hidden" name="status" value="${status}">
         <input type="hidden" name="tran_id" value="mock"><button>${label}</button>
       </form>`,
    statuses: { Pay: "VALID", Fail: "FAILED", Cancel: "CANCELLED" },
  },
  bkash: {
    name: /bKash/,
    label: "bKash",
    pages: "https://sandbox.payment.bkash.com/**",
    control: (site: string, label: string, status: string) =>
      `<a href="${site}/checkout/payment/return?paymentID=TR0011mock&status=${status}">${label}</a>`,
    statuses: { Pay: "success", Fail: "failure", Cancel: "cancel" },
  },
} as const;
type Provider = keyof typeof PROVIDERS;

/** The amount on screen, in taka: "৳3,260" → 3260. */
const taka = (text: string | null) => Number((text ?? "").replace(/[^\d]/g, ""));

const mockCart = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`${MOCK}/store/carts/${id}`)).json()) as {
      cart: { payment_collection: { payment_sessions: unknown[] } };
    }
  ).cart;

/** Checkout with the gateway chosen, up to the gateway's own page. No order exists yet. */
async function toGateway(page: Page, isMobile: boolean, provider: Provider = "sslcommerz") {
  const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const orders = async () =>
    (
      (await (await page.request.get(`${MOCK}/__mock/orders?phone=${phone}`)).json()) as {
        orders: unknown[];
      }
    ).orders.length;

  await addFromProductPage(page, PRODUCT, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  const gateway = (
    state:
      | "unpaid"
      | "paid"
      | "failed"
      | "problem"
      | "sold_out"
      | "busy"
      | "received"
      | "silent"
      | "other_amount"
      | "yesterday",
    /** After "failed": what the gateway says when it is asked once more. */
    then?: "paid" | "silent" | "problem" | "needs_check",
    /** After "failed": which one it was, when the gateway told the shop (issue 2267). */
    reason?: "cancelled" | "failed",
  ) =>
    page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
      data: { state, then, reason, gateways: [provider] },
    });
  await gateway("unpaid");
  const { name, pages, control, statuses } = PROVIDERS[provider];
  const site = new URL(page.url()).origin;
  await page.route(pages, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<title>Gateway</title><h1>Pay here</h1>${Object.entries(statuses)
        .map(([label, status]) => control(site, label, status))
        .join("")}`,
    }),
  );

  await page.goto("/checkout");
  await page.getByLabel("Full name").fill("Rahim Ahmed");
  await page.getByLabel("Mobile number").fill(phone);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await page.getByLabel("Division").selectOption("dhaka");
  await page.getByLabel("District").selectOption("dhaka");
  await typeArea(page, "Upazila / Thana", "Mirpur");
  await page.getByLabel("Full address").fill("House 12, Road 4, Section 10");

  // Cash on delivery stays the default; the gateway is a second choice.
  const payment = page.getByRole("group", { name: "Payment Method" });
  await expect(payment.getByRole("radio")).toHaveCount(2);
  await expect(payment.getByRole("radio", { name: /Cash on Delivery/ })).toBeChecked();
  await payment.getByRole("radio", { name }).check();
  await expect(page.getByText(/we take you to the payment page/)).toBeVisible();
  // No EMI add-on exists (issue 447), so the step offers no instalments and no picker.
  await expect(payment).not.toContainText(/EMI|instal+ment/i);
  expect(await axeViolations(page)).toEqual([]);
  await page.getByLabel(/I agree to the/).check();
  const shown = taka(
    await page.locator("dt", { hasText: "Total payable" }).locator("xpath=../dd").textContent(),
  );
  await page.getByRole("button", { name: "Place Order" }).click();

  // On the gateway's page: no order exists yet.
  await expect(page.getByRole("heading", { name: "Pay here" })).toBeVisible();
  expect(await orders()).toBe(0);
  // The payment was opened for exactly the total the shopper saw (items + delivery).
  const { cart } = (await (await page.request.get(`${MOCK}/store/carts/${cartId}`)).json()) as {
    cart: { total: number; payment_collection: { payment_sessions: { amount: number }[] } };
  };
  expect(shown).toBeGreaterThan(0);
  expect(cart.payment_collection.payment_sessions[0]!.amount).toBe(shown);
  expect(cart.total).toBe(shown);
  return { gateway, orders, phone };
}

/** The F-19 card (252:45935) a refused payment comes back to, with its two actions. */
const failedCard = async (page: Page, reason?: "cancelled" | "failed") => {
  const card = page.getByRole("region", {
    name: reason === "cancelled" ? "Payment cancelled" : "Payment failed",
  });
  await expect(card).toContainText(
    reason === "cancelled"
      ? /You cancelled your payment of ৳3,260 \(.+\)\./
      : reason === "failed"
        ? /Your payment of ৳3,260 \(.+\) did not go through\./
        : /Your payment of ৳3,260 \(.+\) did not go through or was cancelled\./,
  );
  await expect(card).toContainText(
    "Your cart is saved and no order was placed. Retry or choose another payment method.",
  );
  await expect(card.getByRole("button", { name: "Retry Payment" })).toBeVisible();
  await expect(card.getByRole("link", { name: "Change Payment Method" })).toBeVisible();
  return card;
};

/**
 * What `toGateway` typed is back in the form without typing it again (issue 1115). Phones show
 * it as the "Deliver to" card, like a saved address; "Change" opens the same filled-in fields.
 */
const expectPrefilled = async (page: Page, phone: string, isMobile: boolean) => {
  await expect(page.getByRole("radio", { name: /Home delivery/ })).toBeChecked();
  if (isMobile) {
    const card = page.getByTestId("deliver-to-card");
    await expect(card).toContainText(`Rahim Ahmed · ${phone}`);
    await expect(card).toContainText("House 12, Road 4, Section 10, Mirpur, Dhaka");
    await card.getByRole("button", { name: "Change" }).click();
  }
  await expect(page.getByLabel("Full name")).toHaveValue("Rahim Ahmed");
  await expect(page.getByLabel("Mobile number")).toHaveValue(phone);
  await expect(page.getByLabel("Division")).toHaveValue("dhaka");
  await expect(page.getByLabel("District")).toHaveValue("dhaka");
  await expect(areaField(page, "Upazila / Thana")).toHaveValue("Mirpur");
  await expect(page.getByLabel("Full address")).toHaveValue("House 12, Road 4, Section 10");
};

for (const provider of Object.keys(PROVIDERS) as Provider[]) {
  test(`${provider}: paid on its page, sent back its way: the order is placed and paid`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile, provider);
    await gateway("paid");
    await page.getByText("Pay", { exact: true }).click();
    await expect(page).toHaveURL(/\/order-confirmed$/);
    await expect(
      page.getByText(
        `We have received your payment of ৳3,260 through ${PROVIDERS[provider].label}.`,
      ),
    ).toBeVisible();
    await expect(page.getByText("Paid online")).toBeVisible();
    expect(await orders()).toBe(1);
  });

  for (const outcome of ["Fail", "Cancel"] as const) {
    test(`${provider}: ${outcome.toLowerCase()} on its page: back at checkout with the cart, told why, and can pay another way`, async ({
      page,
      isMobile,
    }) => {
      test.setTimeout(60_000);
      const { gateway, orders, phone } = await toGateway(page, isMobile, provider);
      // SSLCOMMERZ says which one it was; bKash answers the same after both (issue 2267).
      const told = outcome === "Fail" ? "failed" : "cancelled";
      const reason = provider === "bkash" ? undefined : told;
      await gateway("failed", undefined, reason);
      await page.getByText(outcome, { exact: true }).click();

      // Checkout again, not a dead end: the card, the cart, the shopper's details and every
      // method, with the refused one still chosen.
      await expect(page).toHaveURL(/\/checkout$/);
      const card = await failedCard(page, reason);
      await expect(page.getByText(/Hikvision/).first()).toBeVisible();
      expect(await orders()).toBe(0);
      expect(await axeViolations(page)).toEqual([]);
      const payment = page.getByRole("group", { name: "Payment Method" });
      await expect(payment.getByRole("radio")).toHaveCount(2);
      await expect(payment.getByRole("radio", { name: PROVIDERS[provider].name })).toBeChecked();

      // "Change Payment Method" goes to the payment step, by keyboard too; nothing is submitted.
      await card.getByRole("link", { name: "Change Payment Method" }).focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/checkout#step-3$/);
      await expect(page.getByRole("heading", { name: "Payment Method" })).toBeInViewport();
      // Another method: the failed payment is over, and step 3 stays under the shopper's finger.
      const top = () =>
        page
          .getByRole("heading", { name: "Payment Method" })
          .evaluate((h) => h.getBoundingClientRect().top);
      const before = await top();
      await payment.getByRole("radio", { name: /Cash on Delivery/ }).check();
      await expect(card).toHaveCount(0);
      // Not by the card's height. One line of text is allowed: at the end of the page, a shorter
      // note under the methods moves everything by that.
      expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(24);
      await expectPrefilled(page, phone, isMobile);
      await expect(page.getByLabel(/I agree to the/)).toBeChecked();
      await page.getByRole("button", { name: "Place Order" }).click();
      await expect(page).toHaveURL(/\/order-confirmed$/);
      await expect(page.getByText("Paid online")).toHaveCount(0);
    });
  }
}

// Issue 2101: the shopper failed once and tried again on the gateway's own page. "Really failed" is
// above. The payment is saved as failed when the shopper comes back.
for (const [prefix, unsure, still, safe, again, back] of [
  [
    "",
    "We could not find out yet whether your payment went through. Please do not pay again. Check again in a minute.",
    "We are still confirming your payment. This can take up to a minute. Keep this page open. Please do not pay again.",
    /Your payment is safe, but your order has not been placed yet\. Please do not pay again\. Our team will check it and contact you\./,
    "Check again",
    "Back to checkout",
  ],
  [
    "/bn",
    "আপনার পেমেন্ট হয়েছে কি না, তা আমরা এখনো জানতে পারিনি। আবার পেমেন্ট করবেন না। এক মিনিট পর আবার যাচাই করুন।",
    "আপনার পেমেন্ট এখনো নিশ্চিত করা হচ্ছে। এতে এক মিনিট পর্যন্ত লাগতে পারে। পেজটি খোলা রাখুন। আবার পেমেন্ট করবেন না।",
    /আপনার টাকা নিরাপদ আছে, তবে অর্ডারটি এখনো হয়নি। আবার পেমেন্ট করবেন না। আমাদের টিম বিষয়টি দেখে আপনার সাথে যোগাযোগ করবে।/,
    "আবার যাচাই করুন",
    "চেকআউটে ফিরে যান",
  ],
] as const) {
  test(`failed, then paid after all (${prefix || "/en"}): the order is placed`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile);
    await gateway("failed", "paid");
    await page.goto(`${prefix}/checkout/payment/return`);
    await expect(page).toHaveURL(new RegExp(`${prefix}/order-confirmed$`));
    expect(await orders()).toBe(1);
  });

  test(`failed, then no answer (${prefix || "/en"}): not sure yet, and never "failed"`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile);
    await gateway("failed", "silent");
    // The page asks for 40 seconds by itself before it shows the buttons (issue 2268).
    await page.clock.install();
    await page.goto(`${prefix}/checkout/payment/return`);
    // While it asks: plain text, and the warning only once it has stopped (issue 2270).
    await expect(page.getByText(still)).toBeVisible();
    await expect(page.getByText(unsure)).toHaveCount(0);
    await expect(page.getByRole("button", { name: again })).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
    await expect(async () => {
      await page.clock.fastForward(5000);
      await expect(page.getByRole("button", { name: again })).toBeVisible({ timeout: 500 });
    }).toPass();
    await expect(page.getByText(unsure)).toBeVisible();
    await expect(page).toHaveURL(/\/checkout\/payment\/return$/);
    await expect(page.getByText(/01700-000000/)).not.toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
    // The way back still warns about paying twice.
    await page.getByRole("button", { name: back }).click();
    await expect(page.getByText(/charged twice|দুইবার টাকা কাটা হবে/)).toBeVisible();
    expect(await orders()).toBe(0);
    await gateway("paid");
    await page.getByRole("button", { name: again }).click();
    await expect(page).toHaveURL(new RegExp(`${prefix}/order-confirmed$`));
    expect(await orders()).toBe(1);
  });

  test(`failed, then paid without an order (${prefix || "/en"}): the payment is safe`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile);
    await gateway("failed", "problem");
    await page.goto(`${prefix}/checkout/payment/return`);
    await expect(page.getByText(safe)).toBeVisible();
    expect(await orders()).toBe(0);
  });
}

test("bKash cannot say at first, then says paid: the order is placed without pressing anything (issue 2268)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile, "bkash");
  await gateway("silent");
  await page.getByText("Pay", { exact: true }).click();
  await expect(page.getByText(/Please do not pay again/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Check again" })).toHaveCount(0);
  expect(await orders()).toBe(0);
  await gateway("paid");
  await expect(page).toHaveURL(/\/order-confirmed$/, { timeout: 15_000 });
  expect(await orders()).toBe(1);
});

test("the shopper leaves while the page is still asking: it asks no more (issues 2268, 2270)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway } = await toGateway(page, isMobile);
  await gateway("failed");
  await page.getByText("Fail", { exact: true }).click();
  const card = await failedCard(page);
  // Paid again elsewhere, and the shop is on it: Place Order leads to the return page without a
  // new document, so that Back leaves it without one too. A page load would stop any page.
  await page.evaluate(() => void ((window as { stays?: true }).stays = true));
  await gateway("busy");
  await card.getByRole("button", { name: "Retry Payment" }).click();
  await expect(page).toHaveURL(/\/checkout\/payment\/return$/);
  await gateway("silent");
  await expect(page.getByText(/We are still confirming your payment/)).toBeVisible();
  // Counted in the page: the requests its own scripts send from now on.
  await page.evaluate(() => {
    const w = window as { asked?: number };
    w.asked = 0;
    const send = window.fetch;
    window.fetch = (input, init) => {
      if (init?.method === "POST") w.asked = (w.asked ?? 0) + 1;
      return send(input, init);
    };
  });
  await page.goBack();
  await expect(page).toHaveURL(/\/checkout$/);
  // At once, not when the next question (5 seconds apart) is through.
  await expect(page.getByText(/confirming your payment/)).toHaveCount(0, { timeout: 2_500 });
  expect(await page.evaluate(() => (window as { stays?: true }).stays)).toBe(true);
  await page.waitForTimeout(7000);
  expect(await page.evaluate(() => (window as { asked?: number }).asked)).toBe(0);
  await expect(page).toHaveURL(/\/checkout$/);
});

test("a newer payment was started in another tab: this page stops and leaves it alone (issue 2270)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile, "bkash");
  await gateway("silent");
  await page.getByText("Pay", { exact: true }).click();
  await expect(page.getByText(/We are still confirming your payment/)).toBeVisible();
  // The other tab cancels the first payment and starts a new one.
  const id = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await gateway("failed");
  const { cart } = (await (await page.request.get(`${MOCK}/store/carts/${id}`)).json()) as {
    cart: { payment_collection: { id: string } };
  };
  const started = await page.request.post(
    `${MOCK}/store/payment-collections/${cart.payment_collection.id}/payment-sessions`,
    { data: { provider_id: "pp_bkash_default" } },
  );
  expect(started.status()).toBe(200);
  // Even when the newer one is paid, this page does not settle it.
  await gateway("paid");
  // The next question comes after 5 seconds.
  await expect(page.getByText(/A newer payment was started for this cart/)).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText(/If money was taken, do not pay again\./)).toBeVisible();
  await expect(page.getByRole("link", { name: "View Cart" })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  expect(await orders()).toBe(0);
});

test("failed, then paid after all: checkout shows the order, and does not offer to pay again (issue 2101)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile);
  await gateway("failed", "paid");
  await page.goto("/checkout");
  await expect(page).toHaveURL(/\/order-confirmed$/);
  expect(await orders()).toBe(1);
});

test("failed, then no answer: checkout offers no new payment (issue 2101)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile);
  await gateway("failed", "silent");
  await page.goto("/checkout");
  await expect(openPayment(page)).toBeVisible();
  await expect(page.getByRole("region", { name: "Payment failed" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Place Order" })).toHaveCount(0);
  expect(await orders()).toBe(0);
});

for (const way of ["Cash on Delivery", "Card, mobile banking or net banking"]) {
  test(`checkout is open after a failed payment, and it is paid after all: Place Order with ${way} shows that order (issue 2101)`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile);
    await gateway("failed");
    await page.goto("/checkout/payment/return");
    await failedCard(page);
    await page
      .getByRole("group", { name: "Payment Method" })
      .getByRole("radio", { name: way })
      .check();
    await page.getByLabel(/I agree to the/).check();
    await gateway("failed", "paid");
    await page.getByRole("button", { name: "Place Order" }).click();
    await expect(page).toHaveURL(/\/order-confirmed$/);
    await expect(page.getByText("Paid online")).toBeVisible();
    expect(await orders()).toBe(1);
  });
}

for (const [prefix, text, terms, retry] of [
  [
    "",
    /The payment was not started, and no order was placed\..*remove the coupon in your cart/,
    /I agree to the/,
    "Retry Payment",
  ],
  [
    "/bn",
    /পেমেন্ট শুরু হয়নি, কোনো অর্ডারও হয়নি।.*কার্টে গিয়ে কুপনটি সরান/,
    /মেনে নিচ্ছি/,
    "আবার চেষ্টা করুন",
  ],
] as const) {
  test(`too many payments were started with the coupon (${prefix || "/en"}): told to wait or go on without it`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile);
    await gateway("failed");
    const id = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
    await page.request.post(`${MOCK}/store/carts/${id}/coupon`, { data: { code: "SAVE10" } });
    await page.request.post(`${MOCK}/__mock/carts/${id}/prices`, { data: { coupon_starts: true } });
    await page.goto(`${prefix}/checkout/payment/return`);
    await expect(page.getByLabel(terms)).toBeChecked();
    await page.getByRole("button", { name: retry }).click();
    // The answer is in the summary, far below the card: it comes into view (issue 2265).
    await expect(page.getByText(text)).toBeInViewport();
    await expect(page).toHaveURL(/\/checkout$/);
    expect(await orders()).toBe(0);
  });
}

test("a failed payment can be tried again with the same gateway, in বাংলা too", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders, phone } = await toGateway(page, isMobile, "bkash");
  await gateway("failed");
  await page.goto("/bn/checkout/payment/return?status=failure");
  await expect(page).toHaveURL(/\/bn\/checkout$/);
  const bn = page.getByRole("region", { name: "পেমেন্ট ব্যর্থ হয়েছে" });
  await expect(bn).toContainText(
    "আপনার কার্ট সংরক্ষিত আছে, কোনো অর্ডার করা হয়নি। আবার চেষ্টা করুন অথবা অন্য পেমেন্ট পদ্ধতি বেছে নিন।",
  );
  await expect(bn.getByRole("button", { name: "আবার চেষ্টা করুন" })).toBeVisible();
  await expect(bn.getByRole("link", { name: "পেমেন্ট পদ্ধতি পরিবর্তন করুন" })).toBeVisible();

  // "Retry Payment" pays the same way with what the shopper already gave: nothing is typed
  // again, and the agreement still holds (issue 2265).
  await page.goto("/checkout/payment/return?status=failure");
  const card = await failedCard(page);
  await expect(page.getByLabel(/I agree to the/)).toBeChecked();
  await expect(page.getByRole("radio", { name: /bKash/ })).toBeChecked();
  // Taken back, it is asked for where the shopper sees it.
  await page.getByLabel(/I agree to the/).uncheck();
  await card.getByRole("button", { name: "Retry Payment" }).click();
  await expect(page.getByText("Please accept the terms to place your order.")).toBeInViewport();
  await expect(page.getByLabel(/I agree to the/)).toBeFocused();
  await expect(page).toHaveURL(/\/checkout$/);
  await expectPrefilled(page, phone, isMobile);
  await page.getByLabel(/I agree to the/).check();
  // A second try opens a new payment; paying it places the order once.
  await card.getByRole("button", { name: "Retry Payment" }).click();
  await expect(page.getByRole("heading", { name: "Pay here" })).toBeVisible();
  await gateway("paid");
  await page.getByText("Pay", { exact: true }).click();
  await expect(page).toHaveURL(/\/order-confirmed$/);
  await expect(page.getByText("Paid online")).toBeVisible();
  expect(await orders()).toBe(1);
});

test("the failed payment is said once: a reload, a later visit and Back show a normal checkout (issue 2265)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway } = await toGateway(page, isMobile);
  await gateway("failed");
  await page.getByText("Fail", { exact: true }).click();
  const card = await failedCard(page);
  await expect(page).toHaveURL(/\/checkout$/);
  const step = page.locator('nav [aria-current="step"]:visible');
  await expect(step).toContainText("Payment");

  await page.getByRole("link", { name: "Edit cart" }).click();
  await expect(page).toHaveURL(/\/cart$/);
  await page.goBack();
  await expect(page.getByRole("button", { name: "Place Order" })).toBeVisible();
  await expect(card).toHaveCount(0);
  for (const again of [() => page.goto("/checkout"), () => page.reload()]) {
    await again();
    await expect(page.getByRole("button", { name: "Place Order" })).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(step).toContainText("Checkout");
    await expect(page.getByRole("radio", { name: PROVIDERS.sslcommerz.name })).toBeChecked();
    await expect(page.getByLabel(/I agree to the/)).not.toBeChecked();
  }
});

test("the total changes after a failed payment: Retry asks first, and a reload is a normal checkout (issue 2265)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway } = await toGateway(page, isMobile);
  await gateway("failed");
  await page.getByText("Fail", { exact: true }).click();
  const card = await failedCard(page);
  const id = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  const { cart } = (await (await page.request.get(`${MOCK}/store/carts/${id}`)).json()) as {
    cart: { items: { variant_id: string }[] };
  };
  await page.request.post(`${MOCK}/__mock/carts/${id}/prices`, {
    data: { today: { [cart.items[0]!.variant_id]: 3500 } },
  });
  await card.getByRole("button", { name: "Retry Payment" }).click();
  await expect(page.getByTestId("price-changed")).toBeVisible();
  await expect(card).toHaveCount(0);
  // Still agreed: "Order at …" needs nothing else.
  await expect(page.getByLabel(/I agree to the/)).toBeChecked();
  await expect(page).toHaveURL(/\/checkout$/);

  await page.reload();
  await expect(page.getByRole("button", { name: "Place Order" })).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(page.getByLabel(/I agree to the/)).not.toBeChecked();
});

test("another delivery choice after a failed payment: the card no longer names the old amount (issue 2267)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway } = await toGateway(page, isMobile);
  await gateway("failed");
  await page.getByText("Fail", { exact: true }).click();
  const card = await failedCard(page);
  if (isMobile) {
    await page.getByTestId("deliver-to-card").getByRole("button", { name: "Change" }).click();
  }
  // Outside Dhaka city delivery costs more, and Retry charges the new total.
  await page.getByLabel("District").selectOption("gazipur");
  await expect(card).toContainText(/Your payment \([^৳]+\) did not go through or was cancelled\./);
  await expect(card).not.toContainText("৳");
  await expect(card.getByRole("button", { name: "Retry Payment" })).toBeVisible();
  await page.getByLabel("District").selectOption("dhaka");
  await failedCard(page);
});

test("the payment needs the shop's check: told so, and not asked to pay again (issue 2267)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { orders } = await toGateway(page, isMobile);
  const id = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await page.request.post(`${MOCK}/__mock/carts/${id}/gateway`, {
    data: { state: "failed", needs_check: true },
  });
  await page.getByText("Pay", { exact: true }).click();
  const told = page.getByRole("status").filter({ hasText: "Your payment is safe" });
  await expect(told).toContainText("Our team will check it and contact you.");
  await expect(told).toContainText("Please do not pay again.");
  await expect(told).toContainText("You can also call us on");
  await expect(page).toHaveURL(/\/checkout\/payment\/return$/);
  await expect(page.getByRole("button", { name: "Retry Payment" })).toHaveCount(0);
  expect(await axeViolations(page)).toEqual([]);
  // Checkout does not offer another payment either.
  await page.goto("/bn/checkout");
  await expect(page).toHaveURL(/\/bn\/checkout\/payment\/return$/);
  await expect(page.getByRole("status").filter({ hasText: "আপনার টাকা নিরাপদ আছে" })).toContainText(
    "আবার পেমেন্ট করবেন না।",
  );
  expect(await orders()).toBe(0);
});

test("failed, then money the shop must check: the page stays, and checkout leads to it (issue 2267)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile);
  await gateway("failed", "needs_check");
  for (const from of ["/checkout", "/checkout/payment/return"]) {
    await page.goto(from);
    await expect(page).toHaveURL(/\/checkout\/payment\/return$/);
    await expect(
      page.getByRole("status").filter({ hasText: "Your payment is safe" }),
    ).toContainText("Please do not pay again.");
  }
  await expect(page.getByRole("button", { name: "Retry Payment" })).toHaveCount(0);
  // The cart page says the same, and nothing there can be changed.
  await page.goto("/cart");
  await expect(page.getByText(/Your payment is safe.*01700-000000/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Increase/ }).first()).toBeDisabled();
  // Beside the total in the summary (desktop) and in the bar at the bottom (phones).
  const toCheckout = page.locator("main a").filter({ hasText: /Checkout/ });
  await expect(toCheckout).toHaveCount(2);
  for (const link of await toCheckout.all()) {
    await expect(link).toHaveAttribute("aria-disabled", "true");
    await expect(link).not.toHaveAttribute("href");
  }
  expect(await axeViolations(page)).toEqual([]);
  await page.getByRole("link", { name: "Check again" }).click();
  await expect(page).toHaveURL(/\/checkout\/payment\/return$/);
  expect(await orders()).toBe(0);
});

test("the cart page is open when that money comes: a change shows why it is not possible (issue 2267)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway } = await toGateway(page, isMobile);
  await gateway("failed");
  await page.goto("/cart");
  const more = page.getByRole("button", { name: /^Increase/ }).first();
  await expect(more).toBeEnabled();
  const id = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await page.request.post(`${MOCK}/__mock/carts/${id}/gateway`, {
    data: { state: "failed", needs_check: true },
  });
  await more.click();
  const why = page.getByRole("alert").filter({ hasText: "Your payment is safe" });
  await expect(why).toContainText("You cannot change this cart until we have checked the payment.");
  await expect(why).toContainText("01700-000000");
  await expect(more).toBeDisabled();
  await expect(why).toBeFocused();

  // In বাংলা too, and the shopper can leave this cart as it is.
  await page.goto("/bn/cart");
  await expect(
    page.getByText(/পেমেন্টটি যাচাই না হওয়া পর্যন্ত এই কার্ট পরিবর্তন করা যাবে না।/),
  ).toBeVisible();
  await page.goto("/cart");
  await page.getByRole("button", { name: "Start a new cart" }).click();
  await expect(page.getByText("Your cart is empty")).toBeVisible();
  expect((await page.context().cookies()).some((c) => c.name === "tn_cart")).toBe(false);
});

test("the form is open when that money comes: Place Order leads to the same page (issue 2267)", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile);
  await gateway("failed");
  await page.goto("/checkout/payment/return?status=failure");
  const card = await failedCard(page);
  await gateway("failed", "needs_check");
  await card.getByRole("button", { name: "Retry Payment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Your payment is safe" })).toBeVisible();
  await expect(page).toHaveURL(/\/checkout\/payment\/return$/);
  expect(await orders()).toBe(0);
});

// Issue 1795: the shopper must not pay for something that is gone.
test("sold out before a new payment: not sent to the gateway, told to look at the cart", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile, "sslcommerz");
  await gateway("failed");
  await page.getByText("Fail", { exact: true }).click();
  const card = await failedCard(page);
  const id = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  const { cart } = (await (await page.request.get(`${MOCK}/store/carts/${id}`)).json()) as {
    cart: { items: { variant_id: string }[] };
  };
  await page.request.post(`${MOCK}/__mock/carts/${id}/sold-out`, {
    data: { variants: cart.items.map((i) => i.variant_id) },
  });
  await page.getByLabel(/I agree to the/).check();
  await card.getByRole("button", { name: "Retry Payment" }).click();
  await expect(
    page.getByText("Some items are no longer available in that quantity. Please review your cart."),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/checkout$/);
  expect(await orders()).toBe(0);
});

for (const [prefix, text] of [
  ["", "We are checking the stock for part of your order and will contact you."],
  ["/bn", "আপনার অর্ডারের কিছু পণ্যের স্টক আমরা যাচাই করছি এবং আপনার সাথে যোগাযোগ করব।"],
] as const) {
  test(`${prefix || "/"}: sold out while paying: the order is placed, and says that the stock is checked (issue 1820)`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile, "sslcommerz");
    const id = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
    const { cart } = (await (await page.request.get(`${MOCK}/store/carts/${id}`)).json()) as {
      cart: { items: { variant_id: string }[] };
    };
    await page.request.post(`${MOCK}/__mock/carts/${id}/sold-out`, {
      data: { variants: cart.items.map((i) => i.variant_id) },
    });
    await gateway("paid");
    await page.getByText("Pay", { exact: true }).click();
    await expect(page).toHaveURL(/\/order-confirmed$/);
    await page.goto(`${prefix}/order-confirmed`);
    const hero = page.getByTestId("order-hero");
    await expect(hero).toContainText(text);
    // Not also "we will call to confirm before it ships".
    await expect(hero).not.toContainText(
      /confirm your order before it ships|নিশ্চিত করতে আমাদের টিম/,
    );
    expect(await orders()).toBe(1);
  });
}

test("tablet (834): the failed card, the details and the refused method; retry pays", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "sets its own tablet viewport");
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 834, height: 1112 });
  const { gateway, orders, phone } = await toGateway(page, false, "sslcommerz");
  await gateway("failed");
  await page.getByText("Fail", { exact: true }).click();
  await expect(page).toHaveURL(/\/checkout$/);

  // The card keeps Figma's 360 px and sits in the middle, above the steps.
  const card = await failedCard(page);
  const box = (await card.boundingBox())!;
  expect(box.width).toBe(360);
  expect(Math.abs(box.x + box.width / 2 - 417)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(834);
  expect(await axeViolations(page)).toEqual([]);

  await expectPrefilled(page, phone, false);
  await expect(page.getByRole("radio", { name: PROVIDERS.sslcommerz.name })).toBeChecked();
  await page.getByLabel(/I agree to the/).check();
  await card.getByRole("button", { name: "Retry Payment" }).click();
  await expect(page.getByRole("heading", { name: "Pay here" })).toBeVisible();
  await gateway("paid");
  await page.getByText("Pay", { exact: true }).click();
  await expect(page).toHaveURL(/\/order-confirmed$/);
  expect(await orders()).toBe(1);
});

test("a switched-on gateway: choose it, pay on its page, come back, order is paid once", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile);

  // Back before the gateway confirms (or with a made-up "success" address): still no order.
  await page.goto("/checkout/payment/return?status=success&val_id=made-up");
  await expect(page.getByText(/We have not received your payment yet/)).toBeVisible({
    timeout: 20_000,
  });
  expect(await orders()).toBe(0);
  // Going back to pay another way warns first: the first payment may still have gone through.
  await page.getByRole("button", { name: "Back to checkout" }).click();
  await expect(page.getByText(/you will be charged twice/)).toBeVisible();
  await expect(page.getByRole("link", { name: "I did not pay: back to checkout" })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);

  // The gateway confirms: the order is placed and shown as paid.
  await gateway("paid");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page).toHaveURL(/\/order-confirmed$/);
  await expect(
    page.getByText("We have received your payment of ৳3,260 through SSLCOMMERZ."),
  ).toBeVisible();
  await expect(page.getByText("Paid online")).toBeVisible();
  expect(await orders()).toBe(1);

  // Refresh or back to the return page: the same order, never a second one.
  await page.goto("/checkout/payment/return");
  await expect(page).toHaveURL(/\/order-confirmed$/);
  expect(await orders()).toBe(1);
});

/** The notice on the cart and the checkout while a payment is open (issue 1887). */
const openPayment = (page: Page) =>
  page.getByRole("region", { name: "Your online payment is not confirmed yet" });

test("Place Order pressed before the scripts are ready: checkout with the way to the payment page", async ({
  page,
  browser,
  isMobile,
}) => {
  test.setTimeout(60_000);
  // The bank refused once, so checkout opens with everything filled in, the gateway chosen too.
  const { gateway } = await toGateway(page, isMobile);
  await gateway("failed");
  const plain = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
    viewport: page.viewportSize(),
  });
  const early = await plain.newPage();
  await early.goto("/checkout");
  await expect(early.getByRole("radio", { name: PROVIDERS.sslcommerz.name })).toBeChecked();
  await early.getByLabel(/I agree to the/).check();
  await early.getByRole("button", { name: "Place Order" }).click();
  await expect(early).toHaveURL(/\/checkout$/);
  await expect(
    openPayment(early).getByRole("link", { name: "I have not paid yet: continue to payment" }),
  ).toHaveAttribute("href", /^https:\/\/sandbox\.sslcommerz\.com\//);
  await plain.close();
});

test("bKash, just started and left: cart and checkout offer that payment's page, no second payment", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile, "bkash");
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  const sessions = async () => {
    const res = await page.request.get(`${MOCK}/store/carts/${cartId}`);
    const { cart } = (await res.json()) as {
      cart: {
        payment_collection: { payment_sessions: { data: { redirect_url: string } }[] };
      };
    };
    return cart.payment_collection.payment_sessions.map((s) => s.data.redirect_url);
  };
  const [link, ...more] = await sessions();
  expect(more).toEqual([]);
  for (const path of ["/checkout", "/cart"]) {
    await page.goto(path);
    await expect(
      openPayment(page).getByRole("link", { name: "I have not paid yet: continue to payment" }),
    ).toHaveAttribute("href", link!);
    await expect(page.getByRole("button", { name: "Place Order" })).toHaveCount(0);
  }
  expect(await sessions()).toEqual([link]);
  expect(await orders()).toBe(0);
  await gateway("paid");
  await page.goto("/checkout/payment/return");
  await expect(page).toHaveURL(/\/order-confirmed$/);
  expect(await orders()).toBe(1);
});

test("a payment is open: the cart is locked, and the shopper cancels it, changes the cart and pays cash", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(90_000);
  const { orders, phone } = await toGateway(page, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;

  // Checkout has no form to order a second time, only the ways on.
  await page.goto("/checkout");
  await expect(openPayment(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Place Order" })).toHaveCount(0);
  expect(await axeViolations(page)).toEqual([]);

  // Adding a product leads to the cart, which says why nothing can be changed.
  await page.goto(PRODUCT);
  const add = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? add.last() : add.first()).click();
  await page.waitForURL((u) => u.pathname === "/cart");
  const notice = openPayment(page);
  await expect(notice).toBeFocused();
  await expect(
    notice.getByRole("link", { name: "I have not paid yet: continue to payment" }),
  ).toHaveAttribute("href", /^https:\/\/sandbox\.sslcommerz\.com\//);
  const line = page.getByTestId("cart-line");
  await expect(line).toHaveCount(1);
  await expect(line.getByRole("button", { name: "Increase quantity" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Clear Cart" })).toBeDisabled();
  await expect(page.locator('a[href="/checkout"]')).toHaveCount(0);
  expect(await axeViolations(page)).toEqual([]);

  // In বাংলা too.
  await page.goto("/bn/cart");
  await expect(
    page.getByRole("region", { name: "আপনার অনলাইন পেমেন্ট এখনো নিশ্চিত হয়নি" }),
  ).toBeVisible();
  // The long Bangla buttons fit the narrowest phones too.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const button = page.getByRole("link", { name: "আমি এখনো পেমেন্ট করিনি, পেমেন্ট পেজে যান" });
  expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.setViewportSize(size);

  await page.goto("/cart");
  await notice.getByRole("button", { name: "Cancel payment and change the cart" }).click();
  await expect(notice).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: /The payment is cancelled\./ }),
  ).toBeFocused();
  // Said once: the address does not keep it for a reload or a bookmark.
  await expect(page).toHaveURL(/\/cart$/);
  // The number changes at once; leaving before the shop has saved it would open checkout with the
  // old total, and the order would rightly stop with "Prices have changed".
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/cart",
  );
  await line.getByRole("button", { name: "Increase quantity" }).click();
  await expect(line.getByRole("spinbutton")).toHaveAttribute("aria-valuenow", "2");
  expect(await (await saved).finished()).toBeNull();

  // The same cart, with what was typed before, goes on to cash on delivery.
  await page.goto("/checkout");
  expect((await page.context().cookies()).find((c) => c.name === "tn_cart")!.value).toBe(cartId);
  await expectPrefilled(page, phone, isMobile);
  await page.getByRole("radio", { name: /Cash on Delivery/ }).check();
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Place Order" }).click();
  await expect(page).toHaveURL(/\/order-confirmed$/);
  await expect(page.getByText("Paid online")).toHaveCount(0);
  expect(await orders()).toBe(1);
});

test("cancelled, but the shop received money: says that it is safe, and the cart is free", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway } = await toGateway(page, isMobile);
  await gateway("other_amount");
  await page.goto("/cart");
  await openPayment(page)
    .getByRole("button", { name: "Cancel payment and change the cart" })
    .click();
  const told = page.getByRole("alert").filter({ hasText: "Your money is safe" });
  await expect(told).toBeFocused();
  await expect(told).toContainText("You can also call us on");
  await expect(page).toHaveURL(/\/cart$/);
  const line = page.getByTestId("cart-line");
  await line.getByRole("button", { name: "Increase quantity" }).click();
  await expect(line.getByRole("spinbutton")).toHaveAttribute("aria-valuenow", "2");
});

test("signing in while a payment is open: signed in, the cart stays as it is, the paid order is confirmed", async ({
  page,
  request,
  isMobile,
}) => {
  test.setTimeout(90_000);
  const { gateway, orders, phone } = await toGateway(page, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await newCustomer(request, phone);
  await signIn(page, phone, "/account/orders");
  await expect(page.getByText("No orders yet")).toBeVisible();

  expect((await page.context().cookies()).find((c) => c.name === "tn_cart")!.value).toBe(cartId);
  await page.goto("/cart");
  await expect(openPayment(page)).toBeVisible();
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
  // Still a guest's cart: it answers without a session.
  expect((await request.get(`${MOCK}/store/carts/${cartId}`)).status()).toBe(200);

  await gateway("paid");
  await page.goto("/checkout/payment/return");
  await expect(page).toHaveURL(/\/order-confirmed$/);
  await expect(page.getByText("Paid online")).toBeVisible();
  expect(await orders()).toBe(1);
});

test("signing in after the payment failed: the cart becomes the customer's", async ({
  page,
  request,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, phone } = await toGateway(page, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await gateway("failed");
  await newCustomer(request, phone);
  await signIn(page, phone, "/account/orders");
  // Theirs alone now, and in this browser as before.
  expect((await request.get(`${MOCK}/store/carts/${cartId}`)).status()).toBe(409);
  await page.goto("/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
});

test("paid in another tab, then cancelled in the shop: the paid order, and the page says why", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile);
  await page.goto("/cart");
  await gateway("paid");
  await page.getByRole("button", { name: "Cancel payment and change the cart" }).click();
  await expect(page).toHaveURL(/\/order-confirmed\?payment=late$/);
  await expect(
    page.getByText(/Your payment had already gone through before you cancelled it/),
  ).toContainText("01700-000000");
  await expect(page.getByText("Paid online")).toBeVisible();
  expect(await orders()).toBe(1);
});

test("the gateway does not say whether it was paid: nothing changes, and a new cart is offered", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile);
  const cart = async () =>
    (await page.context().cookies()).find((c) => c.name === "tn_cart")?.value ?? null;
  const held = await cart();
  await page.goto("/cart");
  await gateway("silent");
  await page.getByRole("button", { name: "Cancel payment and change the cart" }).click();
  await expect(
    page.getByText(/We could not find out whether your payment went through/),
  ).toBeVisible();
  await expect(page.getByText(/You can also call us on 01700-000000\./)).toBeVisible();
  expect(await cart()).toBe(held);
  expect(await axeViolations(page)).toEqual([]);
  await page.getByRole("button", { name: "Start a new cart" }).click();
  await expect(page.getByText("Your cart is empty")).toBeVisible();
  expect(await cart()).toBeNull();
  expect(await orders()).toBe(0);
});

// The cart is still held by its payment, so a link to it is not enough: the cancel frees it.
for (const [base, text, cancel, cancelled] of [
  [
    "",
    /No money was taken, and no order was placed\./,
    "Cancel payment and change the cart",
    "The payment is cancelled. You can change your cart again. If the payment page is still open, do not pay there.",
  ],
  [
    "/bn",
    /কোনো টাকা কাটা হয়নি, কোনো অর্ডারও হয়নি।/,
    "পেমেন্ট বাতিল করে কার্ট পরিবর্তন করুন",
    "পেমেন্টটি বাতিল হয়েছে। এখন আবার কার্ট পরিবর্তন করতে পারেন। পেমেন্ট পেজটি এখনো খোলা থাকলে সেখানে পেমেন্ট করবেন না।",
  ],
] as const) {
  test(`sold out before the money was taken (${base || "/en"}): said so, and the cart can be changed`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile);
    await gateway("sold_out");
    await page.goto(`${base}/checkout/payment/return`);
    await expect(page.getByText(text)).toBeVisible();
    await expect(page.getByText(/Your payment is safe|আপনার টাকা নিরাপদ/)).toHaveCount(0);
    await page.getByRole("button", { name: cancel }).click();
    await expect(page.getByText(cancelled)).toBeVisible();
    const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
    expect((await mockCart(page, cartId)).payment_collection?.payment_sessions ?? []).toEqual([]);
    expect(await orders()).toBe(0);
  });
}

// Word for word: the money is safe, staff will call, do not pay again, and the shop's phone.
// Also when staff placed the order by hand: no refund is recorded then, so this is the way out.
for (const [prefix, safe, call, again, view, fresh, empty] of [
  [
    "",
    "Your payment is safe, but your order has not been placed yet. Please do not pay again. Our team will check it and contact you. You can also call us on 01700-000000.",
    /You can also call us on 01700-000000\./,
    "Check again",
    "View Cart",
    "Start a new cart",
    "Your cart is empty",
  ],
  [
    "/bn",
    "আপনার টাকা নিরাপদ আছে, তবে অর্ডারটি এখনো হয়নি। আবার পেমেন্ট করবেন না। আমাদের টিম বিষয়টি দেখে আপনার সাথে যোগাযোগ করবে। চাইলে আমাদের কল করুন: 01700-000000",
    /চাইলে আমাদের কল করুন/,
    "আবার যাচাই করুন",
    "কার্ট দেখুন",
    "নতুন কার্ট শুরু করুন",
    "আপনার কার্ট খালি",
  ],
] as const) {
  test(`the order cannot be placed after paying: told so, the phone, and a new cart ${prefix || "/en"}`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile);
    await gateway("problem");
    const held = async () => {
      const { payment_collection } = await mockCart(page, cartId);
      return payment_collection.payment_sessions;
    };
    const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
    const before = await held();
    await page.goto(`${prefix}/checkout/payment/return`);
    await expect(page.getByText(safe)).toBeVisible();
    await expect(page.getByText(call)).toBeVisible();
    await expect(page.getByRole("button", { name: again })).toBeVisible();
    await expect(page.getByRole("link", { name: /Back to checkout/ })).toHaveCount(0);
    expect(await orders()).toBe(0);
    // Nobody stays with a cart that cannot be changed: staff have the payment, a new cart is free.
    await expect(page.getByRole("link", { name: view })).toBeVisible();
    await page.getByRole("button", { name: fresh }).click();
    await expect(page.getByText(empty)).toBeVisible();
    expect((await page.context().cookies()).some((c) => c.name === "tn_cart")).toBe(false);
    // The payment is left as it was, on the cart this browser no longer has.
    expect(before).toHaveLength(1);
    expect(await held()).toEqual(before);
    expect(await orders()).toBe(0);
  });
}

test("back more than 24 hours after the order: to order tracking, with an empty cart", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile);
  // The gateway told the shop; the shopper never came back that day.
  await gateway("paid");
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await page.request.post(`${MOCK}/store/carts/${cartId}/complete`);
  expect(await orders()).toBe(1);
  await gateway("yesterday");
  await page.goto("/bn/checkout/payment/return");
  await expect(page).toHaveURL(/\/bn\/track-order$/);
  expect((await page.context().cookies()).some((c) => c.name === "tn_cart")).toBe(false);
  expect(await orders()).toBe(1);
});

// The two answers the shopper can get besides "failed" (its own test above), in বাংলা (issue 515).
// "Received" is in the test of the ended session below.
test.describe("/bn: the payment is not settled yet", () => {
  test("waiting: no order, check again, and a warning before going back", async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile);
    await page.goto("/bn/checkout/payment/return?status=success");
    await expect(page.getByRole("heading", { name: "পেমেন্ট নিশ্চিত করা হচ্ছে" })).toBeVisible();
    // While the shop is still asking (three times, 3 seconds apart).
    await expect(
      page.getByText("আপনার পেমেন্ট নিশ্চিত করা হচ্ছে। একটু অপেক্ষা করুন, পেজটি খোলা রাখুন।"),
    ).toBeVisible();
    await expect(page.getByText(/আমরা এখনো আপনার পেমেন্ট পাইনি।/)).toBeVisible({ timeout: 20_000 });
    expect(await orders()).toBe(0);
    await page.getByRole("button", { name: "চেকআউটে ফিরে যান" }).click();
    await expect(page.getByText(/নইলে দুইবার টাকা কাটা হবে।/)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "আমি পেমেন্ট করিনি, চেকআউটে ফিরে যান" }),
    ).toHaveAttribute("href", "/bn/checkout");
    expect(await axeViolations(page)).toEqual([]);

    await gateway("paid");
    await page.getByRole("button", { name: "আবার যাচাই করুন" }).click();
    await expect(page).toHaveURL(/\/bn\/order-confirmed$/);
    expect(await orders()).toBe(1);
  });

  test("paid, but the order could not be placed: the money is safe, with the phone number", async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const { gateway, orders } = await toGateway(page, isMobile);
    await gateway("problem");
    await page.goto("/bn/checkout/payment/return");
    await expect(
      page.getByText(
        "আপনার টাকা নিরাপদ আছে, তবে অর্ডারটি এখনো হয়নি। আবার পেমেন্ট করবেন না। আমাদের টিম বিষয়টি দেখে আপনার সাথে যোগাযোগ করবে। চাইলে আমাদের কল করুন: 01700-000000",
      ),
    ).toBeVisible();
    await expect(page.getByText(/চাইলে আমাদের কল করুন: 01700-000000/)).toBeVisible();
    await expect(page.getByRole("button", { name: "আবার যাচাই করুন" })).toBeVisible();
    await expect(page.getByRole("link", { name: /চেকআউটে ফিরে যান/ })).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
    expect(await orders()).toBe(0);
  });
});

test("the session ended after paying: the shopper is told, and goes on with an empty cart", async ({
  page,
  request,
  isMobile,
}) => {
  test.setTimeout(90_000);
  const cart = async () =>
    (await page.context().cookies()).find((c) => c.name === "tn_cart")?.value ?? null;
  const { gateway } = await toGateway(page, isMobile);
  // The cart is a customer's, and this browser has no session (any more).
  const token = await newCustomer(
    request,
    `018${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
  );
  const paid = await cart();
  // Nobody can take over a cart while its payment is open (issue 1887), so not at that moment.
  await gateway("failed");
  const taken = await request.post(`${MOCK}/store/carts/${paid}/customer`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(taken.ok()).toBe(true);

  // Paid, but no order: adding a product leads to the message, not to a second cart.
  await gateway("problem");
  await page.goto(PRODUCT);
  const add = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? add.last() : add.first()).click();
  await page.waitForURL((u) => u.pathname === "/checkout/payment/return");
  await expect(
    page.getByText(/Your payment is safe, but your order has not been placed yet/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Check again" })).toBeVisible();
  expect(await cart()).toBe(paid);

  // Paid, and the order is its customer's: the browser lets go of the cart once this is shown.
  await gateway("received");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByText(/The payment for this cart was received/)).toBeVisible();
  await expect.poll(cart).toBeNull();

  // The same message in বাংলা (issue 515).
  const cartBack = () =>
    page.context().addCookies([{ name: "tn_cart", value: paid!, url: new URL(page.url()).origin }]);
  await cartBack();
  await page.goto("/bn/checkout/payment/return");
  await expect(page.getByRole("heading", { name: "পেমেন্ট পাওয়া গেছে" })).toBeVisible();
  await expect(page.getByText(/এই কার্টের পেমেন্ট পাওয়া গেছে এবং অর্ডার করা হয়েছে।/)).toBeVisible();
  await expect(page.getByRole("link", { name: "কার্ট দেখুন" })).toBeVisible();
  await expect.poll(cart).toBeNull();

  // Back to the first case, and on with a new cart by choice.
  await gateway("problem");
  await cartBack();
  await page.goto("/checkout/payment/return");
  await page.getByRole("button", { name: "View Cart" }).click();
  await page.waitForURL((u) => u.pathname === "/cart");
  await expect(page.getByText("Your cart is empty")).toBeVisible();
  expect(await cart()).toBeNull();
});

test("checking a payment that is being confirmed waits for it, no second payment", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const { gateway, orders } = await toGateway(page, isMobile);
  // The gateway's notification is completing the cart at this moment.
  await gateway("busy");
  await page.goto("/checkout");
  await expect(page).toHaveURL(/\/checkout\/payment\/return$/);
  await expect(page.getByText(/We have not received your payment yet/)).toBeVisible({
    timeout: 20_000,
  });
  expect(await orders()).toBe(0);
  await gateway("paid");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page).toHaveURL(/\/order-confirmed$/);
  await expect(page.getByText("Paid online")).toBeVisible();
  expect(await orders()).toBe(1);
});

test("a switched-on gateway changes nothing until the shopper chooses it", async ({
  page,
  isMobile,
}) => {
  await addFromProductPage(page, PRODUCT, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, { data: { state: "unpaid" } });
  await page.goto("/checkout/payment/return");
  // No payment was started for this cart, so there is nothing to confirm and nothing is placed.
  await expect(page.getByText("There is no payment to confirm here.")).toBeVisible();
  await page.goto("/checkout");
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await expect(page.getByRole("radio", { name: /Cash on Delivery/ })).toBeChecked();
});
