import { expect, test } from "@playwright/test";
import { staffState } from "../staff.ts";

// Where the admin starts (issue 2137): a role that may not see Orders is not met by "Access Denied".
for (const [role, start] of [
  ["owner", "/app/orders"],
  ["writer", "/app/products"],
] as const) {
  test.describe(role, () => {
    test.use({ storageState: staffState(role) });
    test(`${role} starts on ${start}`, async ({ page }) => {
      await page.goto("/app");
      await expect(page).toHaveURL(new RegExp(`${start}$`));
      await expect(page.getByText("Access Denied")).toHaveCount(0);
    });
  });
}
