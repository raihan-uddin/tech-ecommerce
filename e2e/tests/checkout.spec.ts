import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage, newCustomer, signIn } from "./helpers.ts";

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
  await page.getByLabel("District").selectOption(district);
  await page.getByLabel("Upazila / Thana").fill("Mirpur");
  await page.getByLabel("Full address").fill("House 12, Road 4, Section 10");
}

const placeOrder = (page: Page) => page.getByRole("button", { name: "Place Order" }).click();

test("checkout shell: noindex, only the logo leaves, steps", async ({ page, isMobile }) => {
  await toCheckout(page, isMobile);
  await expect(page.getByRole("heading", { name: "Checkout", level: 1 })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  // Header: the logo (home) and the help phone only; no menu, search or account links.
  const headerLinks = page.locator("header a");
  await expect(headerLinks).toHaveCount(2);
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
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
});

/** The numbered cards, in order, as [title, has the address fields]. */
const sections = (page: Page) =>
  page
    .locator("section[aria-labelledby^='step-']")
    .evaluateAll((all) =>
      all.map((s) => [
        s.querySelector("h2")!.textContent,
        !!s.querySelector("[name='address.division']"),
      ]),
    );

test("three cards: the address is part of the first, for home delivery only", async ({
  page,
  isMobile,
}) => {
  await toCheckout(page, isMobile);
  const titles = ["1Contact & Delivery Address", "2Delivery Method", "3Payment Method"];
  // Nothing chosen yet: contact fields only.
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
  // Same 4 steps as the cart and checkout, with Done current.
  const doneSteps = page.getByRole("navigation", { name: "Checkout steps" }).getByRole("listitem");
  await expect(doneSteps).toHaveCount(4);
  await expect(doneSteps.last()).toHaveAttribute("aria-current", "step");
  await expect(page.getByTestId("order-number")).toHaveText(/^Order #\d+$/);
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
  await page.getByRole("button", { name: "Place Order" }).dblclick();
  await expect(page).toHaveURL(/\/order-confirmed$/);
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
