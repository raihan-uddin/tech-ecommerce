import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage, axeViolations, newCustomer, signIn, typeArea } from "./helpers.ts";

// The price counts that applies when the order is placed, and the shopper confirms a change first
// (issue 1814), on the mock Store API (E2E_MOCK=1). Staff change a price for this test's cart only
// (POST /__mock/carts/:id/prices). Product: i=2 Hikvision IPC2102-4MP, ৳3,200; delivery inside
// Dhaka ৳60.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";
const TITLE = /Hikvision IPC2102-4MP/;
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

type Prices = {
  today?: Record<string, number>;
  later?: Record<string, number>;
  not_sold?: string[];
  down?: boolean;
  coupon_ends?: "check" | "address" | "order";
  delivery_off?: number;
  coupon_starts?: boolean;
};
type PlacedOrder = { total: number; item_total: number };

const LABELS = {
  en: {
    add: "Add to Cart",
    name: "Full name",
    phone: "Mobile number",
    area: "Upazila / Thana",
    place: "Place Order",
    confirmed: /Your order is placed/,
  },
  bn: {
    add: "কার্টে যোগ করুন",
    name: "পুরো নাম",
    phone: "মোবাইল নম্বর",
    area: "উপজেলা / থানা",
    place: "অর্ডার করুন",
    confirmed: /আপনার অর্ডারটি গ্রহণ করা হয়েছে/,
  },
};

/** A cart with the product and the filled-in form on /checkout; helpers for this cart. */
async function filledCheckout(
  page: Page,
  isMobile: boolean,
  locale: "en" | "bn" = "en",
  coupon?: string,
) {
  const l = LABELS[locale];
  const prefix = locale === "bn" ? "/bn" : "";
  await addFromProductPage(page, `${prefix}${PRODUCT}`, isMobile, l.add);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  const { cart } = (await (await page.request.get(`${MOCK}/store/carts/${cartId}`)).json()) as {
    cart: { items: { variant_id: string }[] };
  };
  const variant = cart.items[0]!.variant_id;
  if (coupon) {
    await page.request.post(`${MOCK}/store/carts/${cartId}/coupon`, { data: { code: coupon } });
  }
  const phone = newPhone();
  await page.goto(`${prefix}/checkout`);
  await page.getByLabel(l.name).fill("Rahim Ahmed");
  await page.getByLabel(l.phone).fill(phone);
  await page.locator("[name='address.division']").selectOption("dhaka");
  await page.locator("[name='address.district']").selectOption("dhaka");
  await typeArea(page, l.area, "Mirpur");
  await page.locator("[name='address.line']").fill("House 12, Road 4, Section 10");
  await page.locator("input[name='terms']").check();
  return {
    variant,
    phone,
    prices: (data: Prices) => page.request.post(`${MOCK}/__mock/carts/${cartId}/prices`, { data }),
    gateway: (state: string) =>
      page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, { data: { state } }),
    /** Cash without a fee, and the card gateway with this one. */
    fee: (percent: number) =>
      page.request.post(`${MOCK}/__mock/carts/${cartId}/payment-rules`, {
        data: {
          methods: [
            { code: "cod", name: { en: "Cash on Delivery", bn: "" }, fee_percent: 0 },
            {
              code: "sslcommerz",
              name: { en: "Card, mobile banking or net banking", bn: "" },
              fee_percent: percent,
            },
          ].map((m) => ({ min_order: null, max_order: null, districts: [], ...m })),
        },
      }),
    orders: async () =>
      (
        (await (await page.request.get(`${MOCK}/__mock/orders?phone=${phone}`)).json()) as {
          orders: PlacedOrder[];
        }
      ).orders,
    place: () => page.getByRole("button", { name: l.place, exact: true }).click(),
  };
}

const notice = (page: Page) => page.getByTestId("price-changed");
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );

