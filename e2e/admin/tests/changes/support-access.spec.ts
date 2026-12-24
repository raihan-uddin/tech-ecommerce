import { expect, request, test } from "@playwright/test";
import { ADMIN_URL, giveSupportAccess, ok, staffApi, supportAccount } from "../../api.ts";
import { staffEmail, staffPassword, staffState } from "../../staff.ts";

// Support access (issue 291): the Developer signs in only while the Owner has given access. The
// sign-in setup gave it, so this ends it first, and leaves it given as it was.

test("the Developer's sign-in is refused without support access and works with it", async () => {
  const owner = await staffApi("owner");
  const browser = await request.newContext({
    baseURL: ADMIN_URL,
    extraHTTPHeaders: { "x-forwarded-proto": "https" },
  });
  const signIn = async () => {
    // Sessions end by the second: a sign-in in that same second would count as an old one.
    await new Promise((r) => setTimeout(r, 1100));
    const res = await browser.post("/auth/user/emailpass", {
      data: { email: staffEmail("developer"), password: staffPassword() },
    });
    if (!res.ok()) return res.status();
    const { token } = (await res.json()) as { token: string };
    const headers = { authorization: `Bearer ${token}` };
    return (await browser.post("/auth/session", { headers })).status();
  };
  const me = async () => (await browser.get("/admin/me/permissions")).status();

  const { id, support } = await supportAccount(owner);
  if (support) await ok(await owner.post(`/admin/users/${id}/support-access/end`));
  expect(await signIn()).toBe(401);
  expect(await me()).toBe(401);

  await giveSupportAccess(owner, id);
  expect(await signIn()).toBe(200);
  expect(await me()).toBe(200);
  await browser.storageState({ path: staffState("developer") });

  await ok(await owner.post(`/admin/users/${id}/support-access/end`));
  expect(await me()).not.toBe(200);
  await giveSupportAccess(owner, id);
  expect(await signIn()).toBe(200);
  await browser.storageState({ path: staffState("developer") });
});
