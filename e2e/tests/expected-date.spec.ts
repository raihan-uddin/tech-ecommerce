import { expect, test } from "@playwright/test";
import { expectedAround } from "./helpers.ts";

// "Expected around {date}" on the product page (issue 319), on the mock Store API: i = 16 is out
// of stock and expected back on 15 June 2099; i = 4 is out of stock with a date that passed
// yesterday; i = 20 is out of stock, discontinued, and has the date of i = 16.
// The cards are in card-actions.spec.ts (Store API and search index).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const SOON = "uniview-ipc2116-3mp";
const PASSED = "imou-ipc2104-3mp";
const DISCONTINUED = "dahua-ipc2120-4mp";

const LABELS = {
  en: { prefix: "", out: "Out of stock right now", notify: "Notify me when available" },
  bn: { prefix: "/bn", out: "এই মুহূর্তে স্টকে নেই", notify: "স্টকে এলে জানান" },
} as const;

for (const locale of ["en", "bn"] as const) {
  const { prefix, out, notify } = LABELS[locale];

  test(`${locale}: the out-of-stock box says when it is expected, with Notify me beside it`, async ({
    page,
    request,
  }) => {
    await page.goto(`${prefix}/${SOON}`);
    const box = page.locator("#notify");
    await expect(box.getByText(out)).toBeVisible();
    const line = box.getByTestId("expected-date");
    const text = await expectedAround(request, SOON, locale);
    await expect(line).toHaveText(text);
    await expect(line).toBeVisible();
    // Latin digits on both, as every date on the site.
    expect(text).toMatch(/(^| )\d{1,2} /);
    // Notify me still opens its form, and the date stays.
    await box.getByRole("button", { name: notify }).click();
    await expect(box.locator('input[name="email"]')).toBeFocused();
    await expect(line).toBeVisible();
  });

  test(`${locale}: a date that has passed is not shown`, async ({ page }) => {
    await page.goto(`${prefix}/${PASSED}`);
    await expect(page.locator("#notify").getByText(out)).toBeVisible();
    await expect(page.getByTestId("expected-date")).toHaveCount(0);
    await expect(page.locator("#notify").getByRole("button", { name: notify })).toBeVisible();
  });
}

test("a discontinued model is not restocked: no expected date", async ({ page }) => {
  await page.goto(`/${DISCONTINUED}`);
  await expect(page.getByTestId("discontinued-banner")).toBeVisible();
  await expect(page.locator("#notify").getByText(LABELS.en.out)).toBeVisible();
  await expect(page.getByTestId("expected-date")).toHaveCount(0);
});

// ADR 0006: one cached copy of the page is served to everyone, and it can outlive the date. The
// browser's clock is put past the date, so the HTML it gets is such a copy.
test("a cached page that outlived the date: hidden in the browser, and nothing moves", async ({
  page,
}) => {
  await page.goto(`/${SOON}`);
  const box = page.locator("#notify");
  const line = box.getByTestId("expected-date");
  await expect(line).toBeVisible();
  const before = await box.boundingBox();

  await page.clock.setFixedTime(new Date("2099-06-16T00:00:00+06:00"));
  await page.reload();
  await expect(line).toBeHidden();
  // Still in its place (not removed), so the box is the size it was.
  await expect(line).toHaveCount(1);
  expect(await box.boundingBox()).toEqual(before);
});
