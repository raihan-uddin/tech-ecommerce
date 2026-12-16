import { expect, test, type Locator, type Page } from "@playwright/test";

// Issue 1311: a failed submit keeps every value the shopper typed (the valid fields and the
// invalid one, so it can be corrected), an error goes as soon as its field is edited, an empty
// optional field has no error, the mobile number stops at a BD number's digits, and "Needed by"
// is today (Dhaka) or later. Fields are found by name, so the same checks run on /bn. Mock Store
// API (E2E_MOCK=1): i = 0 Dahua IPC2100-2MP is out of stock; i = 1 has a price alert row.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const OOS = "/dahua-ipc2100-2mp";
const ALERT = "/uniview-ipc2101-3mp";

/** "YYYY-MM-DD" in Bangladesh, `days` from now. */
const dhakaDate = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(
    new Date(Date.now() + days * 86_400_000),
  );

const field = (scope: Locator, name: string) => scope.locator(`[name="${name}"]`);
const invalid = (scope: Locator, name: string) =>
  expect(field(scope, name)).toHaveAttribute("aria-invalid", "true");
const valid = (scope: Locator, name: string) =>
  expect(field(scope, name)).not.toHaveAttribute("aria-invalid", "true");

async function openRequest(page: Page, prefix: string) {
  await page.goto(`${prefix}${OOS}`);
  await page.locator('#notify [aria-haspopup="dialog"]').click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const prefix of ["", "/bn"]) {
  const on = prefix ? " (/bn)" : "";

  test(`request: only the mobile is wrong; every value stays, the mobile keeps what was typed${on}`, async ({
    page,
  }) => {
    const dialog = await openRequest(page, prefix);
    const typed = {
      quantity: "3",
      needed_by: dhakaDate(7),
      name: "Rahim Uddin",
      email: "rahim@example.com",
      company: "ACME Ltd",
      note: "For the new office",
    };
    for (const [name, value] of Object.entries(typed)) await field(dialog, name).fill(value);
    await field(dialog, "phone").fill("0171234");
    await dialog.locator('button[type="submit"]').click();

    await invalid(dialog, "phone");
    await expect(field(dialog, "phone")).toHaveValue("0171234");
    for (const [name, value] of Object.entries(typed)) {
      await expect(field(dialog, name)).toHaveValue(value);
      await valid(dialog, name);
    }

    // Corrected: the error goes as the field is edited, and the request is sent.
    await field(dialog, "phone").fill("01712345678");
    await valid(dialog, "phone");
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog.locator('button[type="submit"]')).toHaveCount(0);
  });

  test(`request: an error goes when its field is edited; an empty optional email has none${on}`, async ({
    page,
  }) => {
    const dialog = await openRequest(page, prefix);
    await field(dialog, "phone").fill("01712345678");
    await dialog.locator('button[type="submit"]').click();
    await invalid(dialog, "name");
    await valid(dialog, "email");
    await expect(field(dialog, "phone")).toHaveValue("01712345678");
    await field(dialog, "name").pressSequentially("R");
    await valid(dialog, "name");
  });

  test(`request: needed by is today to two years ahead in Dhaka; other dates are refused and kept${on}`, async ({
    page,
  }) => {
    const dialog = await openRequest(page, prefix);
    await expect(field(dialog, "needed_by")).toHaveAttribute("min", dhakaDate());
    // At most two years ahead (review of #1311).
    const today = dhakaDate();
    const latest = `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`;
    await expect(field(dialog, "needed_by")).toHaveAttribute("max", latest);
    for (const [name, value] of Object.entries({ name: "Rahim", phone: "01712345678" })) {
      await field(dialog, name).fill(value);
    }
    // Typing past `min` is still possible: the server refuses it.
    await field(dialog, "needed_by").fill(dhakaDate(-1));
    await dialog.locator('button[type="submit"]').click();
    await invalid(dialog, "needed_by");
    await expect(field(dialog, "needed_by")).toHaveValue(dhakaDate(-1));
    await expect(field(dialog, "name")).toHaveValue("Rahim");
    await field(dialog, "needed_by").fill(`${Number(latest.slice(0, 4)) + 1}${latest.slice(4)}`);
    await dialog.locator('button[type="submit"]').click();
    await invalid(dialog, "needed_by");
    await field(dialog, "needed_by").fill(dhakaDate());
    await valid(dialog, "needed_by");
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog.locator('button[type="submit"]')).toHaveCount(0);
  });

  test(`mobile stops at a BD number's digits${on}`, async ({ page }) => {
    const dialog = await openRequest(page, prefix);
    await field(dialog, "phone").pressSequentially("01712345678999999999");
    await expect(field(dialog, "phone")).toHaveValue("01712345678");
  });

  test(`notify me: a wrong email keeps both values; the error goes on edit${on}`, async ({
    page,
  }) => {
    await page.goto(`${prefix}${OOS}#notify`);
    const form = page.locator("#notify form");
    await field(form, "email").fill("rahim@");
    await field(form, "phone").fill("01712345678");
    await form.locator('button[type="submit"]').click();
    await invalid(form, "email");
    await expect(field(form, "email")).toHaveValue("rahim@");
    await expect(field(form, "phone")).toHaveValue("01712345678");
    await field(form, "email").pressSequentially("example.com");
    await valid(form, "email");
  });

  test(`price alert: a price that is too high keeps both values${on}`, async ({ page }) => {
    await page.goto(`${prefix}${ALERT}`);
    const form = page.getByTestId("price-alert");
    await field(form, "target_amount").fill("999999");
    await field(form, "email").fill("rahim@example.com");
    await form.locator('button[type="submit"]').click();
    await invalid(form, "target_amount");
    await expect(field(form, "target_amount")).toHaveValue("999999");
    await expect(field(form, "email")).toHaveValue("rahim@example.com");
  });

  test(`contact: a short message keeps every value${on}`, async ({ page }) => {
    await page.goto(`${prefix}/contact`);
    const form = page.locator("main form").filter({ has: page.locator('[name="message"]') });
    await field(form, "name").fill("Rahim Uddin");
    await field(form, "phone").fill("01712345678");
    await field(form, "email").fill("rahim@example.com");
    await field(form, "order_number").fill("1042");
    await field(form, "message").fill("Hi");
    await form.locator('button[type="submit"]').click();
    await invalid(form, "message");
    await expect(field(form, "name")).toHaveValue("Rahim Uddin");
    await expect(field(form, "phone")).toHaveValue("01712345678");
    await expect(field(form, "email")).toHaveValue("rahim@example.com");
    await expect(field(form, "order_number")).toHaveValue("1042");
    await expect(field(form, "message")).toHaveValue("Hi");
  });
}
