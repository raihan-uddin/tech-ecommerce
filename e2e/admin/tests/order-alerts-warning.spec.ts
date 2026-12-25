import { expect, test } from "@playwright/test";
import { loaded, openScreen, staffState } from "../staff.ts";

// No order alert address (issue 2135): System status and the Order alerts tab say so. The setting is
// played here, so the shop is not changed.

test.use({ storageState: staffState("owner") });

test("no order alert address: a warning on both pages, gone once one is saved", async ({
  page,
}) => {
  let emails: string[] = [];
  await page.route("**/admin/settings/order_alerts", (route) => {
    if (route.request().method() === "POST") {
      ({ emails } = (route.request().postDataJSON() as { value: { emails: string[] } }).value);
    }
    return route.fulfill({ json: { key: "order_alerts", value: { emails } } });
  });
  await page.route("**/admin/system-status", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ json: { ...(await answer.json()), order_alerts: emails.length > 0 } });
  });
  const statusWarning = page.getByText(/^No order alert address is set/);
  const tabWarning = page.getByText(/^No address is set\./);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/settings/system-status");
  await expect(statusWarning).toBeVisible();

  await openScreen(page, "/settings/business");
  await page.getByRole("tab", { name: "Order alerts", exact: true }).click();
  await loaded(page, "Order alerts");
  await expect(tabWarning).toBeVisible();
  await page.getByRole("textbox", { name: "Order alert emails" }).fill("orders@example.test");
  await expect(tabWarning).toBeVisible();
  await page.getByRole("button", { name: "Save alert emails" }).click();
  await expect(tabWarning).toHaveCount(0);

  await page.goto("/app/settings/system-status", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Emails", exact: true })).toBeVisible();
  await expect(statusWarning).toHaveCount(0);
});
