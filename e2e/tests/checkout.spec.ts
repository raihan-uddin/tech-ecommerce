import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import {
  addFromProductPage,
  areaField,
  holdScripts,
  newCustomer,
  signIn,
  typeArea,
} from "./helpers.ts";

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
  await typeArea(page, "Upazila / Thana", "Mirpur");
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

/** The numbered cards, in order, as [title, address fields shown]. */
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

/** The top of an element in the viewport, to check that nothing above it moved. */
const top = async (page: Page, name: RegExp) =>
  (await page.getByRole("radio", { name }).locator("xpath=ancestor::label").boundingBox())!.y;

test("issue 1283: Contact, then Delivery with Home delivery chosen and its address under it", async ({
  page,
  isMobile,
}) => {
  await toCheckout(page, isMobile);
  const titles = ["1Contact", "2Delivery", "3Payment Method"];
  // Home delivery is chosen from the start; its address is in the second card, under it.
  await expect(page.getByRole("radio", { name: /Home delivery/ })).toBeChecked();
  expect(await sections(page)).toEqual(titles.map((t, i) => [t, i === 1]));
  const first = page.locator("section[aria-labelledby='step-1']");
  for (const label of ["Full name", "Mobile number", "Email (optional)", "Special instructions"]) {
    await expect(first.getByLabel(label)).toBeVisible();
  }
  const second = page.locator("section[aria-labelledby='step-2']");
  for (const label of ["Division", "District", "Upazila / Thana", "Full address"]) {
    await expect(second.getByLabel(label)).toBeVisible();
  }
  // The address sits between the Home delivery card and the Store Pickup card.
  const home = await top(page, /Home delivery/);
  const division = (await page.getByLabel("Division").boundingBox())!.y;
  expect(division).toBeGreaterThan(home);
  expect(await top(page, /Store Pickup/)).toBeGreaterThan(division);

  // Upazila waits for a district, and says so. (Its list, once loaded, has the same name.)
  const area = page.getByLabel("Upazila / Thana").and(page.locator("input"));
  await expect(area).toBeDisabled();
  await expect(area).toHaveAccessibleDescription("Choose a district first");
  const summary = page.locator("section", {
    has: page.getByRole("heading", { name: "Your order (1)" }),
  });
  await expect(summary).toContainText("Choose your district");
  await expect(summary).not.toContainText("Choose a delivery method");

  // A district gives the real fee: Dhaka inside, any other outside.
  await page.getByLabel("Division").selectOption("dhaka");
  await page.getByLabel("District").selectOption("dhaka");
  await expect(area).toBeEnabled();
  await expect(page.getByText("Choose a district first")).toHaveCount(0);
  await expect(summary.getByText("৳60", { exact: true })).toBeVisible();
  // The district's upazilas and city thanas are a searchable list (issues 1285, 1297).
  await expect(area).toHaveAttribute("role", "combobox");
  await area.fill("mirpur");
  const list = page.getByRole("listbox", { name: "Upazila / Thana" });
  await expect(list.getByRole("option", { name: "Mirpur Model" })).toBeVisible();
  await area.press("Escape");
  await page.getByLabel("District").selectOption("gazipur");
  // A new district clears the area.
  await expect(area).toHaveValue("");
  await expect(summary.getByText("৳120", { exact: true })).toBeVisible();
  await area.fill("kaliak");
  await list.getByRole("option", { name: "Kaliakair" }).click();
  await expect(area).toHaveValue("Kaliakair");
  await page.getByLabel("Full address").fill("House 12, Road 4");

  // Store Pickup: the address folds away and the card stays where it was on screen.
  // Mid-screen, so the click needs no scroll: at the very bottom the phone's sticky bar covers it.
  await page
    .getByRole("radio", { name: /Store Pickup/ })
    .evaluate((el) => el.closest("label")!.scrollIntoView({ block: "center" }));
  const pickupBefore = await top(page, /Store Pickup/);
  await page.getByRole("radio", { name: /Store Pickup/ }).check();
  expect(await sections(page)).toEqual(titles.map((t) => [t, false]));
  await expect(page.getByLabel("Division")).toBeHidden();
  expect(Math.abs((await top(page, /Store Pickup/)) - pickupBefore)).toBeLessThan(2);
  const pickup = page.getByRole("radio", { name: /Store Pickup/ });
  await expect(pickup).toHaveAccessibleName(/Shop 1, 1st floor, Sample Tower, Dhaka/);
  await expect(pickup).toHaveAccessibleName(/Open Sat.*10:00 AM – 8:00 PM/);
  await expect(summary.getByText("FREE", { exact: true })).toBeVisible();

  // Back to Home delivery: what was typed is still there, and so is its fee.
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await expect(page.getByLabel("District")).toHaveValue("gazipur");
  await expect(area).toHaveValue("Kaliakair");
  await expect(page.getByLabel("Full address")).toHaveValue("House 12, Road 4");
  await expect(summary.getByText("৳120", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
});

test("issue 1283: the mobile number takes digits only and is checked when left", async ({
  page,
  isMobile,
}) => {
  await toCheckout(page, isMobile);
  const phone = page.getByLabel("Mobile number");
  await expect(phone).toHaveAccessibleDescription("11 digits, e.g. 017XXXXXXXX");
  await phone.pressSequentially("sss");
  await expect(phone).toHaveValue("");
  await phone.pressSequentially("0160000000");
  await page.getByLabel("Email (optional)").focus();
  await expect(page.getByText("Please enter a valid 11-digit mobile number")).toBeVisible();
  await expect(phone).toHaveAttribute("aria-invalid", "true");
  await phone.fill("");
  await phone.pressSequentially("+880 1712-345678");
  await page.getByLabel("Email (optional)").focus();
  await expect(phone).toHaveValue("01712345678");
  await expect(page.getByText("Please enter a valid 11-digit mobile number")).toHaveCount(0);
  await expect(phone).not.toHaveAttribute("aria-invalid");
});

test("/bn upazila list: Barguna's six in Bangla, typed text replaced from the list, the order names it", async ({
  page,
  isMobile,
}) => {
  const phone = newPhone();
  await toCheckout(page, isMobile, "/bn");
  await contact(page, phone, { name: "পুরো নাম", phone: "মোবাইল নম্বর" });
  await page.getByLabel("বিভাগ", { exact: true }).selectOption("barishal");
  await page.getByLabel("জেলা", { exact: true }).selectOption("barguna");
  const area = areaField(page, "উপজেলা / থানা");
  await area.click();
  const list = page.getByRole("listbox", { name: "উপজেলা / থানা" });
  await expect(list.getByRole("option")).toHaveCount(6);
  // Typed text is kept with the last item, and can be replaced from the list at any time.
  await typeArea(page, "উপজেলা / থানা", "নতুন বাজার");
  await page.getByRole("button", { name: "উপজেলা / থানা মুছুন" }).click();
  await expect(area).toBeFocused();
  await area.fill("amt");
  await list.getByRole("option", { name: "আমতলী" }).click();
  await expect(area).toHaveValue("আমতলী");
  await page.getByLabel("পূর্ণ ঠিকানা").fill("বাড়ি 12");
  await page.getByLabel(/মেনে নিচ্ছি/).check();
  await page.getByRole("button", { name: "অর্ডার করুন" }).click();
  await expect(page).toHaveURL(/\/bn\/order-confirmed$/);
  await expect(page.locator("main")).toContainText("বাড়ি 12, আমতলী, বরগুনা, বরিশাল");
  // Stored in English, like the district, for staff and couriers.
  const orders = (await ordersFor(page, phone)) as { shipping_address?: { address_2?: string } }[];
  expect(orders[0]!.shipping_address?.address_2).toBe("Amtali");
});

test("issue 1283: a name of digits only is questioned when left", async ({ page, isMobile }) => {
  await toCheckout(page, isMobile);
  const name = page.getByLabel("Full name");
  const message = page.getByText("Please enter your full name (letters only, no links).");
  await name.fill("12345");
  await page.getByLabel("Mobile number").focus();
  await expect(message).toBeVisible();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.fill("Md   Ali");
  await expect(message).toHaveCount(0);
  await page.getByLabel("Mobile number").focus();
  await expect(name).toHaveValue("Md Ali");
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
  // Home delivery is chosen by default, so its address is asked for.
  await expect(page.getByLabel("Division")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Full address")).toHaveAttribute("aria-invalid", "true");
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
    /Sent: Not yet$/,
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
  await page.getByLabel("Email (optional)").fill("rahim@example.com");
  await page.getByRole("radio", { name: /Store Pickup/ }).check();
  await expect(page.getByLabel("Division")).toBeHidden();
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
  // A pickup is never "sent" (issue 2106).
  await expect(
    page.getByText(
      "A confirmation is on its way to rahim@example.com. We will email you when your order is ready to collect.",
    ),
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
  await expect(page.locator("#step-1")).toHaveText("1যোগাযোগ");
  await expect(page.locator("#step-2")).toHaveText("2ডেলিভারি");
  await expect(page.getByRole("radio", { name: /হোম ডেলিভারি/ })).toBeChecked();
  await expect(page.getByLabel("উপজেলা / থানা")).toHaveAccessibleDescription("আগে জেলা বেছে নিন");
  await expect(
    page.locator("section", { has: page.getByRole("heading", { name: "আপনার অর্ডার (1)" }) }),
  ).toContainText("জেলা বেছে নিন");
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
  await typeArea(page, "উপজেলা / থানা", "মিরপুর");
  await page.getByLabel("পূর্ণ ঠিকানা").fill("বাড়ি 12, রোড 4");
  await expect(page.getByRole("radio", { name: /ক্যাশ অন ডেলিভারি/ })).toBeChecked();
  await page.getByLabel(/মেনে নিচ্ছি/).check();
  await page.getByRole("button", { name: "অর্ডার করুন" }).click();

  await expect(page).toHaveURL(/\/bn\/order-confirmed$/);
  await expect(page.getByText("পণ্য হাতে পেয়ে ক্যাশে ৳3,260 পেমেন্ট করুন।")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "চেকআউটের ধাপ" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "অর্ডারের ধাপ" }).getByRole("listitem")).toHaveText([
    /অর্ডার করা হয়েছে: সম্পন্ন$/,
    /পাঠানো হয়েছে: এখনো হয়নি$/,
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

test("issue 2106: the shopper's own reload keeps what was typed, and says nothing about it", async ({
  page,
  isMobile,
}) => {
  const phone = newPhone();
  await toCheckout(page, isMobile);
  await contact(page, phone);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await address(page, "dhaka");
  await page.getByLabel("Special instructions").fill("Call before 5 PM");
  await page.reload();
  await expect(page.getByLabel("Full name")).toHaveValue("Rahim Ahmed");
  await expect(page.getByLabel("Mobile number")).toHaveValue(phone);
  await expect(page.getByLabel("Full address")).toHaveValue("House 12, Road 4, Section 10");
  await expect(page.getByLabel("Special instructions")).toHaveValue("Call before 5 PM");
  // Not the note of a page that loaded again by itself, and the terms are not ticked for them.
  await expect(page.getByLabel(/I agree to the/)).not.toBeChecked();
  await expect(page.getByText(/has not been placed yet/)).toHaveCount(0);
  // Kept for a reload only. Left for another address and opened again directly: empty.
  await page.goto(`${MOCK}/__mock/orders?phone=0`);
  await page.goto("/checkout");
  // Long enough for the page to have put kept details back, if it wrongly did.
  await page.waitForTimeout(1000);
  await expect(page.getByLabel("Full name")).toHaveValue("");
  await expect(page.getByLabel("Mobile number")).toHaveValue("");
  await expect(page.getByLabel("Special instructions")).toHaveValue("");
  // And after another page of the shop.
  await contact(page, phone);
  await page.goto("/cart");
  await page.goto("/checkout");
  // Long enough for the page to have put kept details back, if it wrongly did.
  await page.waitForTimeout(1000);
  await expect(page.getByLabel("Full name")).toHaveValue("");
});

test("issue 2106: an order cancelled since no longer reads as confirmed", async ({
  page,
  isMobile,
}) => {
  const phone = newPhone();
  await toCheckout(page, isMobile);
  await contact(page, phone);
  await page.getByRole("radio", { name: /Store Pickup/ }).check();
  await page.getByLabel(/I agree to the/).check();
  await placeOrder(page);
  await expect(page).toHaveURL(/\/order-confirmed$/);
  const res = await page.request.get(`${MOCK}/__mock/orders?phone=${phone}`);
  const [order] = ((await res.json()) as { orders: { id: string; display_id: number }[] }).orders;
  await page.request.post(`${MOCK}/__mock/orders/${order!.id}`, { data: { canceled: true } });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    `Order #${order!.display_id} was cancelled`,
  );
  await expect(page).toHaveTitle(/^Order cancelled/);
  await expect(
    page.getByText("This order was cancelled. Call us if you did not expect this."),
  ).toBeVisible();
  await expect(page.getByTestId("order-hero")).toHaveCount(0);
});

test("an empty cart cannot check out; no order shows no confirmation", async ({ page }) => {
  await page.goto("/checkout");
  await expect(page).toHaveURL(/\/cart$/);
  await page.goto("/order-confirmed");
  await expect(page.getByRole("heading", { name: "No recent order found" })).toBeVisible();
});

test("signing in right after a guest's order: signed in, the order stays, a new cart works", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  await newCustomer(request, phone);
  await toCheckout(page, isMobile);
  await contact(page, phone);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await address(page, "dhaka");
  await page.getByLabel(/I agree to the/).check();
  await placeOrder(page);
  await expect(page).toHaveURL(/\/order-confirmed$/);
  const number = await page.getByTestId("order-number").textContent();

  await signIn(page, phone, "/account");
  await page.goto("/order-confirmed");
  await expect(page.getByTestId("order-number")).toHaveText(number!);
  await toCheckout(page, isMobile);
  await expect(page.getByTestId("returning-customer-banner")).toHaveCount(0);
  await expect(page.getByTestId("summary-quantity")).toHaveText("×1");
  expect(await ordersFor(page, phone)).toHaveLength(1);
});

test("signing out clears the last order from the confirmation page", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  await newCustomer(request, phone);
  await signIn(page, phone, "/account");
  await toCheckout(page, isMobile);
  await contact(page, phone);
  await page.getByRole("radio", { name: /Home delivery/ }).check();
  await address(page, "dhaka");
  await page.getByLabel(/I agree to the/).check();
  await placeOrder(page);
  await expect(page).toHaveURL(/\/order-confirmed$/);
  const order = page.getByTestId("order-number");
  await expect(order).toBeVisible();
  await page.reload();
  await expect(order).toBeVisible();

  await page.goto("/account");
  await page.getByRole("button", { name: "Log Out" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  await page.goto("/order-confirmed");
  await expect(page.getByRole("heading", { name: "No recent order found" })).toBeVisible();
  await expect(order).toHaveCount(0);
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
      await typeArea(page, locale.area, locale.areaValue);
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

// Staff left both price boxes of a delivery option empty (issue 2021): never ৳0, never a dead end.
const clearPrices = async (page: Page, codes: string[]) => {
  const id = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await page.request.post(`${MOCK}/__mock/carts/${id}/no-price`, { data: { codes } });
};
const withoutPrice = async (page: Page, isMobile: boolean, codes: string[]) => {
  await addFromProductPage(page, PRODUCT, isMobile);
  await clearPrices(page, codes);
  await page.goto("/checkout");
};

test("no price outside Dhaka: Dhaka still orders, another district reads what to do", async ({
  page,
  isMobile,
}) => {
  await withoutPrice(page, isMobile, ["delivery-outside-dhaka"]);
  const home = page.getByRole("radio", { name: /Home delivery/ });
  await expect(home).toBeChecked();
  await expect(page.getByText(/outside$/)).toHaveCount(0);
  const refusal = page.getByText("We cannot deliver to this district right now.");
  await contact(page, newPhone());
  await address(page, "gazipur");
  await expect(refusal).toBeVisible();
  await page.getByLabel(/I agree/).check();
  await placeOrder(page);
  await expect(refusal).toHaveCount(1);
  await expect(page).toHaveURL(/\/checkout$/);

  await address(page, "dhaka");
  await expect(refusal).toHaveCount(0);
  await placeOrder(page);
  await expect(page).toHaveURL(/\/order-confirmed$/);
});

test("no option has a price: checkout says what to do, in English and Bangla", async ({
  page,
  isMobile,
}) => {
  const all = ["delivery-dhaka", "delivery-outside-dhaka", "store-pickup"];
  await withoutPrice(page, isMobile, all);
  await expect(
    page.getByText("Sorry, ordering on our website is not possible right now."),
  ).toBeVisible();
  await expect(page.locator('input[name="method"]')).toHaveCount(0);
  await page.goto("/bn/checkout");
  await expect(page.getByText("দুঃখিত, এই মুহূর্তে ওয়েবসাইটে অর্ডার নেওয়া যাচ্ছে না।")).toBeVisible();
});

test("the price is cleared while checkout is open: no order, and the text goes with store pickup", async ({
  page,
  isMobile,
}) => {
  await toCheckout(page, isMobile);
  await contact(page, newPhone());
  await address(page, "gazipur");
  await page.getByLabel(/I agree/).check();
  await clearPrices(page, ["delivery-outside-dhaka"]);
  await placeOrder(page);
  const refusal = page.getByText("We cannot deliver to this district right now.");
  await expect(refusal).toHaveCount(1);
  await expect(page).toHaveURL(/\/checkout$/);

  await page.getByRole("radio", { name: /Store Pickup/ }).check();
  await expect(refusal).toHaveCount(0);
});
