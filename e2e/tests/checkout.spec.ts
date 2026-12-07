import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addFromProductPage, holdScripts, newCustomer, signIn } from "./helpers.ts";

// Checkout + confirmation (#204-#209, #233) on the mock Store API (E2E_MOCK=1): delivery inside
// Dhaka, outside Dhaka and store pickup, EN and BN, desktop and mobile. Product: i=2 Hikvision
// IPC2102-4MP, ৳3,200. Fees come from the mock's seeded shipping options (৳60 / ৳120 / free).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";

/** A fresh mobile number per test, so the mock's orders can be looked up by phone. */
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

async function ordersFor(page: Page, phone: string) {
  const res = await page.request.get(`${MOCK}/__mock/orders?phone=${phone}`);
  return ((await res.json()) as { orders: { metadata: Record<string, unknown> | null }[] }).orders;
}

async function toCheckout(page: Page, isMobile: boolean, prefix = "") {
  await addFromProductPage(
    page,
    `${prefix}${PRODUCT}`,
    isMobile,
    prefix ? "কার্টে যোগ করুন" : "Add to Cart",
  );
  await page.goto(`${prefix}/checkout`);
}

async function contact(
  page: Page,
  phone: string,
  labels = { name: "Full name", phone: "Mobile number" },
) {
  await page.getByLabel(labels.name).fill("Rahim Ahmed");
  await page.getByLabel(labels.phone).fill(phone);
}

async function address(page: Page, district: string, division = "dhaka") {
  await page.getByLabel("Division").selectOption(division);
  const districtField = page.getByLabel("District");
  await expect(districtField).toBeEnabled();
  await districtField.selectOption(district);
  await page.getByLabel("Upazila / Thana").fill("Mirpur");
  await page.getByLabel("Full address").fill("House 12, Road 4, Section 10");
}

const placeOrder = (page: Page) => page.getByRole("button", { name: "Place Order" }).click();

test("checkout shell: noindex, only the logo leaves, steps", async ({ page, isMobile }) => {
  await toCheckout(page, isMobile);
  await expect(page.getByRole("heading", { name: "Checkout", level: 1 })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    "Delivery and payment details for your order.",
  );
  // Header: the logo (home) and the help phone only; no menu, search or account links.
  const headerLinks = page.locator("header a");
  await expect(headerLinks).toHaveCount(2);
  // The link boxes themselves are at least 24px, and the logo does not cover the phone.
  const boxes = await headerLinks.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height, left: r.left, right: r.right };
    }),
  );
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
  }
  expect(boxes[0]!.right).toBeLessThanOrEqual(boxes[1]!.left + 1);
  await expect(headerLinks.first()).toHaveAttribute("href", "/");
  await expect(headerLinks.nth(1)).toHaveAttribute("href", /^tel:/);
  const steps = page.getByRole("navigation", { name: "Checkout steps" });
  await expect(steps).toBeVisible();
  await expect(steps.getByRole("listitem")).toHaveCount(4);
  await expect(steps.locator('[aria-current="step"]')).toContainText("Checkout");
  // Guests are offered sign-in, which comes back to this page.
  await expect(
    page.getByTestId("returning-customer-banner").getByRole("link", { name: "Sign in" }),
  ).toHaveAttribute("href", "/account/login?next=%2Fcheckout");
  // The shop's own hotline (business settings), in the header and in the help card.
  await expect(page.getByTestId("checkout-help-card").getByRole("link")).toHaveAttribute(
    "href",
    "tel:01700000000",
  );
  // One line of quantity 1 in the summary.
  await expect(page.getByTestId("summary-quantity")).toHaveText("×1");
  // Phones (M08): the amount and Place Order stay at the bottom, in an 84 px bar.
  const sticky = page.locator("[data-checkout-sticky]");
  if (isMobile) {
    await expect(sticky).toBeVisible();
    expect(Math.round((await sticky.boundingBox())!.height)).toBe(84);
    await expect(sticky.getByRole("button", { name: "Place Order" })).toBeVisible();
  } else await expect(sticky).toBeHidden();
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
});

/** The numbered cards, in order, as [title, address fields shown]. They stay in the HTML before
 * a method is chosen (issue 1044) and are hidden until Home delivery. */
const sections = (page: Page) =>
  page.locator("section[aria-labelledby^='step-']").evaluateAll((all) =>
    all.map((s) => {
      const division = s.querySelector<HTMLElement>("[name='address.division']");
      return [
        s.querySelector("h2")!.textContent,
        !!division && division.getClientRects().length > 0,
      ];
    }),
  );

