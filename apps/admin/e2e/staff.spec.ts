import { expect, test, type Locator, type Page } from "@playwright/test";

// Settings → Staff on the fake API (e2e/fake-medusa.mjs, "Settings → Staff"). Made-up people only.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const SID = (n: number) => `user_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
const IID = (n: number) => `invite_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
const OWNER = {
  role: "owner",
  permissions: ["staff.manage", "staff.invite_limited", "stock.view", "audit.view"],
};
const MANAGER = { role: "manager", permissions: ["staff.invite_limited", "stock.view"] };

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function as(page: Page, who: { role: string; permissions: string[] }, actor: string) {
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({ ...who, hidden_menu: [] }),
  });
  await page.context().addCookies([
    {
      name: "__Host-tn_admin",
      value: token({ iat: Math.floor(Date.now() / 1000), actor_id: actor }),
      url: app.replace("http:", "https:"),
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
}

const writes = async (): Promise<string[]> => (await fetch(`${fake}/fake/staff`)).json();
const staffCard = (page: Page) =>
  page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: "Staff" }) });
const invitesCard = (page: Page) =>
  page
    .locator("section")
    .filter({ has: page.getByRole("heading", { level: 2, name: "Waiting invites" }) });
const rowOf = (page: Page, text: string) =>
  staffCard(page).getByRole("row").filter({ hasText: text });

test.beforeEach(async ({ page }) => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await page.setViewportSize({ width: 1440, height: 1000 });
});

test("the Owner sees everyone with role, place and account, and the rules the server keeps", async ({
  page,
}) => {
  await as(page, OWNER, SID(1));
  await page.goto("/settings/staff");
  await expect(page.getByRole("heading", { level: 1, name: "Staff & roles" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Activity log" })).toHaveAttribute(
    "href",
    /^https:\/\/admin\.[a-z0-9.-]+\/app\/settings\/activity-log$/,
  );
  await expect(page.getByRole("main").getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    "/settings",
  );

  const owner = rowOf(page, "owner@example.com");
  await expect(owner).toContainText("Nadia Karim · You");
  await expect(owner).toContainText("The only active Owner");
  await expect(owner.getByRole("button")).toHaveCount(0);
  await expect(rowOf(page, "sales@example.com")).toContainText("Sales / Showroom");
  await expect(rowOf(page, "sales@example.com")).toContainText("Uttara showroom");
  // A17's columns: showroom ("—" for a role without one) and two-factor, for the Owner.
  await expect(rowOf(page, "manager@example.com").getByRole("cell").nth(2)).toHaveText("—");
  await expect(owner.getByRole("cell").nth(4)).toHaveText("2FA On");
  await expect(rowOf(page, "manager@example.com").getByRole("cell").nth(4)).toHaveText("2FA Off");
  await expect(rowOf(page, "sales@example.com")).toContainText("Sign-in locked");
  await expect(rowOf(page, "left@example.com")).toContainText("Off");
  await expect(rowOf(page, "dev@example.com")).toContainText("Support access");
  await expect(rowOf(page, "dev@example.com").getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("link", { name: /old admin/ })).toHaveAttribute(
    "href",
    /^https:\/\/admin\.[a-z0-9.-]+\/app\/settings\/staff-roles$/,
  );
  if (shots) await page.screenshot({ path: `${shots}/staff-owner.png`, fullPage: true });
});

test("invite with a showroom role: the place is required, and without email the link is copied", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await as(page, OWNER, SID(1));
  await page.goto("/settings/staff");
  await page.getByRole("button", { name: "Invite staff" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite staff" });
  const send = dialog.getByRole("button", { name: "Send invite" });
  await dialog.getByLabel("Email").fill("arif");
  await expect(dialog.getByText("Enter a full email address")).toBeVisible();
  await dialog.getByLabel("Email").fill(" Arif@Example.com ");
  // Nobody is invited as Owner.
  await expect(dialog.getByLabel("Role").locator("option", { hasText: "Owner" })).toHaveCount(0);
  await dialog.getByLabel("Role").selectOption("sales_showroom");
  await expect(send).toBeDisabled();
  await dialog.getByLabel("Showroom or warehouse").selectOption({ label: "Agargaon showroom" });
  if (shots) await page.screenshot({ path: `${shots}/staff-invite.png` });
  await send.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("No email was sent").first()).toBeVisible();
  expect(await writes()).toEqual([
    "staff.invite arif@example.com sales_showroom sloc_01JG3Z8Q4W5E6R7T8Y9W0V1M01",
  ]);
  const invites = invitesCard(page);
  await expect(invites.getByRole("row").filter({ hasText: "arif@example.com" })).toContainText(
    "Sales / Showroom",
  );

  await invites.getByRole("button", { name: "Copy link: new.sales@example.com" }).click();
  await expect(page.getByText("Link copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^https:\/\/admin\.[a-z0-9.-]+\/app\/invite\?token=fake-invite-sales$/,
  );
  expect((await writes()).at(-1)).toBe(`staff.invite_link ${IID(1)}`);
});

test("Cancel invite asks first, and a double-click cancels one invite only (issue 2499)", async ({
  page,
}) => {
  /** Two clicks at one spot; the browser says that the second is the second. */
  const doubleClick = async (button: Locator, gap: number) => {
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (const clickCount of [1, 2]) {
      await page.mouse.down({ clickCount });
      await page.mouse.up({ clickCount });
      if (clickCount === 1) await page.waitForTimeout(gap);
    }
    await page.waitForTimeout(400);
  };
  await as(page, OWNER, SID(1));
  await page.goto("/settings/staff");
  const cancel = invitesCard(page).getByRole("button", { name: /^Cancel invite: / });
  await expect(cancel).toHaveCount(2);
  const ask = page.getByRole("dialog", { name: /^Cancel the invite for new\.sales@example\.com/ });
  for (const gap of [60, 120, 250]) {
    await doubleClick(cancel.first(), gap);
    // Still asking: the second click neither answered nor closed the question.
    await expect(ask).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/staff-cancel-invite.png` });
    await ask.getByRole("button", { name: "Keep it" }).click();
    await expect(ask).toHaveCount(0);
  }
  expect(await writes()).toEqual([]);

  // With the keyboard, and a double-click on the answer.
  await cancel.first().press("Enter");
  await doubleClick(ask.getByRole("button", { name: "Cancel invite" }), 120);
  await expect(page.getByText("Invite cancelled.")).toBeVisible();
  await expect(cancel).toHaveCount(1);
  expect(await writes()).toEqual([`invite.delete ${IID(1)}`]);
});

