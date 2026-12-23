import { expect, test } from "@playwright/test";
import { expectedAround } from "./helpers.ts";

// "Expected around {date}" on the product page (issue 319), on the mock Store API: i = 16 is out
// of stock and expected back in 9 days; i = 4 is out of stock with a date that passed yesterday.
// The cards are in card-actions.spec.ts (Store API and search index).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const SOON = "uniview-ipc2116-3mp";
const PASSED = "imou-ipc2104-3mp";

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
    expect(text).toMatch(/ \d{1,2} /);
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

// ADR 0006: one cached copy of the page is served to everyone, and it can outlive the date. The
// browser's clock is put 30 days ahead, so the HTML it gets is such a copy.
test("a cached page that outlived the date: hidden in the browser, and nothing moves", async ({
  page,
}) => {
  await page.goto(`/${SOON}`);
  const box = page.locator("#notify");
  const line = box.getByTestId("expected-date");
  await expect(line).toBeVisible();
  const before = await box.boundingBox();

  await page.clock.setFixedTime(new Date(Date.now() + 30 * 864e5));
  await page.reload();
  await expect(line).toBeHidden();
  // Still in its place (not removed), so the box is the size it was.
  await expect(line).toHaveCount(1);
  expect(await box.boundingBox()).toEqual(before);
});