test("three cards: the address is part of the first, for home delivery only", async ({
  page,
  isMobile,
}) => {
  await toCheckout(page, isMobile);
  const titles = ["1Contact & Delivery Address", "2Delivery Method", "3Payment Method"];
  // Nothing chosen yet: contact fields only. The address block is in the HTML, hidden.
  expect(await sections(page)).toEqual(titles.map((t) => [t, false]));
  const first = page.locator("section[aria-labelledby='step-1']");
  for (const label of ["Full name", "Mobile number", "Email (optional)", "Special instructions"]) {
    await expect(first.getByLabel(label)).toBeVisible();
  }
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  expect(await sections(page)).toEqual(titles.map((t, i) => [t, i === 0]));
  for (const label of ["Division", "District", "Upazila / Thana", "Full address"]) {
    await expect(first.getByLabel(label)).toBeVisible();
  }
  await page.getByRole("radio", { name: /Store Pickup/ }).check();
  expect(await sections(page)).toEqual(titles.map((t) => [t, false]));
  await expect(page.getByLabel("Division")).toHaveCount(0);
});

test("signed in: no sign-in banner", async ({ page, request, isMobile }) => {
  const phone = newPhone();
  await newCustomer(request, phone);
  await signIn(page, phone, "/account");
  await toCheckout(page, isMobile);
  await expect(page.getByLabel("Full name")).toHaveValue("Karim Ahmed");
  await expect(page.getByTestId("returning-customer-banner")).toHaveCount(0);
});

test("tablet (834): Place Order in the summary, no sticky bar, 34 px fields", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the tablet width is checked once, in the desktop project");
  await page.setViewportSize({ width: 834, height: 1112 });
  await toCheckout(page, isMobile);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await expect(page.locator("[data-checkout-sticky]")).toBeHidden();
  const summary = page.locator("section", {
    has: page.getByRole("heading", { name: "Your order (1)" }),
  });
  const place = summary.getByRole("button", { name: "Place Order" });
  await expect(place).toBeVisible();
  // Full width of the summary card, which is as wide as the cards above it.
  const card = (await page.locator("section[aria-labelledby='step-1']").boundingBox())!;
  expect(Math.round(card.width)).toBe(800);
  expect(Math.round((await summary.boundingBox())!.width)).toBe(800);
  expect(Math.round((await place.boundingBox())!.width)).toBe(750);
  for (const label of ["Full name", "Mobile number", "Division", "Full address"]) {
    // The bordered box around the control.
    const box = page.getByLabel(label).locator("..");
    expect(Math.round((await box.boundingBox())!.height)).toBe(34);
  }
  // The step row is on the page (the header carries it from desktop width only).
  await expect(
    page.getByRole("navigation", { name: "Checkout steps" }).locator('[aria-current="step"]'),
  ).toContainText("Checkout");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(834);
});

/** A signed-in customer with a default saved address (Chattogram), on the checkout page. */
async function withSavedAddress(
  page: Page,
  request: APIRequestContext,
  isMobile: boolean,
  phone: string,
  addressPhone = phone,
) {
  const token = await newCustomer(request, phone);
  await request.post(`${MOCK}/store/customers/me/addresses`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      address_name: "home",
      first_name: "Karim Ahmed",
      phone: addressPhone,
      address_1: "Level 9, Agrabad",
      address_2: "Sadar",
      city: "Chattogram",
      province: "Chattogram",
      country_code: "bd",
      is_default_shipping: true,
    },
  });
  await signIn(page, phone, "/account");
  await toCheckout(page, isMobile);
}

