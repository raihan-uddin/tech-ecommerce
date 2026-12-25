import { expect, test } from "@playwright/test";
import { openScreen, staffState } from "../staff.ts";

// Issue 1922: the Owner reads who signed in. Signing the test staff in wrote the rows.

test.describe("sign-in log, Owner", () => {
  test.use({ storageState: staffState("owner") });

  test("lists sign-ins, filters them, and a name opens the person in Roles & staff", async ({
    page,
  }) => {
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    await openScreen(page, "/settings/sign-in-log");
    const main = page.locator("main");
    await expect(main.getByRole("heading", { name: "Sign-in log" })).toBeVisible();
    await expect(main.getByText("Signed in").first()).toBeVisible();

    const what = main.getByRole("combobox", { name: "What happened" });
    const filtered = page.waitForRequest((r) => r.url().includes("action=auth.lockout"));
    await what.click();
    await page.getByRole("option", { name: "Sign-in locked" }).click();
    await filtered;
    await what.click();
    await page.getByRole("option", { name: "All", exact: true }).click();

    const link = main.locator('a[href*="/settings/staff-roles#"]').first();
    const id = (await link.getAttribute("href"))!.split("#")[1]!;
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/settings/staff-roles#${id}$`));
    await expect(main.locator("tr.bg-ui-bg-highlight")).toHaveCount(1);
  });

  test("says so when the list of staff does not load", async ({ page }) => {
    await page.route("**/admin/staff", (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    await openScreen(page, "/settings/sign-in-log");
    await expect(page.locator("main").getByText("The staff list did not load.")).toBeVisible({
      timeout: 20_000,
    });
  });
});
