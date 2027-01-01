import { expect, test } from "@playwright/test";
import { createProduct, ok, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// The Price box at the top of the product page (issue 2303): the Owner changes the price there and
// removes a conflicting "Price Bangladesh"; the save is the server's shop-price route (issue 2311,
// POST /admin/variants/:id/shop-price), audited as `price.update`.
// A role that may only view prices sees them read-only; a published product without a price says so.

type Price = {
  amount: number;
  currency_code: string;
  min_quantity?: number | null;
  rules?: Record<string, string>;
};
const variantPrices = async (productId: string, variantId: string) => {
  const owner = await staffApi("owner");
  const { variant } = await ok<{ variant: { prices: Price[] } }>(
    await owner.get(
      `/admin/products/${productId}/variants/${variantId}?fields=prices.amount,prices.currency_code,prices.min_quantity,prices.price_rules.attribute,prices.price_rules.value`,
    ),
  );
  return variant.prices;
};

test("Owner: a new price in the box, and the conflicting Price Bangladesh goes", async ({
  browser,
}) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-PRICE-${Date.now()}`,
    manageInventory: false,
  });
  const variantId = product.variants[0]!.id;
  const { regions } = await ok<{ regions: { id: string }[] }>(
    await owner.get("/admin/regions?limit=1&fields=id"),
  );
  await ok(
    await owner.post(`/admin/products/${product.id}/variants/${variantId}`, {
      data: {
        prices: [
          { currency_code: "bdt", amount: 5000 },
          { currency_code: "bdt", amount: 4500, rules: { region_id: regions[0]!.id } },
          { currency_code: "bdt", amount: 4000, min_quantity: 10 },
        ],
      },
    }),
  );

  const page = await (await browser.newContext({ storageState: staffState("owner") })).newPage();
  await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  const priceHeading = page.getByRole("heading", { name: "Price", exact: true });
  await expect(priceHeading).toBeVisible();
  // At the top: right under the product's title card, before Media (not at the bottom of the page).
  const titleHeading = page.getByRole("heading", { name: product.title, exact: true });
  const mediaHeading = page.getByRole("heading", { name: "Media", exact: true });
  await expect(mediaHeading).toBeVisible();
  const follows = async (a: typeof priceHeading, b: typeof priceHeading) =>
    a.evaluate(
      (el, other) => !!(el.compareDocumentPosition(other!) & Node.DOCUMENT_POSITION_FOLLOWING),
      await b.elementHandle(),
    );
  expect(await follows(titleHeading, priceHeading)).toBe(true);
  expect(await follows(priceHeading, mediaHeading)).toBe(true);
  await expect(page.getByText("৳4,500").first()).toBeVisible();
  await expect(page.getByText(/also has a “Price Bangladesh” of ৳4,500/)).toBeVisible();
  await expect(page.getByLabel(/Remove “Price Bangladesh” when I save/)).toBeChecked();
  await page.getByLabel("New price (whole taka)").fill("5200");
  await page.getByRole("button", { name: "Save price" }).click();
  await expect(page.getByText("Price saved")).toBeVisible();

  // Price BDT changed, the quantity price kept as it was, no region price left.
  const shape = (p: Price) => ({
    amount: p.amount,
    min_quantity: p.min_quantity ?? null,
    region: p.rules?.region_id ?? null,
  });
  await expect
    .poll(async () =>
      (await variantPrices(product.id, variantId)).map(shape).sort((a, b) => a.amount - b.amount),
    )
    .toEqual([
      { amount: 4000, min_quantity: 10, region: null },
      { amount: 5200, min_quantity: null, region: null },
    ]);
  await expect(page.getByText(/also has a “Price Bangladesh”/)).toHaveCount(0);

  const { entries } = await ok<{
    entries: { actor_role: string; after: { prices?: { amount: number }[] } | null }[];
  }>(await owner.get(`/admin/audit?action=price.update&entity_id=${variantId}&limit=50`));
  expect(
    entries.some(
      (e) => e.actor_role === "owner" && e.after?.prices?.some((p) => p.amount === 5200),
    ),
  ).toBe(true);
});

test("Accounts: sees the price, cannot change it; a published product without a price warns", async ({
  browser,
}) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-NOPRICE-${Date.now()}`,
    manageInventory: false,
  });
  await ok(
    await owner.post(`/admin/products/${product.id}/variants/${product.variants[0]!.id}`, {
      data: { prices: [] },
    }),
  );
  const page = await (await browser.newContext({ storageState: staffState("accounts") })).newPage();
  await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Price", exact: true })).toBeVisible();
  await expect(page.getByText("This product has no price: customers cannot buy it.")).toBeVisible();
  await expect(page.getByText("What customers pay. Your role cannot change prices.")).toBeVisible();
  await expect(page.getByLabel("New price (whole taka)")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save price" })).toHaveCount(0);
});

test("Owner: a new price that leaves the card price outside 1–1.5 × cannot be saved (issue 2350)", async ({
  browser,
}) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-CARD-${Date.now()}`,
    manageInventory: false,
  });
  const variantId = product.variants[0]!.id;
  await ok(
    await owner.post(`/admin/products/${product.id}/variants/${variantId}`, {
      data: { prices: [{ currency_code: "bdt", amount: 5000 }] },
    }),
  );
  await ok(
    await owner.post(`/admin/variants/${variantId}/pricing`, {
      data: { card_amount: 6000, call_for_price: false },
    }),
  );

  const page = await (await browser.newContext({ storageState: staffState("owner") })).newPage();
  await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  const input = page.getByLabel("New price (whole taka)");
  const save = page.getByRole("button", { name: "Save price" });
  // 6000 is above 1.5 × 3000: Save is off, and the box says to change the card price first.
  await input.fill("3000");
  await expect(
    page.getByText(/The card price ৳6,000 must be between ৳3,000 and 1.5 × it/),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Change or remove the card price first" }),
  ).toHaveAttribute("href", new RegExp(`/products/${product.id}/variants/${variantId}$`));
  await expect(save).toBeDisabled();
  // The server refuses it too.
  const refused = await owner.post(`/admin/variants/${variantId}/shop-price`, {
    data: { amount: 3000 },
  });
  expect(refused.status()).toBe(400);

  // 4500 keeps 6000 within 1–1.5 ×: saved, the card price stays.
  await input.fill("4500");
  await expect(page.getByText(/must be between/)).toHaveCount(0);
  await save.click();
  await expect(page.getByText("Price saved")).toBeVisible();
  await expect
    .poll(async () => (await variantPrices(product.id, variantId)).map((p) => p.amount))
    .toEqual([4500]);
});
