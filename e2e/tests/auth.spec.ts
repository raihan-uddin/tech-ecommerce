import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { accountGreeting, addFromProductPage } from "./helpers.ts";

// Sign-in pages (#214-#216) and /account on the mock Store API (E2E_MOCK=1), which follows the
// merged `phonepass` contract (#734, apps/backend/README.md): register, login by phone or email,
// 409 phone_taken, 401 generic, 429 + Retry-After after 5 failures, reset by email link
// ({identifier, locale}), sign out. EN and /bn; desktop and mobile (playwright projects).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
/** Test-only password for mock accounts (matches the 10+ characters with a digit rule). */
const PASSWORD = `camera-${"pass"}1`;
const NEW_PASSWORD = PASSWORD.replace("pass", "fresh");

/** A fresh mobile number per test (tests run in parallel against one mock). */
const newPhone = () => `018${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/** An existing customer, created straight on the mock (not through the page under test). */
async function customer(request: APIRequestContext, phone: string, email?: string) {
  const reg = await request.post(`${MOCK}/auth/customer/phonepass/register`, {
    data: { phone, password: PASSWORD, ...(email ? { email } : {}) },
  });
  const { token } = (await reg.json()) as { token: string };
  await request.post(`${MOCK}/store/customers`, {
    // The publishable key matters on a real backend (the mock ignores it).
    headers: {
      authorization: `Bearer ${token}`,
      "x-publishable-api-key": process.env.MEDUSA_PUBLISHABLE_KEY ?? "pk_mock",
    },
    data: { first_name: "Karim", last_name: "", ...(email ? { email } : {}) },
  });
}

const L = {
  en: { phone: "Mobile number", password: "Password", signIn: "Sign in" },
  bn: { phone: "মোবাইল নম্বর", password: "পাসওয়ার্ড", signIn: "লগইন" },
};

async function signIn(page: Page, identifier: string, password = PASSWORD, l = L.en) {
  await page.getByRole("textbox", { name: l.phone }).fill(identifier);
  await page.getByLabel(l.password).fill(password);
  await page.getByRole("button", { name: l.signIn, exact: true }).click();
}

const sessionCookie = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === "tn_auth");
/** Issue 788: the flag the header reads in the browser (no customer data in it). */
const flagCookie = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === "tn_signed_in");

/** The header's account entry: the main bar on desktop, the first row of the menu on phones. */
async function accountEntry(page: Page, isMobile: boolean, menu = "Menu") {
  if (!isMobile) return page.locator("header").getByRole("link", { name: /^(Account|অ্যাকাউন্ট)/ });
  await page.locator("header").getByRole("button", { name: menu }).click();
  return page.locator("dialog#mobile-menu > a").first();
}

test("register: new account, signed in, back to the page that sent you", async ({ page }) => {
  const phone = newPhone();
  await page.goto("/account/register?next=/cart");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await page.getByLabel("First name").fill("Rahim");
  await page.getByLabel("Mobile number").fill(`+880 ${phone.slice(1)}`);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(PASSWORD);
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
  await page.getByRole("textbox", { name: "Password", exact: true }).fill("short1");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Please enter a valid 11-digit mobile number")).toBeVisible();
  await expect(page.getByText("Use at least 10 characters, with a number.")).toBeVisible();
  await expect(page.getByText("Please accept the terms to create your account.")).toBeVisible();
  await expect(page.getByLabel("First name")).toBeFocused();

  await page.getByLabel("First name").fill("Rahim");
  await page.getByLabel("Mobile number").fill(phone);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(PASSWORD);
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("This number already has an account.")).toBeVisible();
  await page.getByRole("link", { name: "Sign in instead" }).click();
  await expect(page).toHaveURL(/\/account\/login\?/);
  await expect(page.getByRole("textbox", { name: "Mobile number" })).toHaveValue(phone);
});

test("register: an email in use says what to do, keeps what was typed, then works without it", async ({
  page,
  request,
}) => {
  const email = `used-${Date.now()}@example.test`;
  await customer(request, newPhone(), email);
  const phone = newPhone();
  await page.goto("/account/register");
  await page.getByLabel("First name").fill("Rahim");
  await page.getByLabel("Mobile number").fill(phone);
  await page.getByLabel("Email (optional)").fill(email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(PASSWORD);
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole("button", { name: "Create account" }).click();
  const notice = page.getByRole("alert").filter({ hasText: /If you already have an account/ });
  await expect(notice).toContainText(/sign in or reset/);
  await expect(notice.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  await expect(notice.getByRole("link", { name: "Forgot password?" })).toBeVisible();
  await expect(page.getByLabel("First name")).toHaveValue("Rahim");
  await expect(page.getByRole("textbox", { name: "Password", exact: true })).toHaveValue(PASSWORD);
  // Left out: the same number and password make the account at once, and the next page says so.
  await page.getByLabel("Email (optional)").fill("");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  await expect(page.getByText("Your account is ready.")).toBeVisible();
  expect(await sessionCookie(page)).toBeTruthy();
});

test("/bn register: a taken number in Bangla", async ({ page, request }) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/bn/account/register");
  await page.getByLabel("নামের প্রথম অংশ").fill("রহিম");
  await page.getByLabel("মোবাইল নম্বর").fill(phone);
  await page.getByRole("textbox", { name: "পাসওয়ার্ড", exact: true }).fill(PASSWORD);
  await page.locator('input[name="terms"]').check();
  await page.getByRole("button", { name: "অ্যাকাউন্ট খুলুন" }).click();
  await expect(page.getByText("এই নম্বরে আগেই একটি অ্যাকাউন্ট আছে।")).toBeVisible();
  await expect(page.getByRole("link", { name: "লগইন করুন" })).toHaveAttribute(
    "href",
    /^\/bn\/account\/login\?/,
  );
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
  // The customer's own cart answers only them (their session's token).
  expect((await request.get(`${MOCK}/store/carts/${cartId}`)).status()).toBe(409);
  const token = (await sessionCookie(page))!.value;
  const res = await request.get(`${MOCK}/store/carts/${cartId}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const cart = (await res.json()) as { cart: { customer_id: string | null } };
  expect(cart.cart.customer_id).toMatch(/^cus_/);
});