test.describe("phones: a saved address is shown as a Deliver to card", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(!isMobile, "the card stands in for the fields on phones only");
  });

  test("name, phone and address; the order is placed without opening it", async ({
    page,
    request,
    isMobile,
  }) => {
    const phone = newPhone();
    await withSavedAddress(page, request, isMobile, phone);
    const card = page.getByTestId("deliver-to-card");
    await expect(card).toContainText("Deliver to");
    await expect(card).toContainText(`Karim Ahmed · ${phone}`);
    await expect(card).toContainText("Level 9, Agrabad, Sadar, Chattogram");
    await expect(page.getByLabel("Full name")).toBeHidden();
    await page.getByRole("radio", { name: /Home delivery/ }).check();
    // The saved address is outside Dhaka: that fee is in the total.
    await expect(page.locator("[data-checkout-sticky]")).toContainText("৳3,320");
    await expect(card).toBeVisible();
    await page.getByLabel(/I agree to the/).check();
    await placeOrder(page);
    await expect(page).toHaveURL(/\/order-confirmed$/);
    await expect(
      page.getByText("Please pay ৳3,320 in cash when you receive your order."),
    ).toBeVisible();
    expect(await ordersFor(page, phone)).toHaveLength(1);
  });

  test("Change opens the fields; store pickup has no Deliver to card", async ({
    page,
    request,
    isMobile,
  }) => {
    const phone = newPhone();
    await withSavedAddress(page, request, isMobile, phone);
    const card = page.getByTestId("deliver-to-card");
    // Nothing is delivered to a shopper who collects: the contact fields are shown instead.
    await page.getByRole("radio", { name: /Store Pickup/ }).check();
    await expect(card).toHaveCount(0);
    await expect(page.getByLabel("Full name")).toBeVisible();
    await page.getByRole("radio", { name: /Home delivery/ }).check();
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Change" }).click();
    await expect(card).toHaveCount(0);
    await expect(page.getByLabel("Full name")).toHaveValue("Karim Ahmed");
    await expect(page.getByLabel("Full address")).toHaveValue("Level 9, Agrabad");
    await expect(page.getByLabel("District")).toHaveValue("chattogram");
  });

  test("a message on a hidden field opens the card and focuses the field", async ({
    page,
    request,
    isMobile,
  }) => {
    const phone = newPhone();
    // The saved address carries a number that is not a mobile number.
    await withSavedAddress(page, request, isMobile, phone, "12345");
    const card = page.getByTestId("deliver-to-card");
    await expect(card).toContainText("Karim Ahmed · 12345");
    await page.getByRole("radio", { name: /Home delivery/ }).check();
    await page.getByLabel(/I agree to the/).check();
    await placeOrder(page);
    await expect(page.getByText("Please enter a valid 11-digit mobile number")).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(page.getByLabel("Mobile number")).toBeFocused();
    await expect(page).toHaveURL(/\/checkout$/);
  });

  test("the server's message is shown too (no JavaScript: no check in the browser)", async ({
    page,
    request,
    isMobile,
    browser,
  }) => {
    const phone = newPhone();
    await withSavedAddress(page, request, isMobile, phone, "12345");
    // The same session and cart in a browser without JavaScript: only the server validates.
    const context = await browser.newContext({
      baseURL: process.env.E2E_BASE_URL!,
      javaScriptEnabled: false,
      storageState: await page.context().storageState(),
      viewport: page.viewportSize(),
    });
    const noJs = await context.newPage();
    await noJs.goto("/checkout");
    const card = noJs.getByTestId("deliver-to-card");
    await expect(card).toContainText("Karim Ahmed · 12345");
    await expect(noJs.getByLabel("Mobile number")).toBeHidden();
    await noJs.getByRole("radio", { name: /Store Pickup/ }).check();
    await noJs.getByLabel(/I agree to the/).check();
    await noJs.getByRole("button", { name: "Place Order" }).click();
    await expect(noJs.getByText("Please enter a valid 11-digit mobile number")).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(noJs.getByLabel("Mobile number")).toHaveValue("12345");
    expect(await ordersFor(page, phone)).toHaveLength(0);
    await context.close();
  });
});

test("validation: messages per field, nothing is placed", async ({ page, isMobile }) => {
  await toCheckout(page, isMobile);
  await page.getByLabel("Mobile number").fill("0171234");
  await placeOrder(page);
  await expect(page.getByText("Please enter a valid 11-digit mobile number")).toBeVisible();
  await expect(page.getByText("Choose a delivery method.")).toBeVisible();
  await expect(page.getByText("Please accept the terms to place your order.")).toBeVisible();
  await expect(page.getByLabel("Full name")).toBeFocused();
  await expect(page).toHaveURL(/\/checkout$/);
});