test("a double-click on Resend sends one email", async ({ page }) => {
  await as(page, OWNER, SID(1));
  await page.goto("/settings/staff");
  const resend = page.getByRole("button", { name: "Resend: new.sales@example.com" });
  await resend.dblclick({ delay: 20 });
  await expect(page.getByText("Invite sent again.")).toBeVisible();
  expect(await writes()).toEqual([`invite.resend ${IID(1)}`]);
});

test("the Owner changes a role, switches an account off after asking, and on again", async ({
  page,
}) => {
  await as(page, OWNER, SID(1));
  await page.goto("/settings/staff");
  await page.getByRole("button", { name: "Change role: Rafi" }).click();
  const dialog = page.getByRole("dialog", { name: "Change the role of Rafi" });
  const save = dialog.getByRole("button", { name: "Change role" });
  await expect(save).toBeDisabled();
  await dialog.getByLabel("Role").selectOption("warehouse_stock");
  await expect(save).toBeDisabled();
  await dialog.getByLabel("Showroom or warehouse").selectOption({ label: "Service room" });
  await save.click();
  await expect(page.getByText("Role changed.")).toBeVisible();
  await expect(rowOf(page, "manager@example.com")).toContainText("Warehouse / Stock");

  await page.getByRole("button", { name: "Switch off: sales@example.com" }).click();
  const ask = page.getByRole("dialog", { name: "Switch off sales@example.com?" });
  await expect(ask).toContainText("signed out everywhere");
  await ask.getByRole("button", { name: "Cancel" }).click();
  expect(await writes()).toEqual([
    `staff.role ${SID(2)} warehouse_stock sloc_01JG3Z8Q4W5E6R7T8Y9W0V1M03`,
  ]);
  await page.getByRole("button", { name: "Switch off: sales@example.com" }).click();
  await page
    .getByRole("dialog", { name: "Switch off sales@example.com?" })
    .getByRole("button", { name: "Switch off" })
    .click();
  await expect(page.getByText("Account switched off.")).toBeVisible();
  await expect(rowOf(page, "sales@example.com")).toContainText("Off");
  await page.getByRole("button", { name: "Switch on: Old Hand" }).click();
  await expect(page.getByText("Account switched on.")).toBeVisible();
  expect((await writes()).slice(1)).toEqual([`staff.disable ${SID(3)}`, `staff.enable ${SID(4)}`]);
});

