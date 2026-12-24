import { expect, test } from "@playwright/test";
import { createProduct, ok, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// A promotion that sells below cost plus the minimum margin (issue 352). Medusa's edit form shows
// nothing when the server refuses, and its create form a few seconds only: our notice stays.

test.use({ storageState: staffState("owner") });

type Promotion = { id: string; code: string; status: string };

test("is refused with a notice that stays, and goes on with a reason", async ({ page }) => {
  const owner = await staffApi("owner");
  const run = Date.now();
  const product = await createProduct(owner, { sku: `E2E-MARGIN-${run}`, manageInventory: false });
  const { product: full } = await ok<{ product: { variants: { id: string }[] } }>(
    await owner.get(`/admin/products/${product.id}?fields=variants.id`),
  );
  const variant = full.variants[0]!.id;
  await ok(
    await owner.post(`/admin/variants/${variant}/cost`, { data: { cost_amount: 1_000_000 } }),
  );
  const { promotion } = await ok<{ promotion: Promotion }>(
    await owner.post("/admin/promotions", {
      data: {
        code: `E2EMARGIN${run}`,
        type: "standard",
        status: "draft",
        is_automatic: false,
        application_method: {
          type: "percentage",
          target_type: "items",
          allocation: "across",
          value: 10,
          currency_code: "bdt",
          target_rules: [{ attribute: "items.product.id", operator: "in", values: [product.id] }],
        },
      },
    }),
  );
  const read = async (query: string) =>
    (await ok<{ promotions: Promotion[] }>(await owner.get(`/admin/promotions?${query}`)))
      .promotions;
  const notice = page.getByText(/^Not saved\. This promotion would sell \d+ products? below cost/);
  const created = `E2ENEW${run}`;
  try {
    // Medusa's edit form
    await page.goto(`/app/promotions/${promotion.id}/edit`, { waitUntil: "domcontentloaded" });
    await page.getByRole("radio", { name: /^Active/ }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(notice).toBeVisible();
    await expect(page.getByRole("heading", { name: "Edit Promotion Details" })).toBeVisible();
    expect((await read(`id=${promotion.id}`))[0]!.status).toBe("draft");

    // The card
    await page.goto(`/app/promotions/${promotion.id}`, { waitUntil: "domcontentloaded" });
    const card = page.getByTestId("margin-check");
    await expect(card).toContainText(
      "Below cost plus your minimum margin: 1 of 1 checked products.",
    );
    await expect(card).toContainText("Not checked, no cost price: 0");
    const go = card.getByRole("button", { name: "Switch on anyway" });
    await expect(go).toBeDisabled();
    await card.getByLabel("Why switch it on anyway?").fill("Clearance of an old model");
    await go.click();
    await expect(page.getByText("The promotion is switched on")).toBeVisible();
    await expect(go).toBeHidden();
    expect((await read(`id=${promotion.id}`))[0]!.status).toBe("active");

    // Medusa's create form, opened from the list as staff do: nothing typed is lost
    await page.goto("/app/promotions", { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "Create" }).click();
    await page.getByRole("radio", { name: /^Percentage off order/ }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("radio", { name: /^Active/ }).click();
    await page.locator('input[name="code"]').fill(created);
    await page.locator('input[name="application_method.value"]').fill("10");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(notice.first()).toBeVisible();
    await page.waitForTimeout(6_000); // Medusa's own pop-up is gone by now
    await expect(notice).toHaveCount(1);
    await expect(notice).toBeVisible();
    await page.getByRole("tab", { name: "Details" }).click();
    await expect(page.locator('input[name="code"]')).toHaveValue(created);
    await page.getByRole("radio", { name: /^Draft/ }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await read(`code=${created}`))[0]?.status).toBe("draft");
  } finally {
    for (const { id } of [promotion, ...(await read(`code=${created}`))]) {
      await ok(await owner.delete(`/admin/promotions/${id}`));
    }
    await ok(await owner.delete(`/admin/products/${product.id}`));
  }
});