test("phones: the server's refusal comes into view, above the sticky bar (issue 2265)", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "the sticky bar is on phones only");
  const c = await filledCheckout(page, isMobile, "en", "SAVE10");
  await c.gateway("unpaid");
  await c.prices({ coupon_starts: true });
  await page.reload();
  await page.getByRole("radio", { name: /Card, mobile banking/ }).check();
  await page.locator("input[name='terms']").check();
  await expect(page.getByRole("region", { name: "Payment failed" })).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await c.place();
  const refusal = page.getByRole("alert").filter({ hasText: "The payment was not started" });
  await expect(refusal).toBeInViewport({ ratio: 1 });
  const bar = (await page.locator("[data-checkout-sticky]").boundingBox())!;
  const box = (await refusal.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
  expect(await c.orders()).toHaveLength(0);
});

test("no price changed: the order goes through without a question", async ({ page, isMobile }) => {
  const c = await filledCheckout(page, isMobile);
  await c.place();
  await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([{ item_total: 3200, total: 3260 }]);
});

test("price up: old and new price and the new total, one confirmation, then today's price", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile);
  await c.prices({ today: { [c.variant]: 3500 } });
  await c.place();
  const n = notice(page);
  await expect(n.getByRole("heading", { name: "Prices have changed" })).toBeVisible();
  await expect(n).toBeFocused();
  await expect(n).toBeInViewport();
  const line = n.getByRole("listitem").filter({ hasText: TITLE });
  await expect(line).toContainText("was ৳3,200, now ৳3,500");
  await expect(n.getByRole("listitem").last()).toContainText("was ৳3,260, now ৳3,560");
  await expect(n.getByRole("link", { name: "Back to cart" })).toHaveAttribute("href", "/cart");
  // The summary shows today's amounts too, and nothing typed is lost.
  await expect(page.locator("dl").filter({ hasText: "Total payable" })).toContainText("৳3,560");
  await expect(page.getByLabel("Full name")).toHaveValue("Rahim Ahmed");
  expect(await c.orders()).toEqual([]);
  await noSideScroll(page);
  expect(await axeViolations(page)).toEqual([]);

  await n.getByRole("button", { name: "Order at ৳3,560" }).click();
  await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([{ item_total: 3500, total: 3560 }]);
});

test("price down, in Bangla: good news, one confirmation", async ({ page, isMobile }) => {
  const c = await filledCheckout(page, isMobile, "bn");
  await c.prices({ today: { [c.variant]: 2900 } });
  await c.place();
  const n = notice(page);
  await expect(n.getByRole("heading", { name: "সুখবর: দাম এখন কম" })).toBeVisible();
  await expect(n.getByRole("listitem").first()).toContainText("আগে ৳3,200, এখন ৳2,900");
  await expect(n.getByRole("link", { name: "কার্টে ফিরে যান" })).toHaveAttribute("href", "/bn/cart");
  await noSideScroll(page);
  await n.getByRole("button", { name: "৳2,960-এ অর্ডার করুন" }).click();
  await expect(page.getByRole("heading", { name: LABELS.bn.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([{ total: 2960 }]);
});

test("a lower price, then a payment method with a fee: no good news while the total is higher", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile);
  await c.gateway("unpaid");
  await c.fee(2);
  await page.reload();
  // The page's own reload keeps what was typed, not the terms (issue 2106).
  await expect(page.getByLabel("Full address")).toHaveValue("House 12, Road 4, Section 10");
  await page.locator("input[name='terms']").check();
  await c.prices({ today: { [c.variant]: 3190 } });
  await c.place();
  const title = notice(page).getByRole("heading");
  await expect(title).toHaveText("Good news: the price is now lower");
  // 3,190 + 60 + 2% is more than the 3,260 shown first.
  await page.getByRole("radio", { name: /Card, mobile banking or net banking/ }).check();
  await expect(title).toHaveText("Prices have changed");
  await page.getByRole("radio", { name: /Cash on Delivery/ }).check();
  await expect(title).toHaveText("Good news: the price is now lower");
});

test("the price changes again before the confirmation, and again while the order is placed", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile);
  await c.prices({ today: { [c.variant]: 3500 } });
  await c.place();
  await expect(notice(page)).toContainText("was ৳3,200, now ৳3,500");
  await c.prices({ today: { [c.variant]: 3600 } });
  await notice(page).getByRole("button", { name: "Order at ৳3,560" }).click();
  await expect(notice(page)).toContainText("was ৳3,500, now ৳3,600");
  // Right after the check of the next submit: refused when the payment starts, asked once more.
  await c.prices({ later: { [c.variant]: 3700 } });
  await notice(page).getByRole("button", { name: "Order at ৳3,660" }).click();
  await expect(notice(page)).toContainText("was ৳3,600, now ৳3,700");
  expect(await c.orders()).toEqual([]);
  await notice(page).getByRole("button", { name: "Order at ৳3,760" }).click();
  await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([{ total: 3760 }]);
});

