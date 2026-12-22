import { expect, test as setup } from "@playwright/test";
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

for (const role of ROLES.filter((r) => r !== "owner")) {
  setup(`${role} signs in`, async ({ request }) => {
    const body = { data: { email: staffEmail(role), password: staffPassword() } };
    let signIn = await request.post("/auth/user/emailpass", body);
    // Over the per-minute limit (a retried run): wait for the window, then once more.
    if (signIn.status() === 429) {
      setup.setTimeout(120_000);
      await new Promise((r) => setTimeout(r, 61_000));
      signIn = await request.post("/auth/user/emailpass", body);
    }
    expect(signIn.status(), role).toBe(200);
    const { token } = (await signIn.json()) as { token: string };
    const session = await request.post("/auth/session", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(session.status(), role).toBe(200);
    await request.storageState({ path: staffState(role) });
  });
}
