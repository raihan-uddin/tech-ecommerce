import { expect, test } from "@playwright/test";
import { ok, staffApi } from "../api.ts";
import { staffState } from "../staff.ts";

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

test("a damaged link is explained, in both languages", async ({ page }) => {
  await page.goto("/app/invite?token=x");
  await expect(page.getByText(/This invite link does not work\. \/ /)).toBeVisible();
  await page.goto("/app/reset-password?token=x");
  await expect(page.getByText(/This reset link does not work\. \/ /)).toBeVisible();
});

test("the reset page: shop and rule", async ({ page }) => {
  const link = token({ entity_id: "new@staff.e2e.invalid", provider: "emailpass" });
  await page.goto(`/app/reset-password?token=${link}`);
  await expect(page.getByText("Reset your password")).toBeVisible();
  await expect(page.getByText(/Not one you used recently/)).toBeVisible();
});

test.describe("without email", () => {
  test.use({ storageState: staffState("owner") });

  test("the owner is told, and copies the link while the notice is still there", async ({
    page,
    context,
    browser,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const email = `copy-${Date.now()}@staff.e2e.invalid`;
    await page.goto("/app/settings/staff-roles");
    await page.getByRole("button", { name: "Invite staff" }).click();
    await page.getByLabel("Email").fill(email);
    await page.getByRole("combobox").last().click();
    await page.getByRole("option", { name: /Writer/ }).click();
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByText(/^No email was sent\./)).toBeVisible();
    await page.getByRole("row", { name: email }).getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByText(/^Link copied\./)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      "/app/invite?token=",
    );

    // A Manager may not invite a Writer: they see the invite, without its link, Resend or Cancel.
    const manager = await browser.newContext({ storageState: staffState("manager") });
    const theirs = await manager.newPage();
    await theirs.goto("/app/settings/staff-roles");
    const row = theirs.getByRole("row", { name: email });
    await expect(row).toBeVisible();
    for (const name of ["Copy link", "Resend", "Cancel invite"]) {
      await expect(row.getByRole("button", { name })).toHaveCount(0);
    }

    // A Warehouse / Stock invite is one a Manager may send: they resend it and may copy its link.
    const stockEmail = `stock-${Date.now()}@staff.e2e.invalid`;
    const owner = await staffApi("owner");
    const { stock_locations } = await ok<{ stock_locations: { id: string }[] }>(
      await owner.get("/admin/stock-locations?limit=1&fields=id"),
    );
    await ok(
      await owner.post("/admin/staff/invites", {
        data: { email: stockEmail, role: "warehouse_stock", location_id: stock_locations[0]!.id },
      }),
    );
    await owner.dispose();
    await theirs.reload();
    const stock = theirs.getByRole("row", { name: stockEmail });
    await expect(stock.getByRole("button", { name: "Cancel invite" })).toBeVisible();
    await stock.getByRole("button", { name: "Resend" }).click();
    await expect(theirs.getByText(/^No email was sent\./)).toBeVisible();
    await expect(stock.getByRole("button", { name: "Copy link" })).toBeVisible();
    await manager.close();
  });
});
