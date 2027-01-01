import { expect, test, type Page } from "@playwright/test";

// Issue 576: Apps & integrations (B07 149:2674), read only, on the fake API (fake-medusa.mjs appsRoute).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function as(page: Page, role: string, permissions: string[]) {
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({ role, permissions, hidden_menu: [] }),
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

const card = (page: Page, name: string) => page.getByRole("article", { name, exact: true });

test("lists each app with its state and where it is set, never a key or a field value", async ({
  page,
}) => {
  await as(page, "Owner", ["integrations.keys.view_status", "content.view", "settings.view"]);
  const answer = await page.goto("/apps");
  await expect(page.getByRole("heading", { level: 1, name: "Apps & integrations" })).toBeVisible();
  await expect(page.getByText("7 listed · 5 on")).toBeVisible();

  for (const [name, state] of [
    ["Transactional email (Brevo)", "Connected"],
    ["Google Analytics 4", "Set up, not tested yet"],
    ["Pathao Courier", "Not set up"],
    ["Steadfast Courier", "Needs a look"],
    ["Meta Pixel and Conversions API", "Not set up"],
    ["IndexNow", "Connected"],
    ["Product feeds (Google, Meta)", "Connected"],
  ] as const) {
    await expect(card(page, name).getByText(state, { exact: true })).toBeVisible();
  }
  const email = card(page, "Transactional email (Brevo)");
  const link = email.getByRole("link", {
    name: "Open Transactional email (Brevo) in the old admin",
  });
  await expect(link).toHaveAttribute(
    "href",
    /^https:\/\/admin\.[a-z0-9.-]+\/app\/settings\/business$/,
  );
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(
    card(page, "IndexNow").getByRole("link", { name: "Open IndexNow in the old admin" }),
  ).toHaveAttribute("href", /\/app\/seo$/);

  // Nothing of a key, a masked key, a field value or the test message is in what was sent.
  const html = (await answer!.text()) + (await page.content());
  for (const secret of [
    "••••",
    "9F3A",
    "77AB",
    "12CD",
    "fake-sender@example.com",
    "G-FAKE123",
    "FAKE-TEST-MESSAGE",
    "fake-account@example.com",
    "fakeindexnowkey",
  ]) {
    expect(html).not.toContain(secret);
  }
  // Read only: no form, no field, no save.
  await expect(page.locator("main input, main textarea, main select, main form")).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/apps-1440.png`, fullPage: true });

  // A chip shows one group.
  await page.getByRole("button", { name: "Couriers" }).click();
  await expect(page.getByRole("button", { name: "Couriers" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("article")).toHaveCount(2);
  await page.getByRole("button", { name: "All" }).click();
  await expect(page.getByRole("article")).toHaveCount(7);
});

test("a role with only content.view sees the SEO helpers; a role with neither right sees why", async ({
  page,
}) => {
  await as(page, "Content & SEO", ["content.view"]);
  await page.goto("/apps");
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(card(page, "IndexNow")).toBeVisible();
  await expect(card(page, "Transactional email (Brevo)")).toHaveCount(0);

  await as(page, "Packer", ["orders.view"]);
  await page.goto("/apps");
  await expect(page.getByText("Nothing to show for your role")).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("the rail opens this screen, not the old admin", async ({ page }) => {
  await as(page, "Owner", ["integrations.keys.view_status"]);
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Admin" })
    .getByRole("link", { name: "Apps", exact: true })
    .click();
  await expect(page).toHaveURL(`${app}/apps`);
});
