import { expect, test as setup } from "@playwright/test";
import { giveSupportAccess, signInPost, staffApi, supportAccount } from "../api.ts";
import { ROLES, staffEmail, staffPassword, staffState } from "../staff.ts";

// One sign-in per role, saved for the specs. Staff sign-in allows 10 per minute per IP
// (middlewares.ts), and there are 10 roles: each role signs in once, here, and nowhere else.

setup("owner signs in through the login form", async ({ page }) => {
  await page.goto("/app/login");
  await page.getByRole("textbox", { name: "Email" }).fill(staffEmail("owner"));
  await page.getByPlaceholder("Password").fill(staffPassword());
  await page.getByRole("button", { name: "Continue with Email" }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
  await page.context().storageState({ path: staffState("owner") });
});

// The Developer signs in only while the Owner gives support access (issue 291). A repeated run on
// the same shop may find it given already. tests/changes/support-access.spec.ts checks the rule.
setup("the Owner gives the Developer support access", async () => {
  const owner = await staffApi("owner");
  const { id, support } = await supportAccount(owner);
  if (!support) await giveSupportAccess(owner, id);
});

for (const role of ROLES.filter((r) => r !== "owner")) {
  setup(`${role} signs in`, async ({ request }) => {
    const signIn = await signInPost(request, "/auth/user/emailpass", {
      data: { email: staffEmail(role), password: staffPassword() },
    });
    expect(signIn.status(), role).toBe(200);
    const { token } = (await signIn.json()) as { token: string };
    const session = await signInPost(request, "/auth/session", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(session.status(), role).toBe(200);
    await request.storageState({ path: staffState(role) });
  });
}
