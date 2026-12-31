import { expect, test } from "@playwright/test";
import { ok, staffApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// The list of online money that waits for staff, on the order queue (issue 518). The payment is
// made by the seed (seed-staff.cjs); saving goes to the real server, which asks no gateway.

test.use({ storageState: staffState("owner") });

test("a refund that staff sent is recorded, and the payment leaves the list", async ({ page }) => {
  const openQueue = async () => {
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    await openScreen(page, "/order-queue");
  };
  await openQueue();
  const list = page
    .getByTestId("unsettled-payments")
    .filter({ has: page.getByRole("heading", { name: "Paid, no order: refund needed" }) });
  const row = list.getByRole("listitem").filter({ hasText: "e2e518" });
  await expect(row).toContainText("SSLCOMMERZ · ৳500 · e2e518");

  const record = row.getByRole("button", { name: "Record: I have sent this refund" });
  await expect(record).toBeDisabled(); // no reference yet
  await row.getByLabel("Refund reference from SSLCOMMERZ").fill("E2E-REFUND-1");
  await record.click();
  await page
    .getByRole("alertdialog", { name: "Did you send ৳500 from the SSLCOMMERZ merchant panel?" })
    .getByRole("button", { name: "Yes, I sent it" })
    .click();
  await expect(row).toBeHidden();

  // It is saved: also gone after a reload, and recorded once.
  await openQueue();
  await expect(row).toBeHidden();
  const owner = await staffApi("owner");
  const { payment } = await ok<{ payment: { refunds: { amount: number; note: string }[] } }>(
    await owner.get("/admin/payments/pay_e2e_518?fields=refunds.amount,refunds.note"),
  );
  expect(payment.refunds).toMatchObject([{ amount: 500, note: "E2E-REFUND-1" }]);
});
