import { expect, test } from "@playwright/test";
import { createProduct, ok, shopChannel, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// "How does the customer pay?" on a phone order that staff make (issue 1934).

test.use({ storageState: staffState("owner") });
// Each test makes its own draft first.
test.setTimeout(60_000);

/** A draft for home delivery: no payment chosen yet. */
async function phoneOrder() {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-PHONE-${Date.now()}`,
    manageInventory: false,
  });
  const { regions } = await ok<{ regions: { id: string }[] }>(
    await owner.get("/admin/regions?limit=1"),
  );
  const { shipping_options } = await ok<{
    shipping_options: { id: string; type: { code: string } }[];
  }>(await owner.get("/admin/shipping-options?fields=id,type.code"));
  const { draft_order } = await ok<{ draft_order: { id: string } }>(
    await owner.post("/admin/draft-orders", {
      data: {
        region_id: regions[0]!.id,
        sales_channel_id: await shopChannel(owner),
        email: "phone@e2e.invalid",
        shipping_address: { first_name: "Test", city: "Dhaka", country_code: "bd" },
        items: [{ variant_id: product.variants[0]!.id, quantity: 1 }],
      },
    }),
  );
  const edit = `/admin/draft-orders/${draft_order.id}/edit`;
  const delivery = shipping_options.find((o) => o.type.code === "delivery-dhaka")!;
  await ok(await owner.post(edit));
  await ok(
    await owner.post(`${edit}/shipping-methods`, { data: { shipping_option_id: delivery.id } }),
  );
  await ok(await owner.post(`${edit}/confirm`));
  const provider = async () =>
    (
      await ok<{
        order: { payment_collections: { payments: { provider_id: string }[] }[] };
      }>(
        await owner.get(
          `/admin/orders/${draft_order.id}?fields=payment_collections.payments.provider_id`,
        ),
      )
    ).order.payment_collections.flatMap((c) => c.payments.map((p) => p.provider_id));
  return { id: draft_order.id, owner, provider };
}

test("refused without a choice; with one the order is cash on delivery", async ({ page }) => {
  const { id, provider } = await phoneOrder();
  await page.goto(`/app/draft-orders/${id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "How does the customer pay?" })).toBeVisible();
  const convert = async () => {
    await page.getByRole("button", { name: "Convert to order" }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
  };
  await convert();
  await expect(page.getByText("First choose how the customer pays").first()).toBeVisible();

  await page.getByRole("radio", { name: "Cash on delivery" }).click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("radio", { name: "Cash on delivery" })).toBeChecked();
  await convert();
  await expect(page).toHaveURL(new RegExp(`/app/orders/${id}`));
  expect(await provider()).toEqual(["pp_system_default"]);
});

test("on a phone in Bangla: the choices fit the screen and are saved", async ({ page }) => {
  const { id, owner } = await phoneOrder();
  const { user } = await ok<{ user: { id: string } }>(await owner.get("/admin/users/me"));
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key!, value!),
    [`technova.admin.lang.${user.id}`, "bn"],
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/draft-orders/${id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "গ্রাহক কীভাবে টাকা দেবেন?" })).toBeVisible();
  for (const name of ["ক্যাশ অন ডেলিভারি", "শোরুমে পেমেন্ট"]) {
    const box = (await page.getByText(name, { exact: true }).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await page.getByRole("radio", { name: "শোরুমে পেমেন্ট" }).click();
  await expect(page.getByText("সেভ হয়েছে").first()).toBeVisible();
  await expect(page.getByRole("radio", { name: "শোরুমে পেমেন্ট" })).toBeChecked();
});