test("the session ended with a cart open: the products stay, in a cart of the next shopper's own", async ({
  page,
  request,
  isMobile,
}) => {
  const [first, second] = [newPhone(), newPhone()];
  await customer(request, first);
  await customer(request, second);
  const cartId = async () =>
    (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await page.goto("/account/login?next=/cart");
  await signIn(page, first);
  await page.waitForURL((u) => u.pathname === "/cart");
  const theirs = await cartId();
  const token = (await sessionCookie(page))!.value;
  await request.post(`${MOCK}/store/carts/${theirs}`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      email: "first@example.test",
      shipping_address: {
        first_name: "Anika",
        address_1: "Shapla Villa 9",
        phone: first,
        city: "Dhaka",
      },
    },
  });

  // The session expires; the cart cookie stays. Straight to checkout: products, no address.
  await page.context().clearCookies({ name: /^tn_(auth|signed_in)$/ });
  await page.goto("/checkout");
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.getByLabel("Full name")).toHaveValue("");
  await expect(page.getByLabel("Mobile number")).toHaveValue("");
  expect(await page.content()).not.toMatch(/Anika|Shapla Villa|first@example/);
  const guests = await cartId();
  expect(guests).not.toBe(theirs);
  await page.goto("/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
  expect(await cartId()).toBe(guests);

  // Another customer signs in on the browser that still holds the first one's cart.
  await page.context().addCookies([{ name: "tn_cart", value: theirs, url: page.url() }]);
  await page.goto("/account/login?next=/cart");
  await signIn(page, second);
  await page.waitForURL((u) => u.pathname === "/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
  expect(await cartId()).not.toBe(theirs);
  const own = await request.get(`${MOCK}/store/carts/${theirs}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(((await own.json()) as { cart: { email: string } }).cart.email).toBe("first@example.test");
});

test("sign in by email; a wrong password is generic; 5 failures ask to wait", async ({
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
  // Four more failures straight on the backend, by phone: phone and email share the count.
  for (let i = 0; i < 4; i++) {
    await request.post(`${MOCK}/auth/customer/phonepass`, {
      data: { identifier: phone, password: "wrong-pass-1" },
    });
  }
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // The mock's Retry-After is 900 seconds.
  await expect(
    page.getByText("Too many attempts. Please wait 15 minutes and try again."),
  ).toBeVisible();
  expect(await sessionCookie(page)).toBeUndefined();
});

test("/bn sign in: Bangla UI, generic error and wait message in Bangla", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/bn/account/login");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^.+-এ লগইন করুন$/);
  await signIn(page, phone, "wrong-pass-1", L.bn);
  await expect(
    page.getByText("মোবাইল নম্বর বা ইমেইল এবং পাসওয়ার্ড মেলেনি। আবার চেষ্টা করুন।"),
  ).toBeVisible();
  await page.getByLabel("পাসওয়ার্ড").fill(PASSWORD);
  await page.getByRole("button", { name: "লগইন", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/bn");

  const other = newPhone();
  await customer(request, other);
  for (let i = 0; i < 5; i++) {
    await request.post(`${MOCK}/auth/customer/phonepass`, {
      data: { identifier: other, password: "wrong-pass-1" },
    });
  }
  await page.context().clearCookies();
  await page.goto("/bn/account/login");
  await signIn(page, other, PASSWORD, L.bn);
  await expect(
    page.getByText("অনেকবার চেষ্টা করা হয়েছে। 15 মিনিট পরে আবার চেষ্টা করুন।"),
  ).toBeVisible();
});

test("forgot password by email, then a new password; the link works once", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const email = `${phone}@example.com`;
  await customer(request, phone, email);
  await page.goto("/account/forgot-password");
  // An account without an email cannot get a new password yet (#2000): the page says so.
  await expect(
    page.getByText(
      /No email on your account\? Contact us\. We call the mobile number of your account/,
    ),
  ).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: /^Call / })).toHaveAttribute(
    "href",
    /^tel:/,
  );
  // Style C shows the emailed-link steps.
  await expect(page.getByRole("link", { name: "Back to login" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Password reset steps" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(
    page.getByText(/If an account uses this email, a reset link is on its way/),
  ).toBeVisible();

  const sent = (await (await request.get(`${MOCK}/__mock/reset-token?email=${email}`)).json()) as {
    token: string;
    locale: string;
  };
  expect(sent.locale).toBe("en");
  const res = await page.goto(`/account/reset-password?token=${sent.token}`);
  // L3: the token never leaves as a referrer, and is taken out of the address bar.
  expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(page).toHaveURL((u) => u.pathname === "/account/reset-password" && !u.search);
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Confirm new password").fill("new-camera-3");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("The passwords don't match.")).toBeVisible();
  await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("Password updated. You can sign in now.")).toBeVisible();

  await page.locator("main").getByRole("link", { name: "Sign in", exact: true }).last().click();
  await signIn(page, phone, NEW_PASSWORD);
  await page.waitForURL((u) => u.pathname === "/");

  // Used once: the same link is now expired.
  await page.context().clearCookies();
  await page.goto(`/account/reset-password?token=${sent.token}`);
  await page.getByLabel("New password", { exact: true }).fill("another-pass-4");
  await page.getByLabel("Confirm new password").fill("another-pass-4");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("This reset link has expired or was already used.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();
});

for (const [prefix, labels] of [
  [
    "",
    {
      password: "New password",
      confirm: "Confirm new password",
      save: "Save new password",
      text: "We could not finish the password reset. Request a new reset link and try again.",
      again: "Request a new link",
    },
  ],
  [
    "/bn",
    {
      password: "নতুন পাসওয়ার্ড",
      confirm: "নতুন পাসওয়ার্ড আবার দিন",
      save: "নতুন পাসওয়ার্ড সেভ করুন",
      text: "পাসওয়ার্ড রিসেট সম্পূর্ণ করা যায়নি। নতুন রিসেট লিংক নিয়ে আবার চেষ্টা করুন।",
      again: "নতুন লিংক নিন",
    },
  ],
] as const) {
  test(`${prefix || "/"} a reset the shop could not finish: the page asks for a new link`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const email = `${phone}@example.com`;
    await customer(request, phone, email);
    await request.post(`${MOCK}/auth/customer/phonepass/reset-password`, {
      data: { identifier: email },
    });
    const { token } = (await (
      await request.get(`${MOCK}/__mock/reset-token?email=${email}`)
    ).json()) as { token: string };
    expect((await request.get(`${MOCK}/__mock/reset-fails?token=${token}`)).status()).toBe(200);
    await page.goto(`${prefix}/account/reset-password?token=${token}`);
    await page.getByLabel(labels.password, { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel(labels.confirm).fill(NEW_PASSWORD);
    await page.getByRole("button", { name: labels.save }).click();
    await expect(page.getByText(labels.text)).toBeVisible();
    await expect(page.getByRole("link", { name: labels.again })).toHaveAttribute(
      "href",
      `${prefix}/account/forgot-password`,
    );
    await expect(page.getByRole("button", { name: labels.save })).toHaveCount(0);
  });
}

test("/bn forgot password: the link is asked for in Bangla; the reset page is Bangla", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const email = `${phone}@example.com`;
  await customer(request, phone, email);
  await page.goto("/bn/account/forgot-password");
  await expect(page.getByRole("heading", { name: "পাসওয়ার্ড রিসেট করুন" })).toBeVisible();
  await page.getByLabel("ইমেইল").fill(email);
  await page.getByRole("button", { name: "রিসেট লিংক পাঠান" }).click();
  await expect(page.getByText(/এই ইমেইলে কোনো অ্যাকাউন্ট থাকলে/)).toBeVisible();
  const sent = (await (await request.get(`${MOCK}/__mock/reset-token?email=${email}`)).json()) as {
    token: string;
    locale: string;
  };
  expect(sent.locale).toBe("bn");
  const res = await page.goto(`/bn/account/reset-password?token=${sent.token}`);
  expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(page).toHaveURL((u) => u.pathname === "/bn/account/reset-password" && !u.search);
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
});

test("an unknown email gets the same answer", async ({ page }) => {
  await page.goto("/account/forgot-password");
  await page.getByLabel("Email").fill(`nobody-${newPhone()}@example.com`);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/If an account uses this email/)).toBeVisible();
});

test("/account: signed out goes to login and back; shows the customer; sign out", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/account");
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/account");
  await expect(
    page.getByRole("link", { name: "Track an order without signing in" }),
  ).toHaveAttribute("href", "/track-order");
  await signIn(page, phone);
  await page.waitForURL((u) => u.pathname === "/account");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(accountGreeting("Karim"));
  await expect(page.locator("main")).toContainText(phone);
  // Issue 788: the header says "My Account" on a cached page too; its HTML is the signed-out one.
  expect(await flagCookie(page)).toMatchObject({ value: "1", httpOnly: false });
  expect(await (await page.request.get("/")).text()).toContain(">Sign in<");
  await page.goto("/");
  const entry = await accountEntry(page, isMobile);
  await expect(entry).toContainText("My Account");
  await expect(entry).toHaveAttribute("href", "/account");
  await page.evaluate(() => localStorage.setItem("tn_recent_searches", '["ip camera"]'));
  await page.goto("/account");
  await page.getByRole("button", { name: "Log Out" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  expect(await sessionCookie(page)).toBeUndefined();
  expect(await flagCookie(page)).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem("tn_recent_searches"))).toBeNull();
  await expect(await accountEntry(page, isMobile)).toContainText(
    isMobile ? "Login / Register" : "Sign in",
  );
  await page.goto("/account");
  await page.waitForURL((u) => u.pathname === "/account/login");
});

test("/bn/account: Bangla, and a stale session cookie does not loop", async ({
  page,
  request,
  baseURL,
  isMobile,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  // An expired or unknown session: /account sends to login, and login shows the form.
  await page.context().addCookies([
    { name: "tn_auth", value: "jwt_gone", url: baseURL! },
    { name: "tn_signed_in", value: "1", url: baseURL! },
  ]);
  await page.goto("/bn/account");
  await page.waitForURL((u) => u.pathname === "/bn/account/login");
  // Issue 788: the ended session's flag goes too, so the header stops saying "My Account".
  await expect.poll(() => flagCookie(page)).toBeUndefined();
  await expect.poll(() => sessionCookie(page)).toBeUndefined();
  await signIn(page, phone, PASSWORD, L.bn);
  await page.waitForURL((u) => u.pathname === "/bn/account");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(accountGreeting("Karim", "bn"));
  await expect(await accountEntry(page, isMobile, "মেনু")).toContainText("আমার অ্যাকাউন্ট");
  if (isMobile) await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "লগআউট" }).click();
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

test("next rejects encoded open-redirect variants (issue 789)", async ({ page, request }) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/account/login?next=%2F%252fevil.example.com");
  const origin = new URL(page.url()).origin;
  await signIn(page, phone);
  await page.waitForURL((u) => u.pathname === "/");
  expect(new URL(page.url()).origin).toBe(origin);
});

test("signed-out account visit keeps its query string through login and back (issue 789)", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/account/orders?status=shipped&q=hikvision");
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe(
    "/account/orders?status=shipped&q=hikvision",
  );
  await signIn(page, phone);
  await page.waitForURL(
    (u) =>
      u.pathname === "/account/orders" &&
      u.searchParams.get("status") === "shipped" &&
      u.searchParams.get("q") === "hikvision",
  );
});

test("/bn signed-out account visit keeps its query string through login (issue 789)", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  await customer(request, phone);
  await page.goto("/bn/account/quotations?done=quoted&number=Q-42");
  await page.waitForURL((u) => u.pathname === "/bn/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe(
    "/bn/account/quotations?done=quoted&number=Q-42",
  );
  await signIn(page, phone, PASSWORD, L.bn);
  await page.waitForURL(
    (u) =>
      u.pathname === "/bn/account/quotations" &&
      u.searchParams.get("done") === "quoted" &&
      u.searchParams.get("number") === "Q-42",
  );
});
