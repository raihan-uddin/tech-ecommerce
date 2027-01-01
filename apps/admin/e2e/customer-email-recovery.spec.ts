import { expect, test, type Page } from "@playwright/test";

// Issue 2000: the Owner's card for a customer who forgot the password of an account without an
// email, on the fake API (e2e/fake-medusa.mjs). Made-up customers only.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const CUS = (n: number) => `cus_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
/** An account with a mobile number and no email. */
const PHONE_ONLY = CUS(7);
/** Rahim Ahmed: an account with an email. */
const RAHIM = CUS(1);
/** A guest without an email. */
const GUEST = CUS(21);
const VIEW = ["customers.view", "orders.view", "demand.view"];

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function as(page: Page, role: string) {
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({ role, permissions: VIEW, hidden_menu: [] }),
  });
  await page.context().addCookies([
    {
      name: "__Host-tn_admin",
      value: token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" }),
      url: app.replace("http:", "https:"),
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
}

const TITLE = "Forgot the password, no email";
const card = (page: Page) =>
  page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: TITLE }) });
const path = (id: string) => `/admin/customers/${id}/email-recovery`;

async function fill(page: Page, email: string) {
  const c = card(page);
  await c.getByLabel("I called the number of this account myself").check();
  await c.getByLabel("They described a recent order").check();
  await c.getByLabel("The customer's email address").fill(email);
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("the Owner sends the link after both checks; the card says what to tell the customer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, "owner");
  await page.goto(`/customers/${PHONE_ONLY}`);
  const c = card(page);
  await expect(c).toBeVisible();
  const send = c.getByRole("button", { name: "Send the link" });
  await expect(send).toBeDisabled();

  await c.getByLabel("I called the number of this account myself").check();
  await c.getByLabel("They showed an ID with the name on this account").check();
  await expect(send).toBeDisabled();
  await c.getByLabel("The customer's email address").fill("arif");
  await expect(c.getByText("Enter a full email address")).toBeVisible();
  await expect(send).toBeDisabled();
  await c.getByLabel("The customer's email address").fill(" New.Address@example.com ");
  await c.getByLabel("বাংলা").check();
  if (shots) await page.screenshot({ path: `${shots}/email-recovery-form.png`, fullPage: true });
  await send.click();

  await expect(c.getByRole("status")).toContainText("The link is sent.");
  await expect(c.getByRole("status")).toBeFocused();
  // As in the old admin: the form is empty again until the customer has added the email.
  await expect(c.getByLabel("The customer's email address")).toHaveValue("");
  await expect(send).toBeDisabled();
  const body = await (
    await fetch(`${fake}/fake/body?path=${encodeURIComponent(path(PHONE_ONLY))}`)
  ).json();
  expect(body).toEqual({
    new_email: "New.Address@example.com",
    called_number: true,
    proof: "id_with_name",
    locale: "bn",
  });
  if (shots) await page.screenshot({ path: `${shots}/email-recovery-sent.png`, fullPage: true });
});

test("a refused send says why in the shop's words: address in use, a limit reached", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await as(page, "owner");
  await page.goto(`/customers/${PHONE_ONLY}`);
  const c = card(page);
  await fill(page, "rahim@example.com");
  await c.getByRole("button", { name: "Send the link" }).click();
  await expect(c.getByRole("alert")).toHaveText("Another account uses this email address.");
  await expect(page.getByText("internal words")).toHaveCount(0);

  await c.getByLabel("The customer's email address").fill("limit@example.com");
  await c.getByRole("button", { name: "Send the link" }).click();
  await expect(c.getByRole("alert")).toContainText("a limit for this hour or today is reached");
  await expect(c.getByRole("status")).not.toContainText("The link is sent.");
  if (shots) await page.screenshot({ path: `${shots}/email-recovery-mobile.png`, fullPage: true });
});

test("no card for other roles, an account with an email or a guest", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, "manager");
  await page.goto(`/customers/${PHONE_ONLY}`);
  await expect(page.getByRole("heading", { level: 2, name: "Contact" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);

  await as(page, "owner");
  for (const id of [RAHIM, GUEST]) {
    await page.goto(`/customers/${id}`);
    await expect(page.getByRole("heading", { level: 2, name: "Contact" })).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  }
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  expect(log.filter((l) => l.startsWith("POST /admin/customers/"))).toEqual([]);
});