for (const when of ["check", "address", "order"] as const) {
  test(`the coupon is over at the ${when} step, cash on delivery: the new total is confirmed first`, async ({
    page,
    isMobile,
  }) => {
    const c = await filledCheckout(page, isMobile, "en", "SAVE10");
    await expect(page.locator("dl").filter({ hasText: "Total payable" })).toContainText("৳2,940");
    await c.prices({ coupon_ends: when });
    await c.place();
    const n = notice(page);
    await expect(n.getByRole("listitem").last()).toContainText("was ৳2,940, now ৳3,260");
    // Dropped at the address step, the backend does not name it.
    if (when !== "address") await expect(n).toContainText("SAVE10");
    expect(await c.orders()).toEqual([]);
    await n.getByRole("button", { name: "Order at ৳3,260" }).click();
    await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
    expect(await c.orders()).toMatchObject([{ item_total: 3200, total: 3260 }]);
  });
}

test("the coupon's last use goes to somebody else, store pickup, in Bangla: asked first", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile, "bn", "SAVE10");
  await page.locator("input[name='method']:not([value='delivery'])").first().check();
  await expect(page.locator("dl").filter({ hasText: "৳2,880" }).first()).toBeVisible();
  await c.prices({ coupon_ends: "order" });
  await c.place();
  const n = notice(page);
  await expect(n).toContainText("কুপন SAVE10 এই অর্ডারে আর প্রযোজ্য নয়।");
  expect(await c.orders()).toEqual([]);
  await noSideScroll(page);
  await n.getByRole("button", { name: "৳3,200-এ অর্ডার করুন" }).click();
  await expect(page.getByRole("heading", { name: LABELS.bn.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([{ item_total: 3200, total: 3200 }]);
});

test("the coupon's last use is gone, pressed three times in a row: one question, no order", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile, "en", "SAVE10");
  await expect(page.locator("dl").filter({ hasText: "Total payable" })).toContainText("৳2,940");
  await c.prices({ coupon_ends: "order" });
  await page
    .getByRole("button", { name: LABELS.en.place, exact: true })
    .evaluate((b: HTMLButtonElement) => [1, 2, 3].forEach(() => b.click()));
  await expect(notice(page)).toContainText("was ৳2,940, now ৳3,260");
  await page.waitForLoadState("networkidle");
  await expect(notice(page)).toContainText("was ৳2,940, now ৳3,260");
  expect(await c.orders()).toEqual([]);
});

const totalOf = (page: Page) => page.locator("dl").filter({ hasText: "Total payable" });

for (const [off, charge] of [
  [100, 0],
  [50, 30],
] as const) {
  test(`an automatic promotion takes ${off}% off delivery: one notice, then the order`, async ({
    page,
    isMobile,
  }) => {
    const c = await filledCheckout(page, isMobile);
    await c.prices({ delivery_off: off });
    await c.place();
    const n = notice(page);
    await expect(n).toContainText(`was ৳60, now ৳${charge}`);
    // The option and the summary show the charge the cart has.
    await expect(totalOf(page)).toContainText(`৳${(3200 + charge).toLocaleString("en")}`);
    await expect(page.locator("label").filter({ hasText: "Home Delivery" })).toContainText(
      charge ? `৳${charge}` : "FREE",
    );
    await n.getByRole("button", { name: `Order at ৳3,2${charge || "00"}` }).click();
    await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
    expect(await c.orders()).toMatchObject([{ total: 3200 + charge }]);
  });
}

