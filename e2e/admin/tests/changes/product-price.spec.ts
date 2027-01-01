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

test("Owner: the card price changes with the price in one save when it no longer fits (1 Jan 2027)", async ({
  browser,
}) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-CARD-${Date.now()}`,
    manageInventory: false,
  });
  const variantId = product.variants[0]!.id;
  const setPrices = async (amount: number, card: number) => {
    await ok(
      await owner.post(`/admin/products/${product.id}/variants/${variantId}`, {
        data: { prices: [{ currency_code: "bdt", amount }] },
      }),
    );
    await ok(
      await owner.post(`/admin/variants/${variantId}/pricing`, {
        data: { card_amount: card, call_for_price: false },
      }),
    );
  };
  const saved = async () => {
    const { pricing } = await ok<{ pricing: { amount: number; card_amount: number | null } }>(
      await owner.get(`/admin/variants/${variantId}/pricing`),
    );
    return { amount: pricing.amount, card: pricing.card_amount };
  };
  const page = await (await browser.newContext({ storageState: staffState("owner") })).newPage();
  const input = page.getByLabel("New price (whole taka)");
  const cardInput = page.getByLabel("New card price (whole taka)");
  const save = page.getByRole("button", { name: "Save price" });

  // A rise: cash 10000 → 10500 with card 10300. The card field comes up with the same 3 % markup.
  await setPrices(10000, 10300);
  await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  await input.fill("10500");
  await expect(page.getByText(/The card price ৳10,300 does not fit the new price/)).toBeVisible();
  await expect(page.getByText(/between ৳10,500 and ৳15,750/)).toBeVisible();
  await expect(cardInput).toHaveValue("10815");
  // Out of range: Save is off until it fits.
  await cardInput.fill("10400");
  await expect(page.getByText("Whole taka from ৳10,500 to ৳15,750 only")).toBeVisible();
  await expect(save).toBeDisabled();
  await cardInput.fill("10815");
  await save.click();
  await expect(page.getByText("Price saved")).toBeVisible();
  await expect.poll(saved).toEqual({ amount: 10500, card: 10815 });
  await expect(cardInput).toHaveCount(0);

  // A cut: cash 10000 → 5000 with card 12000: the suggestion 6000 keeps the 20 % markup.
  await setPrices(10000, 12000);
  await page.reload({ waitUntil: "domcontentloaded" });
  await input.fill("5000");
  await expect(cardInput).toHaveValue("6000");
  await save.click();
  await expect.poll(saved).toEqual({ amount: 5000, card: 6000 });
  // The box empties itself once it has the answer: a price typed before that would be lost.
  await expect(input).toHaveValue("");

  // A price that keeps the card price in range: no card field, the card price stays.
  await input.fill("5500");
  await expect(cardInput).toHaveCount(0);
  await save.click();
  await expect.poll(saved).toEqual({ amount: 5500, card: 6000 });
  await expect(input).toHaveValue("");

  // The server refuses the price alone when the card price no longer fits.
  const refused = await owner.post(`/admin/variants/${variantId}/shop-price`, {
    data: { amount: 3000 },
  });
  expect(refused.status()).toBe(400);

  // Issue 2377: a new price brings the suggestion back; what was typed or ticked for the old one
  // is dropped. Then "Remove the card price instead" saves the price with no card price (null).
  const removeCard = page.getByLabel("Remove the card price instead");
  await input.fill("3000");
  await cardInput.fill("4000");
  await removeCard.check();
  await input.fill("3100");
  await expect(removeCard).not.toBeChecked();
  await expect(cardInput).toBeEnabled();
  await expect(cardInput).not.toHaveValue("4000");
  await removeCard.check();
  await expect(cardInput).toBeDisabled();
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(saved).toEqual({ amount: 3100, card: null });
  await expect(cardInput).toHaveCount(0);
});
