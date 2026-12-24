import { expect, test } from "@playwright/test";
import { staffApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// The shop's own roles (issue 287), as the Owner: duplicate a default role, choose what the copy
// may do, put a default role back, delete the copy. Default roles offer no delete.

test.use({ storageState: staffState("owner") });

test("duplicates a role, changes the copy and deletes it; default roles only reset", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const name = `E2E lead ${Date.now()}`;
  type Role = { key: string; name: { en: string }; permissions: string[] };
  const copy = async () =>
    ((await (await owner.get("/admin/roles")).json()) as { roles: Role[] }).roles.find(
      (r) => r.name.en === name,
    );

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/settings/staff-roles");
  await page.getByRole("button", { name: "Actions: Order manager" }).click();
  await expect(page.getByRole("menuitem", { name: "Reset to default" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /Delete/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await page.getByLabel("Name in English").fill(name);
  await page.getByLabel("Name in Bangla").fill("পরীক্ষার রোল");
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(page.getByText("Role duplicated").first()).toBeVisible();

  await page.getByRole("button", { name: `Actions: ${name}` }).click();
  await page.getByRole("menuitem", { name: "Change permissions" }).click();
  const audit = page.getByRole("switch", { name: "View the activity log" });
  await expect(audit).not.toBeChecked();
  await audit.click();
  // "View" off takes "change" with it; "change" on brings "view" back.
  const view = page.getByRole("switch", { name: "View orders", exact: true });
  const change = page.getByRole("switch", {
    name: "Confirm COD orders, cancel orders, add notes and tracking numbers",
    exact: true,
  });
  await view.click();
  await expect(change).not.toBeChecked();
  await change.click();
  await expect(view).toBeChecked();
  await expect(page.getByRole("switch", { name: "Issue refunds" })).toHaveCount(0);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Permissions saved").first()).toBeVisible();
  expect((await copy())!.permissions).toContain("audit.view");

  await page.getByRole("button", { name: "Actions: Order manager" }).click();
  await page.getByRole("menuitem", { name: "Reset to default" }).click();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(page.getByText("Role is back to its default").first()).toBeVisible();

  await page.getByRole("button", { name: `Actions: ${name}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Role deleted").first()).toBeVisible();
  expect(await copy()).toBeUndefined();
});

test("the drawers say what holds for that role: a location for a copy, no advice to duplicate", async ({
  page,
}) => {
  const open = async (role: string, item: string) => {
    await page.getByRole("button", { name: `Actions: ${role}` }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  const place = page.getByText("Each person with this copy also needs a showroom or warehouse");
  const advice = page.getByText("Duplicate it and change the copy.");
  const locked = page.getByText("This role cannot be changed or duplicated.");
  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/settings/staff-roles");

  for (const [role, scoped] of [
    ["Sales / Showroom", true],
    ["Warehouse / Stock", true],
    ["Accounts", false],
  ] as const) {
    await open(role, "Duplicate");
    await expect(page.getByLabel("Name in English")).toBeVisible();
    await expect(place).toHaveCount(scoped ? 1 : 0);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  for (const [role, copies] of [
    ["Owner", false],
    ["Developer / our support", false],
    ["Accounts", true],
  ] as const) {
    await open(role, "Show permissions");
    await expect(copies ? advice : locked).toBeVisible();
    await expect(copies ? locked : advice).toHaveCount(0);
    await page.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});