test("a delivery promotion: another option asks once, back to the first asks nothing", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile);
  await c.prices({ delivery_off: 50 });
  await c.place();
  await expect(notice(page)).toContainText("was ৳60, now ৳30");
  await page.locator("[name='address.division']").selectOption("chattogram");
  await page.locator("[name='address.district']").selectOption("chattogram");
  await typeArea(page, "Upazila / Thana", "Test Area");
  await notice(page)
    .getByRole("button", { name: /Order at/ })
    .click();
  await expect(notice(page)).toContainText("was ৳120, now ৳60");
  await page.locator("[name='address.division']").selectOption("dhaka");
  await page.locator("[name='address.district']").selectOption("dhaka");
  await typeArea(page, "Upazila / Thana", "Mirpur");
  await expect(totalOf(page)).toContainText("৳3,230");
  await notice(page).getByRole("button", { name: "Order at ৳3,230" }).click();
  await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([{ total: 3230 }]);
});

test("a delivery promotion known to the cart is on the page at once; its end is asked once", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile);
  await c.prices({ delivery_off: 100 });
  await c.place();
  await expect(notice(page)).toContainText("was ৳60, now ৳0");
  await c.prices({ delivery_off: 0 });
  await notice(page).getByRole("button", { name: "Order at ৳3,200" }).click();
  await expect(notice(page)).toContainText("was ৳0, now ৳60");
  expect(await c.orders()).toEqual([]);
  await notice(page).getByRole("button", { name: "Order at ৳3,260" }).click();
  await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([{ total: 3260 }]);
});

test("phones: a price question leaves the address fields open, with what was typed", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "only phones fold the address");
  const c = await filledCheckout(page, isMobile);
  const line = page.locator("[name='address.line']");
  // Each question loads the page's amounts again, now from a cart that has the address.
  for (const [price, total] of [
    [3500, "৳3,560"],
    [3600, "৳3,660"],
  ] as const) {
    await c.prices({ today: { [c.variant]: price } });
    if (price === 3500) await c.place();
    else
      await notice(page)
        .getByRole("button", { name: /Order at/ })
        .click();
    await expect(notice(page).getByRole("button", { name: `Order at ${total}` })).toBeVisible();
    await expect(page.getByTestId("deliver-to-card")).toHaveCount(0);
    await expect(line).toBeVisible();
    await expect(page.getByLabel("Full name")).toHaveValue("Rahim Ahmed");
    await noSideScroll(page);
  }
  await line.fill("House 99, Road 4, Section 10");
  await notice(page).getByRole("button", { name: "Order at ৳3,660" }).click();
  await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([
    { total: 3660, shipping_address: { address_1: "House 99, Road 4, Section 10" } },
  ]);
});

test("another tab still shows the old price: it is asked too", async ({ page, isMobile }) => {
  const c = await filledCheckout(page, isMobile);
  // The other tab orders nothing, but its check puts today's price on the shared cart.
  await c.prices({ today: { [c.variant]: 3500 } });
  const cartId = (await page.context().cookies()).find((x) => x.name === "tn_cart")!.value;
  await page.request.post(`${MOCK}/store/carts/${cartId}/prices`, { data: {} });
  await c.place();
  await expect(notice(page)).toContainText("was ৳3,200, now ৳3,500");
  expect(await c.orders()).toEqual([]);
});

test("a page from before the release does not say what it showed: asked once, no loop", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile);
  const forget = () =>
    page.locator("input[name='seen']").evaluate((e: HTMLInputElement) => (e.name = "x"));
  await forget();
  await c.prices({ today: { [c.variant]: 3500 } });
  await c.place();
  await expect(notice(page)).toContainText("was ৳3,200, now ৳3,500");
  await notice(page).getByRole("button", { name: "Order at ৳3,560" }).click();
  await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([{ total: 3560 }]);
});

