import { expect, test, type Page } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Money on a cash on delivery order before its delivery (issue 1921): only an advance, in our own
// box, for roles that may record money. Medusa's "Capture payment" is on the page, but hidden.

test.setTimeout(60_000);

async function cashOrder() {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-ADVANCE-${Date.now()}`,
    manageInventory: false,
  });
  const { id } = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const { order } = await ok<{ order: { total: number } }>(
    await owner.get(`/admin/orders/${id}?fields=total`),
  );
  return { id, total: order.total };
}

const SIZES = [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
];
const taka = (n: number) => n.toLocaleString("en-IN");
async function noCoreButtons(page: Page) {
  const capture = page.locator("button", { hasText: "Capture payment" });
  await expect(capture).toHaveCount(1); // Medusa still draws it: hidden is not the same as gone
  await expect(capture).toBeHidden();
  await expect(page.getByRole("button", { name: /^(Capture|Mark as paid)/ })).toHaveCount(0);
}

test.describe("as Order manager", () => {
  test.use({ storageState: staffState("order_manager") });
  test("sees no button that records money", async ({ page }) => {
    const { id } = await cashOrder();
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
      await noCoreButtons(page);
      await expect(page.getByRole("button", { name: "Record an advance" })).toHaveCount(0);
    }
  });
});

test.describe("as Accounts", () => {
  test.use({ storageState: staffState("accounts") });
  test("records an advance; only the rest is left to collect", async ({ page }) => {
    const { id, total } = await cashOrder();
    let left = total;
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
      await noCoreButtons(page);
      const field = page.getByLabel("Advance received (৳)");
      const button = page.getByRole("button", { name: "Record an advance" });
      await field.fill(String(left + 1));
      await button.click();
      await expect(page.getByRole("alert").filter({ hasText: "Write a whole amount" })).toHaveText(
        new RegExp(`from ৳1 to .*${taka(left)}\\.$`),
      );
      const box = (await button.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);

      left -= 1000;
      await field.fill("1000");
      await button.click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText(taka(left));
      await dialog.getByRole("button", { name: "Record an advance" }).click();
      await expect(
        page.getByText(
          new RegExp(
            `^Advance recorded: .*${taka(total - left)}\\. Left to collect at the delivery: .*${taka(left)}\\.$`,
          ),
        ),
      ).toBeVisible();
      await expect(field).toHaveValue("");
    }
  });
});
