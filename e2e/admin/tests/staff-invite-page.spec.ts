import { expect, test } from "@playwright/test";

// The invite and reset pages before sign-in (issue 2137): the shop instead of Medusa, the password
// rule, and the server's own reason for a refusal. The server's refusals are played in the browser.

test.use({ storageState: { cookies: [], origins: [] } });

/** Only its shape matters: the pages read it, the (played) server does not check it. */
const token = (claims: object) => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return [part({ alg: "none" }), part({ iat: now, exp: now + 600, ...claims }), "x"].join(".");
};

test("the invite page: shop, invited email, rule, and why a password is refused", async ({
  page,
}) => {
  let sent: Record<string, unknown> = {};
  await page.route("**/auth/user/emailpass/register", async (route) => {
    sent = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 400,
      json: { type: "invalid_data", message: "Use at least 12 characters. / played" },
    });
  });
  const link = token({ id: "invite_e2e", jti: "e2e", email: "new@staff.e2e.invalid" });
  await page.goto(`/app/invite?token=${link}`);

  await expect(page.getByText("Create your staff account")).toBeVisible();
  await expect(page.getByText("Medusa")).toHaveCount(0);
  await expect(page.getByText(/Password: at least \d+ characters/)).toBeVisible();
  await expect(page.getByPlaceholder("Email")).toHaveValue("new@staff.e2e.invalid");
  await expect(page.getByPlaceholder("Email")).not.toBeEditable();

  await page.getByPlaceholder("First name").fill("New");
  await page.getByPlaceholder("Last name").fill("Person");
  await page.getByPlaceholder("Password", { exact: true }).fill("short");
  await page.getByPlaceholder("Repeat password").fill("short");
  const create = page.getByRole("button", { name: "Create account" });
  await create.click();
  await expect(page.getByText("Use at least 12 characters. / played")).toBeVisible();
  expect(sent.invite_token).toBe(link);
  await expect(create).toBeEnabled(); // another password can be tried at once
});

test("the reset page: shop and rule", async ({ page }) => {
  const link = token({ entity_id: "new@staff.e2e.invalid", provider: "emailpass" });
  await page.goto(`/app/reset-password?token=${link}`);
  await expect(page.getByText("Reset your password")).toBeVisible();
  await expect(page.getByText(/Not one you used recently/)).toBeVisible();
});
