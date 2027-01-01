import { expect, test, type Browser, type Page } from "@playwright/test";
import { createProduct, ok, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Prices below cost plus the minimum margin, in Medusa's admin (issue 2435): only the Owner saves
// them, with a reason. A minimum of 1%, so the prices of the other files stay above it.

const COST = 4_000; // the lowest price is 4,041
const REASON = "Clearing old stock";
const setMinimum = async (min_margin_pct: number) =>
  ok(
    await (
      await staffApi("owner")
    ).post("/admin/settings/pricing", { data: { value: { min_margin_pct } } }),
  );
test.beforeAll(() => setMinimum(1));
test.afterAll(() => setMinimum(0));

async function open(browser: Browser, role: string, path: string): Promise<Page> {
  const page = await (await browser.newContext({ storageState: staffState(role) })).newPage();
  await page.goto(`/app${path}`, { waitUntil: "domcontentloaded" });
  return page;
}
/** A product of 5,000 with a cost price. */
async function product(sku: string) {
  const owner = await staffApi("owner");
  const made = await createProduct(owner, { sku: `${sku}-${Date.now()}`, manageInventory: false });
  const variant = made.variants[0]!.id;
  await ok(await owner.post(`/admin/variants/${variant}/cost`, { data: { cost_amount: COST } }));
  return { ...made, variant };
}
const notice = (page: Page) => page.getByText(/^Not saved\. Below cost plus your minimum margin: /);
/** The next save gets no answer from the server. */
const fail = (page: Page, url: string) =>
  page.route(url, (route) => route.fulfill({ status: 503, json: { message: "down" } }), {
    times: 1,
  });

test("the Price box: refused, and the Owner's reason survives a failed save", async ({
  browser,
}) => {
  const { id, variant } = await product("E2E-LOW");

  const manager = await open(browser, "manager", `/products/${id}`);
  await manager.getByLabel("New price (whole taka)").fill("4010");
  await manager.getByRole("button", { name: "Save price" }).click();
  await expect(notice(manager)).toBeVisible();
  await expect(manager.getByLabel("Why this price?")).toHaveCount(0);

  const page = await open(browser, "owner", `/products/${id}`);
  await page.getByLabel("New price (whole taka)").fill("4010");
  await page.getByRole("button", { name: "Save price" }).click();
  await expect(notice(page)).toBeVisible();
  const reason = page.getByLabel("Why this price?");
  await reason.fill(REASON);
  await fail(page, `**/admin/variants/${variant}/shop-price`);
  await page.getByRole("button", { name: "Save with this reason" }).click();
  await expect(reason).toHaveCount(0);
  await page.getByRole("button", { name: "Save price" }).click();
  await expect(reason).toHaveValue(REASON);
  await page.getByRole("button", { name: "Save with this reason" }).click();
  await expect(page.getByText("Price saved")).toBeVisible();
  await expect(page.getByText("৳4,010").first()).toBeVisible();
});

test("the Bulk prices card, where the shop sells with them", async ({ browser }) => {
  const { id, variant } = await product("E2E-LOWBULK");
  const { quantity_prices } = await ok<{ quantity_prices: { enabled: boolean } }>(
    await (await staffApi("owner")).get(`/admin/variants/${variant}/quantity-prices`),
  );
  test.skip(!quantity_prices.enabled, "this client has no bulk prices");
  const page = await open(browser, "owner", `/products/${id}/variants/${variant}`);
  await page.getByRole("button", { name: "Add a bulk price" }).click();
  await page.getByLabel("From quantity").fill("10");
  await page.getByLabel("Price each (৳)").fill("4010");
  const save = page
    .getByRole("button", { name: "Add a bulk price" })
    .locator("..")
    .getByRole("button", { name: "Save" });
  await save.click();
  await expect(notice(page)).toBeVisible();
  const reason = page.getByLabel("Why this price?");
  await reason.fill(REASON);
  await fail(page, `**/admin/variants/${variant}/quantity-prices`);
  await page.getByRole("button", { name: "Save with this reason" }).click();
  await expect(reason).toHaveCount(0);
  await save.click();
  await expect(reason).toHaveValue(REASON);
  await page.getByRole("button", { name: "Save with this reason" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});

test("a price list whose products are not published: refused, then the Owner can switch it on", async ({
  browser,
}) => {
  const owner = await staffApi("owner");
  const { id, variant } = await product("E2E-LOWLIST");
  await ok(await owner.post(`/admin/products/${id}`, { data: { status: "draft" } }));
  const { price_list } = await ok<{ price_list: { id: string } }>(
    await owner.post("/admin/price-lists", {
      data: {
        title: "E2E low list",
        description: "E2E",
        type: "sale",
        status: "draft",
        prices: [{ variant_id: variant, currency_code: "bdt", amount: 4_010 }],
      },
    }),
  );
  const path = `/admin/price-lists/${price_list.id}`;
  const status = async () =>
    (await ok<{ price_list: { status: string } }>(await owner.get(path))).price_list.status;
  try {
    const page = await open(browser, "owner", `/price-lists/${price_list.id}`);
    const card = page.getByTestId("margin-check");
    await expect(card).toContainText("Nothing was checked");
    const reason = card.getByLabel("Why switch it on anyway?");
    await expect(reason).toHaveCount(0);

    // Medusa's edit form
    await page.goto(`/app/price-lists/${price_list.id}/edit`, { waitUntil: "domcontentloaded" });
    await page.getByRole("dialog").getByRole("combobox").click();
    await page.getByRole("option", { name: "Active" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(notice(page).first()).toBeVisible();
    expect(await status()).toBe("draft");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Continue" }).click();

    // While it closes, the form takes the focus back from the field.
    await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(0);
    await reason.fill(REASON);
    await card.getByRole("button", { name: "Switch on anyway" }).click();
    await expect(page.getByText("The price list is switched on")).toBeVisible();
    await expect(reason).toHaveCount(0);
    expect(await status()).toBe("active");
  } finally {
    await ok(await owner.delete(path));
  }
});
