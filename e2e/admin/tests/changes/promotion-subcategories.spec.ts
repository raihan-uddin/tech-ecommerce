import { expect, test } from "@playwright/test";
import { createProduct, ok, staffApi, storeApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// A promotion on a category (issue 2048): Medusa counts only products placed in that very category.
// The promotion's page names the subcategories left out and adds them; then the coupon works.

test.use({ storageState: staffState("owner") });

test("a promotion names the subcategories it leaves out, and adds them on request", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const run = Date.now();
  const category = async (name: string, parent?: string) => {
    const { product_category } = await ok<{ product_category: { id: string; name: string } }>(
      await owner.post("/admin/product-categories", {
        data: {
          name: `E2E ${name} ${run}`,
          is_active: true,
          ...(parent && { parent_category_id: parent }),
        },
      }),
    );
    return product_category;
  };
  const cameras = await category("Cameras");
  const dome = await category("Dome", cameras.id);
  const product = await createProduct(owner, { sku: `E2E-SUB-${run}`, manageInventory: false });
  await ok(
    await owner.post(`/admin/product-categories/${dome.id}/products`, {
      data: { add: [product.id] },
    }),
  );
  const inCameras = [
    { attribute: "items.product.categories.id", operator: "in", values: [cameras.id] },
  ];
  // "Buy 1, get 1 free" has the condition twice: on what is bought and on what is free.
  const code = `E2ESUB${run}`;
  const { promotion } = await ok<{ promotion: { id: string } }>(
    await owner.post("/admin/promotions", {
      data: {
        code,
        type: "buyget",
        status: "active",
        is_automatic: false,
        application_method: {
          type: "percentage",
          target_type: "items",
          allocation: "each",
          value: 100,
          max_quantity: 1,
          currency_code: "bdt",
          buy_rules_min_quantity: 1,
          apply_to_quantity: 1,
          buy_rules: inCameras,
          target_rules: inCameras,
        },
      },
    }),
  );
  try {
    const store = await storeApi(owner);
    const { regions } = await ok<{ regions: { id: string }[] }>(await store.get("/store/regions"));
    const { cart } = await ok<{ cart: { id: string } }>(
      await store.post("/store/carts", {
        data: {
          region_id: regions[0]!.id,
          items: [{ variant_id: product.variants[0]!.id, quantity: 2 }],
        },
      }),
    );
    const coupon = async () =>
      (await store.post(`/store/carts/${cart.id}/coupon`, { data: { code } })).status();
    expect(await coupon()).toBe(400);

    await page.goto(`/app/promotions/${promotion.id}`, { waitUntil: "domcontentloaded" });
    const notice = page.getByText("leaves out subcategories");
    await expect(notice).toContainText(`: ${dome.name}.`);
    await page.getByRole("button", { name: "Add subcategories" }).click();
    await expect(notice).toBeHidden();

    expect(await coupon()).toBe(200);
  } finally {
    await ok(await owner.delete(`/admin/promotions/${promotion.id}`));
  }
});
