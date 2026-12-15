import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

// Inline mobile-number check on blur (#1292) across the five forms outside checkout/auth:
// Track order, Contact, Account -> Profile (when adding a phone), Account -> Address book,
// and Product out-of-stock Notify me + Request this product. Desktop and mobile, EN and /bn.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PASSWORD = `camera-${"pass"}1`;
const PK = { "x-publishable-api-key": process.env.MEDUSA_PUBLISHABLE_KEY ?? "pk_mock" };
const OOS = "/dahua-ipc2100-2mp";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/**
 * Verifies PhoneInput blur validation on one form:
 * 1. If optional, leaving it empty shows no error.
 * 2. Typing "0160000000" and blurring shows `errorText` with aria-invalid="true" and
 *    aria-describedby pointing at the error element.
 * 3. Fixing it to "01712345678" clears the error immediately.
 * 4. Typing "+880 1712-345678" and blurring tidies the value to "01712345678".
 */
async function checkPhoneBlur(
  scope: Locator | Page,
  phone: Locator,
  otherField: Locator,
  errorText: string,
  { optional = false } = {},
) {
  if (optional) {
    await phone.focus();
    await otherField.focus();
    await expect(scope.getByText(errorText)).toHaveCount(0);
    await expect(phone).not.toHaveAttribute("aria-invalid");
  }

  await phone.fill("");
  await phone.pressSequentially("0160000000");
  await otherField.focus();
  const err = scope.getByText(errorText);
  await expect(err).toBeVisible();
  await expect(phone).toHaveAttribute("aria-invalid", "true");
  const errId = await err.getAttribute("id");
  expect(errId).toBeTruthy();
  await expect(phone).toHaveAttribute("aria-describedby", new RegExp(`\\b${errId}\\b`));

  await phone.fill("");
  await phone.pressSequentially("01712345678");
  await expect(err).toHaveCount(0);
  await expect(phone).not.toHaveAttribute("aria-invalid");

  await phone.fill("");
  await phone.pressSequentially("+880 1712-345678");
  await otherField.focus();
  await expect(phone).toHaveValue("01712345678");
  await expect(err).toHaveCount(0);
  await expect(phone).not.toHaveAttribute("aria-invalid");
}

async function createCustomer(request: APIRequestContext, phone: string) {
  const reg = await request.post(`${MOCK}/auth/customer/phonepass/register`, {
    data: { phone, password: PASSWORD },
  });
  const { token } = (await reg.json()) as { token: string };
  await request.post(`${MOCK}/store/customers`, {
    headers: { ...PK, authorization: `Bearer ${token}` },
    data: { first_name: "Karim", last_name: "Ahmed" },
  });
}

async function signInWithPhone(page: Page, phone: string, next: string) {
  await page.goto(`/account/login?next=${encodeURIComponent(next)}`);
  await page.getByRole("textbox", { name: "Mobile number" }).fill(phone);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === next, { waitUntil: "domcontentloaded" });
}

test("track order: inline mobile-number check on blur (EN and /bn)", async ({ page }) => {
  await page.goto("/track-order");
  const main = page.locator("main");
  await checkPhoneBlur(
    main,
    main.getByRole("textbox", { name: "Phone number" }),
    main.getByRole("textbox", { name: "Order ID" }),
    "Please enter a valid 11-digit mobile number",
  );

  await page.goto("/bn/track-order");
  await checkPhoneBlur(
    main,
    main.getByRole("textbox", { name: "মোবাইল নম্বর" }),
    main.getByRole("textbox", { name: "অর্ডার নম্বর" }),
    "সঠিক 11 সংখ্যার মোবাইল নম্বর দিন",
  );
});

test("contact: inline mobile-number check on blur (optional when empty)", async ({ page }) => {
  await page.goto("/contact");
  const main = page.locator("main");
  await checkPhoneBlur(
    main,
    main.getByRole("textbox", { name: "Mobile number" }),
    main.getByLabel("Email"),
    "Enter a valid mobile number (01XXXXXXXXX)",
    { optional: true },
  );
});

test("account profile: inline mobile-number check on blur when adding a phone", async ({
  page,
  request,
}) => {
  const email = `nophone-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  await request.post(`${MOCK}/__mock/customer-without-phone`, {
    data: { email, password: PASSWORD, first_name: "Nadia", last_name: "Islam" },
  });
  await page.goto("/account/login?next=%2Faccount%2Fprofile");
  await page.getByText("Email", { exact: true }).click();
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/account/profile", {
    waitUntil: "domcontentloaded",
  });

  const main = page.locator("main");
  await checkPhoneBlur(
    main,
    main.getByRole("textbox", { name: "Mobile number" }),
    main.getByLabel("First name"),
    "Please enter a valid 11-digit mobile number",
    { optional: true },
  );
});

test("account address book: inline mobile-number check on blur", async ({ page, request }) => {
  const phone = newPhone();
  await createCustomer(request, phone);
  await signInWithPhone(page, phone, "/account/addresses");
  const main = page.locator("main");
  await main.getByRole("link", { name: "Add new address" }).click();
  await page.waitForURL((u) => u.searchParams.has("add"));

  const form = main.locator("form").filter({ hasText: "Save Address" });
  await checkPhoneBlur(
    form,
    form.getByLabel("Mobile", { exact: true }),
    form.getByLabel("Full name"),
    "Please enter a valid 11-digit mobile number",
  );
});

test("notify me and request this product: inline mobile-number check on blur", async ({ page }) => {
  await page.goto(OOS);
  const main = page.locator("main");

  // Notify me (optional mobile field)
  await main.getByRole("button", { name: "Notify me when available" }).click();
  const notifyForm = main.getByRole("form", { name: "Get an email when it's back" });
  await checkPhoneBlur(
    notifyForm,
    notifyForm.getByLabel("Mobile number (optional)"),
    notifyForm.getByLabel("Email"),
    "Enter a valid mobile number (01XXXXXXXXX)",
    { optional: true },
  );

  // Request this product (required mobile field in modal)
  await main
    .getByRole("button", { name: /Request this product/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await checkPhoneBlur(
    dialog,
    dialog.getByLabel("Mobile number"),
    dialog.getByLabel("Your name"),
    "Enter a valid mobile number (01XXXXXXXXX)",
  );
});
