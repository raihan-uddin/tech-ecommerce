import { randomInt } from "node:crypto";
import { expect, test } from "@playwright/test";
import { ok, staffApi, storeApi, throwawaySecret } from "../../api.ts";
import { staffState } from "../../staff.ts";

// The Owner's card for a customer who forgot the password of an account without an email (issue
// 2000): it asks for both checks, says what to tell the customer, and stays once the email is
// there. The server's "sent" is played in the browser: this shop sends no emails.

test.use({ storageState: staffState("owner") });

test("asks for both checks, then stays with what to tell the customer", async ({ page }) => {
  const owner = await staffApi("owner");
  const store = await storeApi(owner);
  const phone = `017${String(randomInt(1e8)).padStart(8, "0")}`;
  const { token } = await ok<{ token: string }>(
    await store.post("/auth/customer/phonepass/register", {
      data: { phone, password: throwawaySecret() },
    }),
  );
  const { customer } = await ok<{ customer: { id: string } }>(
    await store.post("/store/customers", {
      headers: { authorization: `Bearer ${token}` },
      data: { first_name: "Rahim", last_name: "Uddin" },
    }),
  );
  const path = `/admin/customers/${customer.id}/email-recovery`;
  const title = page.getByRole("heading", { name: "Forgot the password, no email" });
  const called = page.getByRole("checkbox", { name: /I called the number of this account/ });
  const email = page.getByLabel("The customer's email address");
  const send = page.getByRole("button", { name: "Send the link" });

  await page.goto(`/app/customers/${customer.id}`, { waitUntil: "domcontentloaded" });
  await expect(title).toBeVisible();
  await expect(called).not.toBeChecked();
  await expect(send).toBeDisabled();
  await email.fill("rahim@example.test");
  await called.click();
  await expect(send).toBeDisabled(); // one check is not enough
  await page.getByRole("combobox", { name: "Second check" }).click();
  await page.getByRole("option", { name: "They described a recent order" }).click();
  await expect(send).toBeEnabled();

  // The server itself: no email connection here, so nothing is sent.
  await send.click();
  await expect(page.getByText("The link was not sent. Try again later.").first()).toBeVisible();
  await expect(email).toHaveValue("rahim@example.test");

  await page.route(`**${path}`, (route) => route.fulfill({ status: 200, json: { ok: true } }));
  const sent = page.waitForRequest((r) => r.url().endsWith(path));
  await send.click();
  expect((await sent).postDataJSON()).toEqual({
    new_email: "rahim@example.test",
    locale: "en",
    called_number: true,
    proof: "recent_order",
  });
  const told = page.getByText("The link is sent. Tell the customer:");
  await expect(told).toBeVisible();
  // It takes the focus: the button is disabled again.
  await expect(page.getByRole("status").filter({ has: told })).toBeFocused();
  // Empty again: the next link needs both checks anew.
  await expect(email).toHaveValue("");
  await expect(called).not.toBeChecked();

  // The customer opened the link: the form goes, the advice to call once more stays.
  await page.route(`**/admin/customers/${customer.id}?*`, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { customer: object };
    await route.fulfill({
      response: res,
      json: { customer: { ...body.customer, email: "rahim@example.test" } },
    });
  });
  // Staff come back to the tab: the card has the customer read again.
  await expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(send).toBeHidden({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect(told).toBeVisible();

  // On a new visit there is nothing left to do here.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Personal data" })).toBeVisible();
  await expect(title).toHaveCount(0);

  // Every other role is refused by the server.
  expect((await (await staffApi("manager")).post(path, { data: {} })).status()).toBe(403);
});
