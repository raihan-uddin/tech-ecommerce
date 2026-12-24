import { expect, test } from "@playwright/test";
import { createProduct, ok, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Safety promises in product and category texts (issue 1881), as the Owner: a warning names the
// words, stays after the save, and never stops it.

test.use({ storageState: staffState("owner") });

test("a product text with a safety promise is warned about and still saves", async ({ page }) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-SAFETY-${Date.now()}`,
    manageInventory: false,
  });
  await ok(
    await owner.post(`/admin/products/${product.id}`, {
      data: { description: "A lock for fire doors." },
    }),
  );
  await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  // The English description, edited in Medusa's own form.
  await expect(page.locator("#product_core_safety")).toContainText(
    "The English product name or description says: “fire doors”.",
  );

  const features = page.locator("#product_details_features");
  const note = page.locator("#product_details_features_safety");
  await expect(note).toBeEmpty();
  await expect(note).toHaveAttribute("aria-live", "polite");
  await features.fill("Fail-safe lock\nFor an emergency exit");
  await expect(note).toContainText("This text says: “Fail-safe”, “emergency exit”.");
  await expect(features).toHaveAttribute("aria-describedby", "product_details_features_safety");

  const saved = page.waitForResponse(
    (r) => r.url().endsWith(`/admin/products/${product.id}/details`) && r.ok(),
  );
  await page
    .getByRole("heading", { name: "Model, warranty and key specs" })
    .locator("xpath=ancestor::div[contains(@class,'divide-y')][1]")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await saved;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(note).toContainText("“Fail-safe”, “emergency exit”");
  await features.fill("Holds the door shut while powered");
  await expect(note).toBeEmpty();

  await ok(await owner.delete(`/admin/products/${product.id}`));
});

test("a Bangla category text with a safety promise is warned about", async ({ page }) => {
  const owner = await staffApi("owner");
  const { product_category: category } = await ok<{ product_category: { id: string } }>(
    await owner.post("/admin/product-categories", {
      data: { name: `E2E safety ${Date.now()}`, is_active: false },
    }),
  );
  await page.goto(`/app/categories/${category.id}`, { waitUntil: "domcontentloaded" });
  await page.locator("#category_intro_bn").fill("ফায়ার ডোরের লক, বিদ্যুৎ গেলে খুলে যায়");
  await expect(page.locator("#category_intro_bn_safety")).toContainText(
    "“ফায়ার ডোর”, “বিদ্যুৎ গেলে খুলে যায়”",
  );
  await expect(page.locator("#category_intro_en_safety")).toBeEmpty();
  await ok(await owner.delete(`/admin/product-categories/${category.id}`));
});

test("a brand intro is warned about, and the note fits a phone", async ({ page }) => {
  const owner = await staffApi("owner");
  const name = `E2E safety ${Date.now()}`;
  const { brand } = await ok<{ brand: { id: string } }>(
    await owner.post("/admin/brands", { data: { name, handle: `e2e-safety-${Date.now()}` } }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/brands", { waitUntil: "domcontentloaded" });
  await page.getByRole("searchbox", { name: "Search brands" }).fill(name);
  await page.getByRole("row", { name }).getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator("#b-desc-en").fill("Locks for fire doors");
  await page.locator("#b-desc-bn").fill("লোডশেডিং হলে লক খুলে যায়");
  await expect(page.locator("#b-desc-en-safety")).toContainText("“fire doors”");
  await expect(page.locator("#b-desc-bn-safety")).toContainText("“লোডশেডিং হলে লক খুলে যায়”");
  for (const lang of ["en", "bn"]) {
    const note = page.locator(`#b-desc-${lang}-safety`);
    expect(await note.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const box = (await note.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await ok(await owner.delete(`/admin/brands/${brand.id}`));
});
