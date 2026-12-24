import { expect, test, type Page } from "@playwright/test";
import en from "../../apps/storefront/messages/en.json" with { type: "json" };
import bn from "../../apps/storefront/messages/bn.json" with { type: "json" };
import { axeViolations, newCustomer, PASSWORD, signIn } from "./helpers.ts";

// "Delete account" on Profile & Security sends a request (issue 223); the mock keeps it. Asking
// through Google is covered in apps/storefront/test/google-sign-in.test.ts.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
let seq = 0;
const newPhone = () => `019${String(Date.now() + ++seq).slice(-8)}`;

const fits = async (page: Page) => {
  expect(await axeViolations(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
};

for (const locale of ["en", "bn"] as const) {
  const s = (locale === "bn" ? bn : en).account;
  const path = `${locale === "bn" ? "/bn" : ""}/account/profile`;

  test(`${locale}: asks with the password, sees the date, withdraws`, async ({ page, request }) => {
    const phone = newPhone();
    const email = `del${phone}@example.test`;
    await newCustomer(request, phone, email);
    await signIn(page, phone, "/account/profile");
    await page.goto(path);
    const card = page.locator("#delete-account");
    await expect(card.getByRole("heading", { name: s.deletionTitle })).toBeVisible();
    for (const text of [s.deletionIntro, s.deletionErased, s.deletionKept, s.deletionWarranty]) {
      await expect(card).toContainText(text);
    }
    await fits(page);

    const password = card.getByLabel(s.currentPassword);
    const send = card.getByRole("button", { name: s.deletionSend });
    await send.click();
    await expect(password).toHaveAttribute("aria-invalid", "true");
    await password.fill(`${PASSWORD}x`);
    await send.click();
    await expect(card).toContainText(s.currentPasswordWrong);
    await password.fill(PASSWORD);
    await send.click();

    await expect(card.getByRole("status")).toHaveText(s.deletionSent);
    await expect(card.getByRole("status")).toBeFocused();
    const [before, after] = s.deletionOpen.split("{date}");
    await expect(card).toContainText(after!);
    if (before) await expect(card).toContainText(before);
    // An email is promised only to a confirmed address.
    await expect(card).toContainText(s.deletionNextNoEmail);
    await expect(password).toHaveCount(0);
    await fits(page);

    // Another visit still shows the request, without the "just sent" line.
    await request.post(`${MOCK}/__mock/confirm-email?email=${email}`);
    await page.goto(path);
    await expect(card).toContainText(after!);
    await expect(card).toContainText(s.deletionNext);
    await expect(card.getByRole("status")).toHaveCount(0);

    await card.getByRole("button", { name: s.deletionWithdraw }).click();
    await expect(card.getByRole("status")).toHaveText(s.deletionWithdrawn);
    await expect(card.getByLabel(s.currentPassword)).toBeVisible();
    await fits(page);
  });
}

test("an account without a password is not asked for one", async ({ page, request, baseURL }) => {
  const { token } = (await (
    await request.post(`${MOCK}/__mock/google-customer`, {
      data: { email: `google-${Date.now()}-${++seq}@example.com` },
    })
  ).json()) as { token: string };
  await page.context().addCookies([
    { name: "tn_auth", value: token, url: baseURL! },
    { name: "tn_signed_in", value: "1", url: baseURL! },
  ]);
  await page.goto("/account/profile");
  const card = page.locator("#delete-account");
  await expect(card).toContainText(en.account.deletionKept);
  await expect(card.getByLabel(en.account.currentPassword)).toHaveCount(0);

  await page.goto("/account/profile?deletion=wrong_google#delete-account");
  await expect(card).toContainText(en.account.deletionWrongGoogle);
});
