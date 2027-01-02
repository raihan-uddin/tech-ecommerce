import { expect, test, type Browser, type Page } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// A price typed on Medusa's own pages for a staff order and an order edit, below cost plus the
// minimum margin: refused, and the Owner saves it with a reason in our dialog on top of them.

const COST = 4_000;
const REASON = "Last piece, box damaged";
test.setTimeout(90_000);

async function product() {
  const owner = await staffApi("owner");
  const made = await createProduct(owner, {
    sku: `E2E-TYPED-${Date.now()}`,
    manageInventory: false,
  });
  const variant = made.variants[0]!.id;
  await ok(await owner.post(`/admin/variants/${variant}/cost`, { data: { cost_amount: COST } }));
  return { title: made.title, variant };
}

/** A staff order with one product of 5,000, saved. */
async function draft(variant_id: string) {
  const owner = await staffApi("owner");
  const first = async (path: string, key: string) =>
    (await ok<Record<string, { id: string }[]>>(await owner.get(`${path}?limit=1`)))[key]![0]!.id;
  const { draft_order } = await ok<{ draft_order: { id: string } }>(
    await owner.post("/admin/draft-orders", {
      data: {
        region_id: await first("/admin/regions", "regions"),
        sales_channel_id: await first("/admin/sales-channels", "sales_channels"),
        email: `typed${Date.now()}@example.test`,
        items: [{ variant_id, quantity: 1 }],
      },
    }),
  );
  return draft_order.id;
}
const price = async (id: string) => {
  const res = await (await staffApi("owner")).get(`/admin/orders/${id}?fields=items.unit_price`);
  return (await ok<{ order: { items: { unit_price: number }[] } }>(res)).order.items[0]!.unit_price;
};

async function open(browser: Browser, role: string, lang: "en" | "bn", path: string) {
  const page = await (await browser.newContext({ storageState: staffState(role) })).newPage();
  const me = await ok<{ user: { id: string } }>(
    await (await staffApi(role)).get("/admin/users/me"),
  );
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key!, value!),
    [`technova.admin.lang.${me.user.id}`, lang],
  );
  await page.goto(`/app${path}`, { waitUntil: "domcontentloaded" });
  return page;
}
/** Types a unit price in the row of the product on Medusa's "Edit items" page. */
async function type(page: Page, title: string, amount: string) {
  const row = page.getByRole("dialog").locator("form").filter({ hasText: title });
  const button = row.getByRole("button").last();
  const field = row.locator("input").last();
  if (!(await field.isVisible())) await button.click();
  await field.fill(amount);
  await button.click();
}

test("a Manager gets the reason in the chosen language, and a good price goes through", async ({
  browser,
}) => {
  const { title, variant } = await product();
  const id = await draft(variant);
  const page = await open(browser, "manager", "bn", `/draft-orders/${id}/items`);
  await type(page, title, "3990");
  await expect(page.getByText(/^সেভ হয়নি। দাম খুব কম: /)).toBeVisible();
  await expect(page.locator("#order-price-reason")).toHaveCount(0);
  await type(page, title, "4500");
  await expect(page.getByRole("dialog").getByText("4,500").first()).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(`**/app/draft-orders/${id}`);
  expect(await price(id)).toBe(4500);
});

