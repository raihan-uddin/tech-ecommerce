import { expect, test } from "@playwright/test";
import { loaded, openScreen, staffState } from "../staff.ts";

// The warning on a payment gateway's card (issue 503) follows what is saved: checkout stays in
// test mode until Save, whatever is picked on the card. The server's answers are played here, so
// no key is needed and the shop is not changed.

test.use({ storageState: staffState("owner") });

const WARNING = /^Test mode is on at checkout/;

test("test mode warning: stays while Live is only picked, goes once it or the switch is saved", async ({
  page,
}) => {
  const saved: Record<string, string> = { enabled: "on", mode: "sandbox" };
  const field = (key: string, label: string, options: string[]) => ({
    key,
    label,
    secret: false,
    required: key === "mode",
    value: saved[key],
    options,
    removal: null,
  });
  const card = () => ({
    slug: "bkash",
    name: "Test gateway",
    category: "payments",
    configured: true,
    edit_requires: "staff.manage",
    fields: [
      field("enabled", "Show at checkout", ["off", "on"]),
      field("mode", "Mode", ["sandbox", "live"]),
    ],
  });
  await page.route("**/admin/integrations", (route) =>
    route.fulfill({ json: { integrations: [card()] } }),
  );
  await page.route("**/admin/integrations/bkash", (route) => {
    Object.assign(saved, (route.request().postDataJSON() as { values: object }).values);
    return route.fulfill({ json: { integration: card() } });
  });

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/settings/business");
  await page.getByRole("tab", { name: "Integrations", exact: true }).click();
  await loaded(page, "Integrations");
  const warning = page.getByText(WARNING);
  const pick = async (box: RegExp, option: RegExp) => {
    await page.getByRole("combobox", { name: box }).click();
    await page.getByRole("option", { name: option }).press("Enter");
  };
  const save = page.getByRole("button", { name: "Save Test gateway" });
  await expect(warning).toBeVisible();

  // Picked, not saved: checkout is still in test mode.
  await pick(/^Mode/, /^Live/);
  await expect(save).toBeEnabled();
  await expect(warning).toBeVisible();
  await save.click();
  await expect(warning).toHaveCount(0);
  expect(saved.mode).toBe("live");

  // Back in test mode, then hidden at checkout.
  await pick(/^Mode/, /^Sandbox/);
  await expect(warning).toHaveCount(0);
  await save.click();
  await expect(warning).toBeVisible();
  await pick(/^Show at checkout/, /^Off/);
  await expect(warning).toBeVisible();
  await save.click();
  await expect(warning).toHaveCount(0);
});
