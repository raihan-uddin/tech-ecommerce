import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Sign-in pages (#214-#216) on the mock Store API (E2E_MOCK=1), which follows the `phonepass`
// contract agreed for #213: register, login (phone or email), 409 phone_taken, 429 after 5
// failures, reset by email link only.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PASSWORD = "camera-pass1";

/** A fresh mobile number per test (tests run in parallel against one mock). */
const newPhone = () => `018${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/** An existing customer, created straight on the mock (not through the page under test). */
async function customer(request: APIRequestContext, phone: string, email?: string) {
  const reg = await request.post(`${MOCK}/auth/customer/phonepass/register`, {
    data: { phone, password: PASSWORD, ...(email ? { email } : {}) },
  });
  const { token } = (await reg.json()) as { token: string };
  await request.post(`${MOCK}/store/customers`, {
    headers: { authorization: `Bearer ${token}` },
    data: { first_name: "Karim", last_name: "", phone, ...(email ? { email } : {}) },
  });
}

async function signIn(page: Page, identifier: string, password = PASSWORD) {
  await page.getByRole("textbox", { name: "Mobile number" }).fill(identifier);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

const sessionCookie = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === "tn_auth");

test("register: new account, signed in, back to the page that sent you", async ({ page }) => {
  const phone = newPhone();
  await page.goto("/account/register?next=/cart");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await page.getByLabel("First name").fill("Rahim");
  await page.getByLabel("Mobile number").fill(`+880 ${phone.slice(1)}`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL((u) => u.pathname === "/cart");
  const cookie = await sessionCookie(page);
  expect(cookie?.httpOnly).toBe(true);
  // Signed in: the login page sends you on.
  await page.goto("/account/login");
  await page.waitForURL((u) => u.pathname === "/");
});

test("register: validation, then a taken number links to sign in with it", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/account/register");
  await page.getByLabel("Mobile number").fill("0171");
  await page.getByLabel("Password").fill("short1");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Please enter a valid 11-digit mobile number")).toBeVisible();
  await expect(page.getByText("Use at least 10 characters, with a number.")).toBeVisible();
  await expect(page.getByText("Please accept the terms to create your account.")).toBeVisible();
  await expect(page.getByLabel("First name")).toBeFocused();

  await page.getByLabel("First name").fill("Rahim");
  await page.getByLabel("Mobile number").fill(phone);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("This number already has an account.")).toBeVisible();
  await page.getByRole("link", { name: "Sign in instead" }).click();
  await expect(page).toHaveURL(/\/account\/login\?/);
  await expect(page.getByRole("textbox", { name: "Mobile number" })).toHaveValue(phone);
});

test("sign in by phone hands the guest cart to the customer", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await page.goto("/account/login?next=/cart");
  await signIn(page, phone);
  await page.waitForURL((u) => u.pathname === "/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  const cart = (await (await request.get(`${MOCK}/store/carts/${cartId}`)).json()) as {
    cart: { customer_id: string | null };
  };
  expect(cart.cart.customer_id).toMatch(/^cus_/);
});

test("sign in by email; a wrong password is generic; 5 failures are rate limited", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const email = `${phone}@example.com`;
  await customer(request, phone, email);
  await page.goto("/account/login");
  await page.getByText("Email", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "Email" })).toBeChecked();
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByLabel("Password").fill("wrong-pass-1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByText("The mobile number or email and password don't match. Please try again."),
  ).toBeVisible();
  // What was typed stays (no form reset).
  await expect(page.getByRole("textbox", { name: "Email" })).toHaveValue(email);
  // Four more failures straight on the backend (its limit is 5 in 15 minutes); the page's job is
  // only to show the 429 as the rate message.
  for (let i = 0; i < 4; i++) {
    await request.post(`${MOCK}/auth/customer/phonepass`, {
      data: { email, password: "wrong-pass-1" },
    });
  }
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText(/Too many attempts/)).toBeVisible();
  expect(await sessionCookie(page)).toBeUndefined();
});

test("forgot password by email, then a new password; the link works once", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const email = `${phone}@example.com`;
  await customer(request, phone, email);
  await page.goto("/account/forgot-password");
  // Phone-only accounts reset at the showroom: the page says so, with the hotline.
  await expect(page.getByText(/No email on your account\? Call or visit us/)).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: /^Call / })).toHaveAttribute(
    "href",
    /^tel:/,
  );
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(
    page.getByText(/If an account uses this email, a reset link is on its way/),
  ).toBeVisible();

  const { token } = (await (
    await request.get(`${MOCK}/__mock/reset-token?email=${email}`)
  ).json()) as {
    token: string;
  };
  await page.goto(`/account/reset-password?token=${token}`);
  await page.getByLabel("New password", { exact: true }).fill("new-camera-2");
  await page.getByLabel("Confirm new password").fill("new-camera-3");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("The passwords don't match.")).toBeVisible();
  await page.getByLabel("Confirm new password").fill("new-camera-2");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("Password updated. You can sign in now.")).toBeVisible();

  await page.locator("main").getByRole("link", { name: "Sign in", exact: true }).last().click();
  await signIn(page, phone, "new-camera-2");
  await page.waitForURL((u) => u.pathname === "/");

  // Used once: the same link is now expired.
  await page.context().clearCookies();
  await page.goto(`/account/reset-password?token=${token}`);
  await page.getByLabel("New password", { exact: true }).fill("another-pass-4");
  await page.getByLabel("Confirm new password").fill("another-pass-4");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("This reset link has expired or was already used.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();
});

test("an unknown email gets the same answer", async ({ page }) => {
  await page.goto("/account/forgot-password");
  await page.getByLabel("Email").fill(`nobody-${newPhone()}@example.com`);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/If an account uses this email/)).toBeVisible();
});

test("/bn sign in: Bangla UI and the generic error in Bangla", async ({ page, request }) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/bn/account/login");
  await expect(page.getByRole("heading", { name: "আপনার অ্যাকাউন্টে লগইন করুন" })).toBeVisible();
  await page.getByRole("textbox", { name: "মোবাইল নম্বর" }).fill(phone);
  await page.getByLabel("পাসওয়ার্ড").fill("wrong-pass-1");
  await page.getByRole("button", { name: "লগইন", exact: true }).click();
  await expect(
    page.getByText("মোবাইল নম্বর বা ইমেইল এবং পাসওয়ার্ড মেলেনি। আবার চেষ্টা করুন।"),
  ).toBeVisible();
  await page.getByLabel("পাসওয়ার্ড").fill(PASSWORD);
  await page.getByRole("button", { name: "লগইন", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/bn");
});

test("next cannot leave the site", async ({ page, request }) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/account/login?next=//evil.example.com");
  const origin = new URL(page.url()).origin;
  await signIn(page, phone);
  // Signed in and sent home on this site, not to the other host.
  await page.waitForURL((u) => u.pathname === "/");
  expect(new URL(page.url()).origin).toBe(origin);
});