test("a Manager invites Sales and Warehouse only, and changes no role or account here", async ({
  page,
}) => {
  await as(page, MANAGER, SID(2));
  await page.goto("/settings/staff");
  await expect(rowOf(page, "sales@example.com")).toBeVisible();
  await expect(staffCard(page).getByRole("button")).toHaveCount(0);
  await expect(rowOf(page, "sales@example.com")).not.toContainText("Sign-in locked");
  await expect(staffCard(page).getByRole("columnheader", { name: "2FA" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Activity log" })).toHaveCount(0);
  const invites = invitesCard(page);
  await expect(
    invites.getByRole("button", { name: "Copy link: new.sales@example.com" }),
  ).toBeVisible();
  await expect(
    invites.getByRole("row").filter({ hasText: "new.manager@example.com" }).getByRole("button"),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Invite staff" }).click();
  const options = page
    .getByRole("dialog", { name: "Invite staff" })
    .getByLabel("Role")
    .locator("option");
  await expect(options).toHaveText(["Choose a role", "Sales / Showroom", "Warehouse / Stock"]);
});

test("a refused change says so in the screen's words", async ({ page }) => {
  await as(page, OWNER, SID(1));
  await page.goto("/settings/staff");
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "POST",
      path: `/admin/users/${SID(3)}/disable`,
      status: 403,
      body: { message: "internal words" },
    }),
  });
  await page.getByRole("button", { name: "Switch off: sales@example.com" }).click();
  await page
    .getByRole("dialog", { name: "Switch off sales@example.com?" })
    .getByRole("button", { name: "Switch off" })
    .click();
  await expect(staffCard(page).getByRole("alert")).toHaveText("Your role does not allow this.");
  await expect(page.getByText("internal words")).toHaveCount(0);
  await expect(rowOf(page, "sales@example.com")).toContainText("On");
});

test("a role without staff rights is told so, and nothing is asked", async ({ page }) => {
  await as(page, { role: "sales", permissions: ["orders.view"] }, SID(3));
  await page.goto("/settings/staff");
  await expect(page.getByRole("heading", { name: "Your role does not allow this" })).toBeVisible();
  const log: string[] = await (await fetch(`${fake}/log`)).json();
  expect(log.filter((l) => /\/admin\/(staff|invites|users|roles)/.test(l))).toEqual([]);
});

test("phones get one card per person", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await as(page, OWNER, SID(1));
  await page.goto("/settings/staff");
  const cards = staffCard(page).getByRole("list", { name: "Staff" }).getByRole("listitem");
  await expect(cards).toHaveCount(5);
  await expect(page.getByRole("button", { name: "Change role: Rafi" })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/staff-phone.png`, fullPage: true });
});
