import { expect, test } from "@playwright/test";
import { staffApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Two-factor authentication per role (issue 289), as the Owner. The switch is tried on a copy
// that nobody has, so no other test's staff member is asked for a code.

test.use({ storageState: staffState("owner") });

test("the Owner requires it for a role, and stops requiring it", async ({ page }) => {
  const owner = await staffApi("owner");
  const name = `E2E two-factor ${Date.now()}`;
  const made = await owner.post("/admin/roles/writer/duplicate", {
    data: { name: { en: name, bn: `${name} বাংলা` } },
  });
  expect(made.status()).toBe(201);
  const { key } = ((await made.json()) as { role: { key: string } }).role;
  const required = async () =>
    (
      (await (await owner.get("/admin/roles")).json()) as {
        roles: { key: string; mfa_required: boolean }[];
      }
    ).roles.find((r) => r.key === key)!.mfa_required;

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/settings/staff-roles");
  await expect(page.getByRole("columnheader", { name: "Two-factor", exact: true })).toBeVisible();
  const toggle = page.getByRole("switch", { name: `Two-factor required for ${name}` });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(page.getByText("People with this role: 0.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(await required()).toBe(false);

  await toggle.click();
  await page.getByRole("button", { name: "Switch on" }).click();
  await expect(toggle).toBeChecked();
  expect(await required()).toBe(true);

  await toggle.click();
  await page.getByRole("button", { name: "Switch off" }).click();
  await expect(toggle).not.toBeChecked();
  expect(await required()).toBe(false);
  expect((await owner.delete(`/admin/roles/${key}`)).status()).toBe(200);
});

test("someone who still has to set it up is taken to their profile, whatever they open", async ({
  page,
}) => {
  let step: string | null = "setup";
  await page.route("**/admin/me/permissions", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), two_factor: step } });
  });
  await page.goto("/app/settings/staff-roles", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/app\/settings\/profile$/);
  await expect(
    page.getByText(/^Your role requires two-factor authentication\. Below/),
  ).toBeVisible();

  // Set up meanwhile: the notice follows by itself.
  step = "sign_in";
  await expect(page.getByRole("button", { name: "Sign in again" })).toBeVisible();
  step = null;
  await expect(page.getByRole("button", { name: "Sign in again" })).toHaveCount(0);
});