test("online payment starts only after the confirmation, for the confirmed total", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile);
  await c.gateway("unpaid");
  await page.reload();
  // The page's own reload keeps what was typed, not the terms (issue 2106).
  await expect(page.getByLabel("Full address")).toHaveValue("House 12, Road 4, Section 10");
  await page.locator("input[name='terms']").check();
  await page.getByRole("radio", { name: /Card, mobile banking or net banking/ }).check();
  let opened = 0;
  await page.route("https://sandbox.sslcommerz.com/**", (route) => {
    opened++;
    return route.fulfill({ contentType: "text/html", body: "<h1>Gateway</h1>" });
  });
  await c.prices({ today: { [c.variant]: 3500 } });
  await c.place();
  await expect(notice(page)).toContainText("was ৳3,260, now ৳3,560");
  expect(opened).toBe(0);
  await notice(page).getByRole("button", { name: "Order at ৳3,560" }).click();
  await expect(page.getByRole("heading", { name: "Gateway" })).toBeVisible();

  // Paid what the gateway asked for, whatever the price does meanwhile.
  await c.prices({ today: { [c.variant]: 9900 } });
  await c.gateway("paid");
  await page.goto("/checkout/payment/return");
  await expect(page.getByRole("heading", { name: LABELS.en.confirmed })).toBeVisible();
  expect(await c.orders()).toMatchObject([{ total: 3560 }]);
});

test("a product that is not sold any more is named; a failed check places no order", async ({
  page,
  isMobile,
}) => {
  const c = await filledCheckout(page, isMobile);
  await c.prices({ not_sold: [c.variant] });
  await c.place();
  await expect(page.getByRole("alert").filter({ hasText: "Not sold at the moment" })).toContainText(
    TITLE,
  );
  await c.prices({ not_sold: [], down: true });
  await c.place();
  await expect(page.getByText("We could not place your order. Please try again")).toBeVisible();
  expect(await c.orders()).toEqual([]);
});

test.describe("without JavaScript", () => {
  for (const locale of ["en", "bn"] as const) {
    test(`${locale}: the change is shown, what was typed stays, one more press orders`, async ({
      page,
      browser,
      request,
    }) => {
      const phone = newPhone();
      const token = await newCustomer(request, phone);
      const headers = { authorization: `Bearer ${token}` };
      await request.post(`${MOCK}/store/customers/me/addresses`, {
        headers,
        data: {
          first_name: "Karim Ahmed",
          phone,
          address_1: "House 5",
          address_2: "Mirpur",
          city: "Dhaka",
          province: "Dhaka",
          country_code: "bd",
          is_default_shipping: true,
        },
      });
      await signIn(page, phone, "/account");
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width: 390, height: 844 },
        baseURL: process.env.E2E_BASE_URL!,
        storageState: await page.context().storageState(),
      });
      const plain = await context.newPage();
      const l = LABELS[locale];
      const prefix = locale === "bn" ? "/bn" : "";
      await plain.goto(`${prefix}${PRODUCT}`);
      await plain.getByRole("button", { name: l.add, exact: true }).last().click();
      const cartId = (await context.cookies()).find((c) => c.name === "tn_cart")!.value;
      const { cart } = (await (
        await request.get(`${MOCK}/store/carts/${cartId}`, { headers })
      ).json()) as {
        cart: { items: { variant_id: string }[] };
      };
      await plain.goto(`${prefix}/checkout`);
      await plain.locator("input[name='terms']").check();
      await request.post(`${MOCK}/__mock/carts/${cartId}/prices`, {
        data: { today: { [cart.items[0]!.variant_id]: 3500 } },
      });
      await plain
        .getByRole("button", { name: l.place, exact: true })
        .filter({ visible: true })
        .click();

      const n = notice(plain);
      await expect(n).toBeVisible();
      await expect(n).toContainText("৳3,500");
      await expect(n).toContainText("৳3,560");
      await expect(plain.getByLabel(l.name)).toHaveValue("Karim Ahmed");
      await expect(plain.locator("input[name='terms']")).toBeChecked();
      expect(await (await request.get(`${MOCK}/__mock/orders?phone=${phone}`)).json()).toEqual({
        orders: [],
      });
      await n.getByRole("button").click();
      await expect(plain.getByRole("heading", { name: l.confirmed })).toBeVisible();
      const placed = (await (await request.get(`${MOCK}/__mock/orders?phone=${phone}`)).json()) as {
        orders: PlacedOrder[];
      };
      expect(placed.orders).toMatchObject([{ total: 3560 }]);
      await context.close();
    });
  }
});