// Medusa's form sends the price along with the number of pieces (issue 2511).
for (const [role, lang, refusal] of [
  ["sales_showroom", "bn", "আপনার রোলে এটি করা যায় না।"],
  ["order_manager", "en", "Your role (order_manager) does not allow this."],
] as const) {
  test(`${role} changes the number of pieces on a draft, not the price`, async ({ browser }) => {
    const { title, variant } = await product();
    const id = await draft(variant);
    const page = await open(browser, role, lang, `/draft-orders/${id}/items`);
    const form = page.getByRole("dialog");
    const row = form.locator("form").filter({ hasText: title });
    const button = row.getByRole("button").last();
    await button.click();
    await row.locator("input").first().fill("3");
    await button.click();
    await expect(row.locator("input")).toHaveCount(0);
    await expect(row.getByText("3", { exact: true })).toBeVisible();

    await type(page, title, "4900");
    await expect(page.getByText(refusal)).toHaveCount(1);
    await type(page, title, "5000");
    await expect(row.locator("input")).toHaveCount(0);

    await form.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(`**/app/draft-orders/${id}`);
    const res = await (
      await staffApi("owner")
    ).get(`/admin/orders/${id}?fields=items.unit_price,items.quantity`);
    const { order } = await ok<{ order: { items: object[] } }>(res);
    expect(order.items).toMatchObject([{ quantity: 3, unit_price: 5000 }]);
  });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  test(`the Owner's dialog on top of the Edit items page, ${width} px wide`, async ({
    browser,
  }) => {
    const { title, variant } = await product();
    const id = await draft(variant);
    const page = await open(browser, "owner", "en", `/draft-orders/${id}/items`);
    await type(page, title, "3990");
    await expect(page.getByRole("dialog").getByText("3,990").first()).toBeVisible();
    await page.setViewportSize({ width, height });
    const save = page.getByRole("dialog").getByRole("button", { name: "Save", exact: true });
    await save.click();

    const dialog = page.getByRole("dialog", { name: "Sell below the lowest price?" });
    await expect(dialog).toContainText(`${title}`);
    await expect(dialog).toContainText("the customer pays ৳3,990 each. Lowest price: ৳4,0");
    // The keyboard works in it, and stays in it.
    const reason = dialog.getByLabel("Why this price?");
    await reason.click();
    await page.keyboard.type("No");
    await expect(reason).toHaveValue("No");
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);

    // Escape: back on the edit page, which goes on.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/draft-orders/${id}/items$`));
    expect(await price(id)).toBe(5000);
    await expect(page.getByText(/Nothing was saved yet\.$/)).toBeVisible();
    await expect(page.getByText(/ask the Owner/)).toHaveCount(0);
    await type(page, title, "3980");
    await save.click();
    await expect(reason).toHaveValue("No");
    await reason.fill(REASON);
    await dialog.getByRole("button", { name: "Save with this reason" }).click();
    await page.waitForURL(`**/app/draft-orders/${id}`);
    await expect(dialog).toHaveCount(0);
    expect(await price(id)).toBe(3980);

    // The next low price on this order asks for a reason of its own.
    await page.evaluate((path) => {
      history.pushState({}, "", path);
      dispatchEvent(new PopStateEvent("popstate"));
    }, `/app/draft-orders/${id}/items`);
    await type(page, title, "3970");
    await save.click();
    await expect(reason).toHaveValue("");
    await reason.fill(REASON);
    await dialog.getByRole("button", { name: "Save with this reason" }).click();
    await page.waitForURL(`**/app/draft-orders/${id}`);
    await page.evaluate((path) => {
      history.pushState({}, "", path);
      dispatchEvent(new PopStateEvent("popstate"));
    }, `/app/draft-orders/${id}/items`);
    await type(page, title, "3960");
    await save.click();
    await expect(reason).toHaveValue("");
  });
}

test("Medusa's own Convert button: the refusal shows in the chosen language", async ({
  browser,
}) => {
  const id = await draft((await product()).variant);
  const page = await open(browser, "owner", "bn", `/draft-orders/${id}`);
  // Only drafts of an earlier version can have an amount below 0: the answer is played here.
  await page.route("**/convert-to-order", (route) =>
    route.fulfill({
      status: 400,
      json: {
        type: "invalid_data",
        message:
          "Not converted: an amount is below 0. Remove that item or delivery from the draft, then press “Convert to order” again.",
      },
    }),
  );
  await page.getByRole("button", { name: "Convert to order" }).click();
  const confirm = page.getByRole("alertdialog").getByRole("button").last();
  if (await confirm.isVisible()) await confirm.click();
  await expect(page.getByText(/^ড্রাফটটি অর্ডারে বদলানো হয়নি: /)).toBeVisible();
});

test("an order edit, confirmed on the order's page", async ({ browser }) => {
  const { variant } = await product();
  const owner = await staffApi("owner");
  const { id } = await placeOrder(owner, await storeApi(owner), variant);
  const { order } = await ok<{ order: { items: { id: string }[] } }>(
    await owner.get(`/admin/orders/${id}?fields=items.id`),
  );
  await ok(await owner.post("/admin/order-edits", { data: { order_id: id } }));
  await ok(
    await owner.post(`/admin/order-edits/${id}/items/item/${order.items[0]!.id}`, {
      data: { quantity: 1, unit_price: 3990 },
    }),
  );
  await ok(await owner.post(`/admin/order-edits/${id}/request`));
  const page = await open(browser, "owner", "bn", `/orders/${id}`);
  await page
    .getByRole("button", { name: /confirm/i })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "সর্বনিম্ন দামের চেয়ে কমে বিক্রি করবেন?" });
  await dialog.getByLabel("কেন এই দাম?").fill(REASON);
  await dialog.getByRole("button", { name: "এই কারণ দিয়ে সেভ করুন" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => price(id)).toBe(3990);
});
