import { expect, test as setup, type APIRequestContext } from "@playwright/test";
import { giveSupportAccess, staffApi, supportAccount } from "../api.ts";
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

/**
 * A sign-in request; over the per-minute limit (a retried or repeated run) it waits as long as
 * the server's Retry-After says, then tries once more. The hourly limit is not worth waiting for:
 * it fails and says so. Both sign-in routes have their own limit.
 */
async function signInPost(
  request: APIRequestContext,
  path: string,
  options: Parameters<APIRequestContext["post"]>[1],
) {
  const res = await request.post(path, options);
  if (res.status() !== 429) return res;
  const wait = Number(res.headers()["retry-after"] ?? 60);
  expect(wait, "staff sign-in hourly limit reached: restart the backend").toBeLessThanOrEqual(90);
  setup.setTimeout((wait + 30) * 1000);
  await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
  return request.post(path, options);
}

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
