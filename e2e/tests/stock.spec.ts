import { expect, test } from "@playwright/test";

// Stock states UI (#184-#187) on the mock Store API (E2E_MOCK=1). /dahua-ipc2100-2mp is out of
// stock (i=0) with a card price; the mock's demand routes fail for names/emails starting "fail".
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const OOS = "/dahua-ipc2100-2mp";

test("out of stock: panel, no discount signals, similar in stock only, no Add to cart", async ({
  page,
}) => {
  await page.goto(OOS);
  const main = page.locator("main");
  await expect(main.getByText("Out of stock right now")).toBeVisible();
  await expect(main.getByRole("button", { name: "Add to Cart", exact: true })).toHaveCount(0);
  // No former price or discount badge for the out-of-stock product itself.
  await expect(main.locator("section").first().locator("s")).toHaveCount(0);
  const similar = page.getByRole("region", { name: "Similar & in stock now" });
  await expect(similar.getByRole("listitem")).toHaveCount(3);
  await expect(similar.getByRole("button", { name: /^Add .* to cart$/ }).first()).toBeVisible();
  // Nothing widens the page past the viewport (phones zoom out instead, so compare to the
  // configured width, not innerWidth).
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
});

test("notify me: validation, then success", async ({ page }) => {
  await page.goto(OOS);
  const main = page.locator("main");
  await main.getByRole("button", { name: "Notify me when available" }).click();
  const form = page.getByRole("form", { name: "Get an email when it's back" });
  await expect(form.getByLabel("Email")).toBeFocused();
  await form.getByLabel("Email").fill("nope");
  await form.getByLabel("Mobile number (optional)").fill("0171234");
  await form.getByRole("button", { name: "Notify me" }).click();
  await expect(form.getByText("Enter a valid email address")).toBeVisible();
  await expect(form.getByText("Enter a valid mobile number (01XXXXXXXXX)")).toBeVisible();
  await form.getByLabel("Email").fill("shopper@example.com");
  await form.getByLabel("Mobile number (optional)").fill("");
  await form.getByRole("button", { name: "Notify me" }).click();
  await expect(main.getByText("We'll email you when it's back.")).toBeVisible();
  await expect(page.getByTestId("toast").first()).toContainText("We'll email you when it's back.");
});

test("notify me: backend failure is shown, not swallowed", async ({ page }) => {
  await page.goto(OOS);
  await page.getByRole("button", { name: "Notify me when available" }).click();
  const form = page.getByRole("form", { name: "Get an email when it's back" });
  await form.getByLabel("Email").fill("fail@example.com");
  await form.getByRole("button", { name: "Notify me" }).click();
  await expect(
    form.getByText("Could not send right now. Please try again or call us."),
  ).toBeVisible();
});

test("request this product: modal, validation, sent, Esc", async ({ page }) => {
  await page.goto(OOS);
  await page
    .locator("main")
    .getByRole("button", { name: /^Request this product/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Request this product" });
  await expect(dialog.getByText(/Out of stock · last price ৳/)).toBeVisible();
  await dialog.getByLabel("Quantity").fill("0");
  await dialog.getByLabel("Mobile number", { exact: true }).fill("0171234");
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(dialog.getByText("Enter at least 1")).toBeVisible();
  await expect(dialog.getByText("Enter a valid mobile number (01XXXXXXXXX)")).toBeVisible();
  await expect(dialog.getByText("This field is required")).toBeVisible();
  await dialog.getByLabel("Quantity").fill("10");
  await dialog.getByLabel("Your name").fill("Rahim Uddin");
  await dialog.getByLabel("Mobile number", { exact: true }).fill("01712345678");
  // With "also email me", the action sends a second (alert) body: both must pass the strict mock.
  await dialog.getByLabel("Email (optional)").fill("rahim@example.com");
  await dialog.getByLabel("Also email me when it's back in stock").check();
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(dialog.getByText("Request received")).toBeVisible();
  // The backend returns no request number (no enumeration), so none is shown.
  await expect(dialog.getByText(/Request no\./)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("bn: out-of-stock panel in Bangla, notify me sends locale bn", async ({ page }) => {
  await page.goto(`/bn${OOS}`);
  const main = page.locator("main");
  await expect(main.getByText("এই মুহূর্তে স্টকে নেই")).toBeVisible();
  await main.getByRole("button", { name: "স্টকে এলে জানান" }).first().click();
  await expect(main.locator('input[name="locale"]')).toHaveValue("bn");
  await main.getByRole("textbox", { name: "ইমেইল", exact: true }).fill("shopper@example.com");
  await main.getByRole("button", { name: "জানান", exact: true }).click();
  await expect(main.getByText("স্টকে এলে আমরা আপনাকে ইমেইল করব।")).toBeVisible();
});