test("delivery inside Dhaka: ৳60, cash on delivery, confirmation", async ({ page, isMobile }) => {
  const phone = newPhone();
  await toCheckout(page, isMobile);
  await contact(page, phone);
  await page.getByLabel("Email (optional)").fill("rahim@example.com");
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await address(page, "dhaka");
  await expect(page.getByRole("radio", { name: /Cash on Delivery/ })).toBeChecked();
  await expect(page.getByText(/Our team will call you to confirm the order/)).toBeVisible();
  const summary = page.locator("section", {
    has: page.getByRole("heading", { name: "Your order (1)" }),
  });
  await expect(summary.getByText("৳60")).toBeVisible();
  await expect(summary.getByText("৳3,260")).toBeVisible();
  await page.getByLabel(/I agree to the/).check();
  await placeOrder(page);

  await expect(page).toHaveURL(/\/order-confirmed$/);
  await expect(
    page.getByRole("heading", { name: "Thank you, Rahim Ahmed! Your order is placed." }),
  ).toBeVisible();
  await expect(page.getByTestId("order-number")).toHaveText(/^Order #\d+$/);
  // The confirmation has no checkout step row (F-20 has none; the cart and checkout keep theirs).
  await expect(page.getByRole("navigation", { name: "Checkout steps" })).toHaveCount(0);
  // The tracker shows only what the shop records for a delivery, with the order just placed.
  const tracker = page.getByRole("list", { name: "Order progress" });
  await expect(tracker.getByRole("listitem")).toHaveText([
    /Order placed: Done$/,
    /Handed to courier: Not yet$/,
    /Delivered: Not yet$/,
  ]);
  await expect(tracker.locator('[aria-current="step"]')).toContainText("Order placed");
  const hero = page.getByTestId("order-hero");
  await expect(hero.getByRole("link", { name: "Track Order" })).toHaveAttribute(
    "href",
    "/track-order",
  );
  await expect(hero.getByRole("link", { name: "Continue Shopping" })).toHaveAttribute("href", "/");
  // A guest has no invoice to download: no link that would answer 401.
  await expect(page.getByRole("link", { name: /Download Invoice/ })).toHaveCount(0);
  // Phones (M09) show the short line; the greeting above stays the page's one h1.
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  if (isMobile) await expect(hero.getByText("Order confirmed!")).toBeVisible();
  else await expect(hero.getByText("Order confirmed!")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  await expect(
    page.getByText("Please pay ৳3,260 in cash when you receive your order."),
  ).toBeVisible();
  await expect(page.getByText(`Our team will call ${phone} to confirm your order`)).toBeVisible();
  await expect(page.getByText(/rahim@example.com/)).toBeVisible();
  await expect(
    page.locator("main").getByText("Shop 1, 1st floor, Sample Tower, Dhaka"),
  ).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

  const orders = await ordersFor(page, phone);
  expect(orders).toHaveLength(1);
  expect(orders[0]!.metadata).toEqual({ locale: "en", note: "" });
  // The cart is emptied once the order is placed.
  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your cart is empty" })).toBeVisible();
});

test("delivery outside Dhaka: ৳120; a double click places one order", async ({
  page,
  isMobile,
}) => {
  const phone = newPhone();
  await toCheckout(page, isMobile);
  await contact(page, phone);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await address(page, "gazipur");
  await expect(page.getByText("৳3,320").first()).toBeVisible();
  await page.getByLabel(/I agree to the/).check();
  // dblclick returns before the server action. expect(page).toHaveURL gives up after 5s while
  // POST /checkout is still open (trace: response status -1, URL still /checkout). One order
  // lands after that. Wait for the action, then the confirmation document (issue 952).
  const placed = page.waitForResponse((res) => {
    const req = res.request();
    return req.method() === "POST" && new URL(res.url()).pathname === "/checkout";
  });
  await page.getByRole("button", { name: "Place Order" }).dblclick();
  await placed;
  await page.waitForURL(/\/order-confirmed$/, { waitUntil: "domcontentloaded" });
  await expect(
    page.getByText("Please pay ৳3,320 in cash when you receive your order."),
  ).toBeVisible();
  expect(await ordersFor(page, phone)).toHaveLength(1);
});

test("store pickup: free, no address, pay at showroom", async ({ page, isMobile }) => {
  const phone = newPhone();
  await toCheckout(page, isMobile);
  await contact(page, phone);
  await page.getByRole("radio", { name: /Store Pickup/ }).check();
  await expect(page.getByLabel("Division")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: /Pay at showroom/ })).toBeChecked();
  await expect(page.getByText(/ready to collect/).first()).toBeVisible();
  await page.getByLabel("Special instructions").fill("Call before 5 PM");
  await page.getByLabel(/I agree to the/).check();
  await placeOrder(page);

  await expect(page).toHaveURL(/\/order-confirmed$/);
  await expect(
    page.getByText("Please pay ৳3,200 at the showroom when you collect your order."),
  ).toBeVisible();
  await expect(
    page.getByText(`We'll call ${phone} when your order is ready to collect.`),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Our showroom" })).toBeVisible();
  // A pickup order is never shipped or delivered: its own three steps.
  await expect(page.getByRole("list", { name: "Order progress" }).getByRole("listitem")).toHaveText(
    [/Order placed: Done$/, /Ready for pickup: Not yet$/, /Collected: Not yet$/],
  );
  await expect(page.getByRole("navigation", { name: "Checkout steps" })).toHaveCount(0);
  // Only the allowed keys reach the cart (#720).
  expect((await ordersFor(page, phone))[0]!.metadata).toEqual({
    locale: "en",
    note: "Call before 5 PM",
  });
});

test("/bn checkout: Bangla UI, confirmation in Bangla, order locale bn", async ({
  page,
  isMobile,
}) => {
  const phone = newPhone();
  await toCheckout(page, isMobile, "/bn");
  await expect(page.getByRole("heading", { name: "চেকআউট", level: 1 })).toBeVisible();
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    "আপনার অর্ডারের ডেলিভারি ও পেমেন্টের তথ্য।",
  );
  // The pickup card shows the showroom address, never the English shipping-option name (issue 763).
  await expect(page.getByRole("radio", { name: /শোরুম থেকে পিকআপ/ })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "চেকআউটের ধাপ" }).locator('[aria-current="step"]'),
  ).toContainText("চেকআউট");
  await expect(page.locator("#step-1")).toContainText("যোগাযোগ ও ডেলিভারির ঠিকানা");
  await expect(
    page.getByTestId("returning-customer-banner").getByRole("link", { name: "লগইন" }),
  ).toHaveAttribute("href", "/bn/account/login?next=%2Fbn%2Fcheckout");
  await expect(page.getByTestId("checkout-help-card")).toContainText("অর্ডার করতে সাহায্য দরকার?");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  await expect(page.locator("main")).not.toContainText("Store Pickup");
  await contact(page, phone, { name: "পুরো নাম", phone: "মোবাইল নম্বর" });
  await page.getByRole("radio", { name: /হোম ডেলিভারি/ }).check();
  await page.getByLabel("বিভাগ", { exact: true }).selectOption("dhaka");
  await page.getByLabel("জেলা", { exact: true }).selectOption("dhaka");
  await page.getByLabel("উপজেলা / থানা").fill("মিরপুর");
  await page.getByLabel("পূর্ণ ঠিকানা").fill("বাড়ি 12, রোড 4");
  await expect(page.getByRole("radio", { name: /ক্যাশ অন ডেলিভারি/ })).toBeChecked();
  await page.getByLabel(/মেনে নিচ্ছি/).check();
  await page.getByRole("button", { name: "অর্ডার করুন" }).click();

  await expect(page).toHaveURL(/\/bn\/order-confirmed$/);
  await expect(page.getByText("পণ্য হাতে পেয়ে নগদে ৳3,260 পেমেন্ট করুন।")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "চেকআউটের ধাপ" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "অর্ডারের ধাপ" }).getByRole("listitem")).toHaveText([
    /অর্ডার করা হয়েছে: সম্পন্ন$/,
    /কুরিয়ারে দেওয়া হয়েছে: এখনো হয়নি$/,
    /ডেলিভারি হয়েছে: এখনো হয়নি$/,
  ]);
  await expect(
    page.getByTestId("order-hero").getByRole("link", { name: "অর্ডার ট্র্যাক করুন" }),
  ).toHaveAttribute("href", "/bn/track-order");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  const orders = await ordersFor(page, phone);
  expect(orders[0]!.metadata).toEqual({ locale: "bn", note: "" });
});

