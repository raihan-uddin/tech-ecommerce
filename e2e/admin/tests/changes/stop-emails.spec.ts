import { expect, test } from "@playwright/test";
import { openScreen, staffState } from "../../staff.ts";

// "Stop review and alert emails" under the customer list (issues 1738, 1718): nothing is ticked
// to start with, so staff stop only what the person asked for.
test.use({ storageState: staffState("owner") });

test("starts with nothing ticked, and sends only the kind that is ticked", async ({ page }) => {
  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/customers");
  const email = page.locator("#stop_emails_address");
  const reviews = page.getByRole("checkbox", { name: "Review requests" });
  const alerts = page.getByRole("checkbox", { name: "Price and back-in-stock alerts" });
  const stop = page.getByRole("button", { name: "Stop these emails" });
  const alertsNote = page.getByText("Stopping alerts also cancels alerts");

  await expect(reviews).not.toBeChecked();
  await expect(alerts).not.toBeChecked();
  await expect(stop).toBeDisabled();
  await email.fill("someone@example.test");
  await expect(stop).toBeDisabled(); // an address alone is not enough
  await alerts.click();
  await expect(alertsNote).toBeVisible();
  await expect(stop).toBeEnabled();
  await alerts.click();
  await expect(alertsNote).toBeHidden();
  await expect(stop).toBeDisabled();

  await reviews.click();
  const answer = page.waitForResponse((r) => r.url().endsWith("/admin/email-opt-outs"));
  await stop.click();
  const res = await answer;
  expect(res.status()).toBe(200);
  expect(res.request().postDataJSON()).toEqual({
    email: "someone@example.test",
    topics: ["reviews"],
  });
  // Empty again, so the next person's choice is made anew.
  await expect(email).toHaveValue("");
  await expect(reviews).not.toBeChecked();
  await expect(stop).toBeDisabled();
});
