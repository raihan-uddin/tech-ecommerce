import { expect, request, test, type APIRequestContext } from "@playwright/test";
import {
  ADMIN_URL,
  giveSupportAccess,
  ok,
  signInPost,
  staffApi,
  supportAccount,
} from "../../api.ts";
import { loaded, openScreen, staffEmail, staffPassword, staffState } from "../../staff.ts";

// Support access (issue 291): the Developer signs in only while the Owner has given access. The
// sign-in setup gave it, so this ends it first, and leaves it given as it was.

const signInAsDeveloper = async (browser: APIRequestContext) => {
  // Sessions end by the second: a sign-in in that same second would count as an old one.
  await new Promise((r) => setTimeout(r, 1100));
  const res = await signInPost(browser, "/auth/user/emailpass", {
    data: { email: staffEmail("developer"), password: staffPassword() },
  });
  if (!res.ok()) return res.status();
  const { token } = (await res.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}` };
  return (await signInPost(browser, "/auth/session", { headers })).status();
};
const newBrowser = () =>
  request.newContext({ baseURL: ADMIN_URL, extraHTTPHeaders: { "x-forwarded-proto": "https" } });

test("the Developer's sign-in is refused without support access and works with it", async () => {
  const owner = await staffApi("owner");
  const browser = await newBrowser();
  const signIn = () => signInAsDeveloper(browser);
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

test("the Owner ends and gives support access on Roles & staff, and the log marks it", async ({
  browser,
}) => {
  const owner = await staffApi("owner");
  const { id, support } = await supportAccount(owner);
  if (!support) await giveSupportAccess(owner, id);

  const page = await browser.newPage({ storageState: staffState("owner") });
  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/settings/staff-roles");
  const row = page.getByRole("row").filter({ hasText: staffEmail("developer") });
  await expect(row.getByText("Support access until")).toBeVisible();
  await expect(row.getByRole("switch")).toHaveCount(0);

  await row.getByRole("button", { name: "End now" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "End now" }).click();
  await expect(row.getByText("Off", { exact: true })).toBeVisible();

  await row.getByRole("button", { name: "Give support access" }).click();
  const form = page.getByRole("dialog");
  const give = form.getByRole("button", { name: "Give access" });
  await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(give).toBeDisabled(); // a reason is needed
  await form.getByLabel("Reason").fill("Support access from the screen");
  await form.getByRole("combobox", { name: "For how long" }).click();
  await page.getByRole("option", { name: "24 hours" }).click();
  await form.getByRole("checkbox").nth(1).click();
  const sent = page.waitForResponse((r) => r.url().endsWith(`/admin/users/${id}/support-access`));
  await give.click();
  expect((await sent).status()).toBe(200);
  expect((await sent).request().postDataJSON()).toEqual({
    duration: "24h",
    reason: "Support access from the screen",
    extras: ["settings.edit"],
  });
  await expect(form).toBeHidden();
  await expect(row.getByText("Support access from the screen")).toBeVisible();
  await expect(row.getByText("Extra rights")).toBeVisible();

  await openScreen(page, "/settings/activity-log");
  await page.getByRole("combobox", { name: "Support access" }).click();
  await page.getByRole("option", { name: "Support access only" }).click();
  await loaded(page, "the log, support access only");
  const lines = page.locator("tbody tr").filter({ has: page.getByText("breakglass.") });
  await expect(lines.first()).toBeVisible();
  // Every line that is left has the mark.
  const all = page.locator("tbody tr");
  await expect(all.filter({ hasText: "Support access" })).toHaveCount(await all.count());
  await page.close();

  // Our support sees until when it runs, on every page.
  const api = await newBrowser();
  expect(await signInAsDeveloper(api)).toBe(200);
  await api.storageState({ path: staffState("developer") });
  const ours = await browser.newPage({ storageState: staffState("developer") });
  await ours.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  const notice = ours
    .getByRole("status")
    .filter({ hasText: /Support access until .+ Your changes are recorded\./ });
  await expect(notice).toBeVisible();
  // On a phone it has its own line below the page and covers no button.
  await ours.setViewportSize({ width: 390, height: 800 });
  await openScreen(ours, "/settings/business");
  await expect(notice).toBeInViewport({ ratio: 1 });
  const main = (await ours.locator("main").boundingBox())!;
  expect((await notice.boundingBox())!.y).toBeGreaterThanOrEqual(main.y + main.height);
  await ours.close();
});