// #758: a quantity change still saving must not be ordered without being shown. The mock delays
// line updates (~1 s on Medusa), so Checkout is tapped while "+" is still saving.
for (const bn of [false, true]) {
  test(`${bn ? "/bn " : ""}+ then Checkout at once: checkout and order show the new quantity`, async ({
    page,
    isMobile,
  }) => {
    const prefix = bn ? "/bn" : "";
    const phone = newPhone();
    await addFromProductPage(
      page,
      `${prefix}${PRODUCT}`,
      isMobile,
      bn ? "কার্টে যোগ করুন" : "Add to Cart",
    );
    await page.goto(`${prefix}/cart`);
    await page.getByRole("button", { name: bn ? "পরিমাণ বাড়ান" : "Increase quantity" }).click();
    // Pending: the stepper and Checkout are disabled until the update is saved.
    await expect(
      page.getByRole("button", { name: bn ? "পরিমাণ বাড়ান" : "Increase quantity" }),
    ).toBeDisabled();
    const checkoutLabel = isMobile
      ? bn
        ? "চেকআউট"
        : "Checkout"
      : bn
        ? "চেকআউটে যান"
        : "Proceed to Checkout";
    await expect(
      page.locator("a[aria-disabled=true]", { hasText: checkoutLabel }).filter({ visible: true }),
    ).toHaveCount(1);
    // While saving the link has no href (no link role); Playwright waits for it, then follows it.
    await page.getByRole("link", { name: checkoutLabel, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${prefix}/checkout$`));
    await expect(
      page.getByRole("heading", { name: bn ? "আপনার অর্ডার (2)" : "Your order (2)" }),
    ).toBeVisible();
    // The summary line carries its quantity.
    await expect(page.getByTestId("summary-quantity")).toHaveText("×2");
    if (bn) return;

    await contact(page, phone);
    await page.getByRole("radio", { name: /Store Pickup/ }).check();
    await expect(page.getByText("৳6,400").first()).toBeVisible();
    await page.getByLabel(/I agree to the/).check();
    await placeOrder(page);
    await expect(page).toHaveURL(/\/order-confirmed$/);
    await expect(
      page.getByText("Please pay ৳6,400 at the showroom when you collect your order."),
    ).toBeVisible();
    const orders = (await ordersFor(page, phone)) as unknown as { total: number }[];
    expect(orders.map((o) => o.total)).toEqual([6400]);
  });
}

test("an empty cart cannot check out; no order shows no confirmation", async ({ page }) => {
  await page.goto("/checkout");
  await expect(page).toHaveURL(/\/cart$/);
  await page.goto("/order-confirmed");
  await expect(page.getByRole("heading", { name: "No recent order found" })).toBeVisible();
});

// Home delivery reveals the address block without JavaScript. A division picked while scripts
// are held must still enable that division's districts once React hydrates (issue 1044).
for (const locale of [
  {
    name: "EN",
    prefix: "",
    delivery: /Home delivery/,
    area: "Upazila / Thana",
    line: "Full address",
    nameLabel: "Full name",
    phoneLabel: "Mobile number",
    terms: /I agree to the/,
    place: "Place Order",
    areaValue: "Sadar",
    lineValue: "House 4, Road 8",
  },
  {
    name: "বাংলা",
    prefix: "/bn",
    delivery: /হোম ডেলিভারি/,
    area: "উপজেলা / থানা",
    line: "পূর্ণ ঠিকানা",
    nameLabel: "পুরো নাম",
    phoneLabel: "মোবাইল নম্বর",
    terms: /মেনে নিচ্ছি/,
    place: "অর্ডার করুন",
    areaValue: "সদর",
    lineValue: "বাড়ি 4",
  },
] as const) {
  test(`checkout keeps a division picked before hydration (${locale.name})`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const phone = newPhone();
    await toCheckout(page, isMobile, locale.prefix);
    const release = await holdScripts(page);
    try {
      await page.goto(`${locale.prefix}/checkout`, { waitUntil: "commit" });
      const division = page.locator("select[name='address.division']");
      await division.waitFor({ state: "attached" });
      await page.getByLabel(locale.nameLabel).fill("Rahim Ahmed");
      await page.getByLabel(locale.phoneLabel).fill(phone);
      await page.getByRole("radio", { name: locale.delivery }).check();
      await expect(division).toBeVisible();
      await division.selectOption("chattogram");
      const district = page.locator("select[name='address.district']");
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
      await page.getByLabel(locale.area).fill(locale.areaValue);
      await page.getByLabel(locale.line).fill(locale.lineValue);
      await page.getByLabel(locale.terms).check();
      const placed = page.waitForResponse((res) => {
        const req = res.request();
        return req.method() === "POST" && new URL(res.url()).pathname.endsWith("/checkout");
      });
      await page.getByRole("button", { name: locale.place }).click();
      await placed;
      await page.waitForURL(/\/order-confirmed$/, { waitUntil: "domcontentloaded" });
      const orders = (await ordersFor(page, phone)) as {
        shipping_address?: {
          address_1?: string;
          address_2?: string;
          city?: string;
          province?: string;
          phone?: string;
        };
      }[];
      expect(orders).toHaveLength(1);
      expect(orders[0]!.shipping_address).toMatchObject({
        address_1: locale.lineValue,
        address_2: locale.areaValue,
        city: "Cox's Bazar",
        province: "Chattogram",
        phone,
      });
    } finally {
      release();
    }
  });
}
