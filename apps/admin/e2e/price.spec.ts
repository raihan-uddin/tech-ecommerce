import { expect, test, type Page } from "@playwright/test";

// Issue 2314: price, card price, call for price and cost on the product screen, on the fake API
// (e2e/fake-medusa.mjs, "Prices of the product screen"). The default roles' rights, as
// packages/permissions/default-matrix.json gives them.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const v1 = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V01";
const v2 = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V02";
const pricing = `/admin/variants/${v1}/pricing`;
const shopPrice = `/admin/variants/${v1}/shop-price`;
// Every shop price save sends the prices it was made from (`expected`, issue 2377).
const cost = `/admin/variants/${v1}/cost`;

const role = (name: string, permissions: string[]) => ({
  role: name,
  permissions,
  hidden_menu: [],
});
const owner = role("owner", [
  "catalogue.view",
  "catalogue.edit",
  "catalogue.edit_content",
  "prices.view",
  "prices.edit",
  "cost.view",
  "cost.edit",
]);
const manager = role("manager", [
  "catalogue.view",
  "catalogue.edit",
  "catalogue.edit_content",
  "prices.view",
  "prices.edit",
  "cost.view",
]);
const accounts = role("accounts", ["catalogue.view", "prices.view", "cost.view"]);
const writer = role("writer", ["catalogue.view", "catalogue.edit_content"]);
const orderManager = role("order_manager", ["catalogue.view", "prices.view"]);
// A custom role that may change prices but not see costs.
const pricer = role("custom", ["catalogue.view", "catalogue.edit", "prices.view", "prices.edit"]);

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function posted(path: string): Promise<unknown> {
  return (await fetch(`${fake}/fake/body?path=${path}`)).json();
}

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith("POST /admin/variants/"));
}

async function publish() {
  await fetch(`${fake}/admin/products/${id}`, {
    method: "POST",
    headers: { authorization: "Bearer x" },
    body: JSON.stringify({ status: "published" }),
  });
}

async function open(page: Page, as: Record<string, unknown>) {
  await fakePost("/fake/me", as);
  await page.context().addCookies([
    {
      name: "__Host-tn_admin",
      value: token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" }),
      url: app.replace("http:", "https:"),
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto(`/catalogue/products/${id}`);
}

const prices = (page: Page) => page.getByRole("group", { name: "Prices" });
const tile = (page: Page, label: string) =>
  prices(page).locator("div.rounded-xl", { has: page.getByText(label, { exact: true }) });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  for (const [w, h] of [
    [1440, 960],
    [1280, 800],
    [834, 1112],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.screenshot({
      path: `${dir}/${process.env.CLIENT}-${name}-${w}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1440, height: 960 });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("Owner sees cash price, card price, cost and margin as tiles (৳, BD grouping)", async ({
  page,
}) => {
  await open(page, owner);
  await expect(tile(page, "Cash price")).toContainText("৳18,500");
  await expect(tile(page, "Card price")).toContainText("৳19,425");
  await expect(tile(page, "Cost · margin")).toContainText("৳16,000 · margin 13.5%");
  await expect(prices(page).getByRole("heading")).toHaveCount(0);
  await expect(page.getByText("Stock", { exact: true })).toHaveCount(0);
  await shot(page, "owner");
});

test("several variants: one row each, with title and SKU", async ({ page }) => {
  await fakePost("/fake/variants", { two: true });
  await open(page, owner);
  const first = prices(page).getByRole("heading", { name: "4 mm lens · DC-4MP-01" });
  const second = prices(page).getByRole("heading", { name: "2.8 mm lens · DC-4MP-02" });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await expect(prices(page).getByText("৳24,000")).toBeVisible();
  await prices(page)
    .getByRole("button", { name: "Change cash price of 2.8 mm lens · DC-4MP-02" })
    .click();
  await page.getByLabel("New cash price (whole taka)").fill("25000");
  await page.keyboard.press("Enter");
  await expect(prices(page).getByText("৳25,000")).toBeVisible();
  expect(await posted(`/admin/variants/${v2}/shop-price`)).toEqual({
    amount: 25000,
    remove_region: false,
    expected: expect.objectContaining({ call_for_price: false }),
  });
  await shot(page, "variants");
});

test("a whole-taka price saves through the shop-price route with Enter; the tile shows it and Saved", async ({
  page,
}) => {
  await open(page, manager);
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  const field = page.getByLabel("New cash price (whole taka)");
  await expect(field).toBeFocused();
  await field.fill("abc");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Enter a whole number of taka above 0")).toBeVisible();
  await field.fill("19500.5");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Enter a whole number of taka above 0")).toBeVisible();
  expect(await writes()).toEqual([]);
  // ৳19,000 still fits the card price ৳19,425: nothing more is sent.
  await field.fill("19,000");
  await page.keyboard.press("Enter");
  await expect(tile(page, "Cash price")).toContainText("৳19,000");
  await expect(prices(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted(shopPrice)).toEqual({
    amount: 19000,
    remove_region: false,
    expected: expect.any(Object),
  });
  expect(await writes()).toEqual([`POST ${shopPrice}`]);
});

test("a region price is explained in one sentence and removed on save (ticked by default)", async ({
  page,
}) => {
  await fakePost("/fake/pricing", { region: 17500 });
  await open(page, owner);
  await expect(tile(page, "Cash price")).toContainText("৳17,500");
  await expect(
    page.getByText(
      "This product also has a “Price Bangladesh” of ৳17,500, which customers pay instead of the shop price ৳18,500.",
    ),
  ).toBeVisible();
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  const remove = page.getByRole("checkbox", {
    name: "Remove “Price Bangladesh” when I save (recommended)",
  });
  await expect(remove).toBeChecked();
  await shot(page, "region");
  await page.getByLabel("New cash price (whole taka)").fill("19000");
  await prices(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(tile(page, "Cash price")).toContainText("৳19,000");
  expect(await posted(shopPrice)).toEqual({
    amount: 19000,
    remove_region: true,
    expected: expect.any(Object),
  });
  await expect(page.getByText("“Price Bangladesh”")).toHaveCount(0);
});

test("a region price below the shop price: raising what customers pay needs no Owner", async ({
  page,
}) => {
  await fakePost("/fake/pricing", { region: 17000 });
  await open(page, manager);
  const save = async (amount: string) => {
    await prices(page).getByRole("button", { name: "Change cash price" }).click();
    await page.getByLabel("New cash price (whole taka)").fill(amount);
    await page.keyboard.press("Enter");
  };
  await save("17200");
  await expect(tile(page, "Cash price")).toContainText("৳17,200");
  await expect(page.getByText("Not saved: below the minimum margin")).toHaveCount(0);
  await save("17100");
  await expect(page.getByText("Not saved: below the minimum margin")).toBeVisible();
});

test("unticked, the region price stays", async ({ page }) => {
  await fakePost("/fake/pricing", { region: 17500 });
  await open(page, owner);
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await page.getByRole("checkbox", { name: /Remove “Price Bangladesh”/ }).uncheck();
  await page.getByLabel("New cash price (whole taka)").fill("19000");
  await page.keyboard.press("Enter");
  await expect(prices(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted(shopPrice)).toEqual({
    amount: 19000,
    remove_region: false,
    expected: expect.any(Object),
  });
  await expect(tile(page, "Cash price")).toContainText("৳17,500");
});

test("a published product without a price and with call for price off shows a red warning", async ({
  page,
}) => {
  await publish();
  await fakePost("/fake/pricing", { shop: null, card: null });
  await open(page, owner);
  const warning = page.getByText("This product has no price: customers cannot buy it");
  await expect(warning).toBeVisible();
  await expect(tile(page, "Cash price")).toContainText("Not set");
  await shot(page, "no-price");
  await fakePost("/fake/pricing", { cfp: true });
  await page.reload();
  await expect(tile(page, "Cash price")).toContainText("Call for price");
  await expect(warning).toHaveCount(0);
});

test("a draft without a price shows no warning", async ({ page }) => {
  await fakePost("/fake/pricing", { shop: null, card: null });
  await open(page, owner);
  await expect(tile(page, "Cash price")).toContainText("Not set");
  await expect(page.getByText("This product has no price")).toHaveCount(0);
});

test("call for price on: warns that the cash price is deleted and asks first", async ({ page }) => {
  await open(page, manager);
  const toggle = prices(page).getByRole("switch", { name: "Call for price" });
  await toggle.click();
  const dialog = page.getByRole("dialog", { name: "Switch on call for price?" });
  await expect(dialog).toContainText(
    "The cash price ৳18,500 is deleted, and so is the card price.",
  );
  await expect(dialog).not.toContainText("special price");
  await shot(page, "cfp-on");
  await dialog.getByRole("button", { name: "Go back" }).click();
  await expect(toggle).not.toBeChecked();
  expect(await writes()).toEqual([]);

  await toggle.click();
  await page.getByRole("dialog").getByRole("button", { name: "Switch on" }).click();
  await expect(toggle).toBeChecked();
  await expect(tile(page, "Cash price")).toContainText("Call for price");
  expect(await posted(pricing)).toEqual({ card_amount: null, call_for_price: true });
  // With call for price on there is no price or card price to change.
  await expect(prices(page).getByRole("button", { name: /^Change cash price/ })).toHaveCount(0);
  await expect(prices(page).getByRole("button", { name: /^Change card price/ })).toHaveCount(0);
});

test("call for price on: names the special prices it deletes too (issue 2450)", async ({
  page,
}) => {
  await fakePost("/fake/pricing", { special: 1 });
  await open(page, manager);
  const toggle = prices(page).getByRole("switch", { name: "Call for price" });
  await toggle.click();
  const dialog = page.getByRole("dialog", { name: "Switch on call for price?" });
  await expect(dialog).toContainText(
    "Its special price, for example for a customer group or from a certain quantity, is deleted too.",
  );
  await dialog.getByRole("button", { name: "Go back" }).click();

  // Only special prices: no cash price to name.
  await fakePost("/fake/pricing", { shop: null, card: null, special: 3 });
  await page.reload();
  await toggle.click();
  await expect(dialog).toContainText("Its 3 special prices");
  await expect(dialog).not.toContainText("The cash price");
  await shot(page, "cfp-on-special");
});

test("call for price off: asks for the new price in the same step", async ({ page }) => {
  await publish();
  await fakePost("/fake/pricing", { shop: null, card: null, cfp: true });
  await open(page, owner);
  const toggle = prices(page).getByRole("switch", { name: "Call for price" });
  await toggle.click();
  const dialog = page.getByRole("dialog", { name: "Switch off call for price" });
  await expect(dialog.getByLabel("New cash price (whole taka)")).toBeFocused();
  await shot(page, "cfp-off");
  // Empty is refused: the product would be left without a price.
  await dialog.getByRole("button", { name: "Save price" }).click();
  await expect(dialog.getByText("Enter a whole number of taka above 0")).toBeVisible();
  expect(await writes()).toEqual([]);
  await dialog.getByLabel("New cash price (whole taka)").fill("20000");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(toggle).not.toBeChecked();
  await expect(tile(page, "Cash price")).toContainText("৳20,000");
  await expect(page.getByText("This product has no price")).toHaveCount(0);
  // One save: call for price goes off together with the price (issue 2355).
  expect(await writes()).toEqual([`POST ${shopPrice}`]);
  expect(await posted(shopPrice)).toEqual({
    expected: expect.any(Object),
    amount: 20000,
    remove_region: false,
    call_for_price: false,
  });
});

test("call for price off: a failed save keeps the input, and Retry sends it again", async ({
  page,
}) => {
  await fakePost("/fake/pricing", { shop: null, card: null, cfp: true });
  await open(page, owner);
  await prices(page).getByRole("switch", { name: "Call for price" }).click();
  await fakePost("/fake/answer", { method: "POST", path: shopPrice, status: 503, body: {} });
  const dialog = page.getByRole("dialog", { name: "Switch off call for price" });
  await dialog.getByLabel("New cash price (whole taka)").fill("20000");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Not saved");
  await expect(dialog.getByLabel("New cash price (whole taka)")).toHaveValue("20000");
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog).toBeHidden();
  await expect(tile(page, "Cash price")).toContainText("৳20,000");
  expect(await writes()).toEqual([`POST ${shopPrice}`, `POST ${shopPrice}`]);
});

test("call for price off: closing after a failed save leaves call for price on, nothing to undo", async ({
  page,
}) => {
  await publish();
  await fakePost("/fake/pricing", { shop: null, card: null, cfp: true });
  await open(page, owner);
  const toggle = prices(page).getByRole("switch", { name: "Call for price" });
  await toggle.click();
  const dialog = page.getByRole("dialog", { name: "Switch off call for price" });
  await expect(dialog).toContainText("Enter the new cash price to switch it off.");
  await fakePost("/fake/answer", { method: "POST", path: shopPrice, status: 503, body: {} });
  await dialog.getByLabel("New cash price (whole taka)").fill("20000");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Not saved");
  await dialog.getByRole("button", { name: "Cancel" }).last().click();
  await expect(dialog).toBeHidden();
  await expect(toggle).toBeChecked();
  await expect(tile(page, "Cash price")).toContainText("Call for price");
  await expect(page.getByText("This product has no price")).toHaveCount(0);
  // The one save failed as a whole: no second request to switch it back on.
  expect(await writes()).toEqual([`POST ${shopPrice}`]);
  const state = (await (await fetch(`${fake}/fake/pricing`)).json()) as { cfp: boolean };
  expect(state.cfp).toBe(true);
});

test("cash price rise past the card price: the card field is prefilled and saved with it", async ({
  page,
}) => {
  // ৳18,500 with card ৳19,425 (5 % more): ৳19,500 leaves the card price below cash.
  await open(page, manager);
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await page.getByLabel("New cash price (whole taka)").fill("19500");
  await expect(prices(page)).toContainText(
    "The card price ৳19,425 does not fit the new price: a card price lies between ৳19,500 and ৳29,250.",
  );
  const card = page.getByLabel("New card price (whole taka)");
  // The same 5 % over the new price.
  await expect(card).toHaveValue("20475");
  await shot(page, "card-fix");
  // Outside the limits: Save waits.
  await card.fill("29251");
  await expect(prices(page)).toContainText(
    "Enter whole taka between ৳19,500 and ৳29,250, or remove the card price.",
  );
  await expect(prices(page).getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await card.fill("21000");
  await prices(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(tile(page, "Cash price")).toContainText("৳19,500");
  await expect(tile(page, "Card price")).toContainText("৳21,000");
  expect(await writes()).toEqual([`POST ${shopPrice}`]);
  expect(await posted(shopPrice)).toEqual({
    expected: expect.any(Object),
    amount: 19500,
    remove_region: false,
    card_amount: 21000,
  });
});

test("cash price with the card price removed instead; a price that fits sends no card price", async ({
  page,
}) => {
  await open(page, manager);
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await page.getByLabel("New cash price (whole taka)").fill("19000");
  // ৳19,425 still fits ৳19,000: no card field.
  await expect(page.getByLabel("New card price (whole taka)")).toHaveCount(0);
  await page.getByLabel("New cash price (whole taka)").fill("30000");
  await prices(page).getByRole("checkbox", { name: "Remove the card price instead" }).click();
  await expect(page.getByLabel("New card price (whole taka)")).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(tile(page, "Card price")).toContainText("Not set");
  expect(await posted(shopPrice)).toEqual({
    expected: expect.any(Object),
    amount: 30000,
    remove_region: false,
    card_amount: null,
  });
});

test("the server's card-rule refusal shows our own text, never the server's", async ({ page }) => {
  await open(page, manager);
  await fakePost("/fake/answer", {
    method: "POST",
    path: shopPrice,
    status: 400,
    body: { type: "invalid_data", message: "This price leaves the card price (19425) outside" },
  });
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  // ৳19,500 needs a new card price, so a 400 is the card rule.
  await page.getByLabel("New cash price (whole taka)").fill("19500");
  await page.keyboard.press("Enter");
  await expect(prices(page).getByRole("alert")).toContainText(
    "The shop refused the card price with this price. Load the prices again, check both, and save.",
  );
  await expect(page.getByText("outside", { exact: false })).toHaveCount(0);
});

test("a 400 on a price the card price still fits is the plain error, not the card rule", async ({
  page,
}) => {
  await open(page, manager);
  await fakePost("/fake/answer", { method: "POST", path: shopPrice, status: 400, body: {} });
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await page.getByLabel("New cash price (whole taka)").fill("19000");
  await page.keyboard.press("Enter");
  await expect(prices(page).getByRole("alert")).toContainText("What you typed is kept.");
  await expect(prices(page).getByText("The shop refused the card price")).toHaveCount(0);
});

test("a card price typed for one cash price goes when the cash price changes", async ({ page }) => {
  await open(page, manager);
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await page.getByLabel("New cash price (whole taka)").fill("19500");
  const card = page.getByLabel("New card price (whole taka)");
  await card.fill("21000");
  await page.getByLabel("New cash price (whole taka)").fill("19600");
  // The suggestion for the new price: 5 % over ৳19,600.
  await expect(card).toHaveValue("20580");
});

test("after a save or Cancel, focus is back on the tile's Change button", async ({ page }) => {
  await open(page, owner);
  const change = prices(page).getByRole("button", { name: "Change cash price" });
  await change.click();
  await page.getByLabel("New cash price (whole taka)").fill("21000");
  await page.keyboard.press("Enter");
  await expect(tile(page, "Cash price")).toContainText("৳21,000");
  await expect(change).toBeFocused();
  const card = prices(page).getByRole("button", { name: "Change card price" });
  await card.click();
  await prices(page).getByRole("button", { name: "Cancel" }).click();
  await expect(card).toBeFocused();
});

test("card price: empty is none, the server's limits are shown next to the field", async ({
  page,
}) => {
  await open(page, manager);
  await prices(page).getByRole("button", { name: "Change card price" }).click();
  const field = page.getByLabel("Card price (whole taka)");
  await expect(field).toHaveValue("19425");
  await expect(
    page.getByText("Empty means no card price. Between ৳18,500 and ৳27,750."),
  ).toBeVisible();
  await field.fill("27751");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Enter whole taka between ৳18,500 and ৳27,750, or leave it empty."),
  ).toBeVisible();
  expect(await writes()).toEqual([]);
  await field.fill("20000");
  await page.keyboard.press("Enter");
  await expect(tile(page, "Card price")).toContainText("৳20,000");
  expect(await posted(pricing)).toEqual({ card_amount: 20000, call_for_price: false });

  await prices(page).getByRole("button", { name: "Change card price" }).click();
  await page.getByLabel("Card price (whole taka)").fill("");
  await page.keyboard.press("Enter");
  await expect(tile(page, "Card price")).toContainText("Not set");
  expect(await posted(pricing)).toEqual({ card_amount: null, call_for_price: false });
});

test("no minimum margin: below cost a manager is refused at once, the Owner gives a reason", async ({
  page,
}) => {
  await fakePost("/fake/pricing", { pct: 0 });
  const lower = async (amount: string) => {
    await prices(page).getByRole("button", { name: "Change cash price" }).click();
    await page.getByLabel("New cash price (whole taka)").fill(amount);
    await page.keyboard.press("Enter");
  };
  await open(page, manager);
  await lower("15999");
  const refused = page
    .getByRole("status")
    .filter({ hasText: "Not saved: below the minimum margin" });
  await expect(refused).toContainText("The lowest price that keeps the margin is ৳16,000.");
  await expect(page.getByLabel(/^Reason/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save anyway" })).toHaveCount(0);

  await open(page, owner);
  await lower("15999");
  await page.getByLabel(/^Reason/).fill("Clearing old stock");
  await page.getByRole("button", { name: "Save with this reason" }).click();
  await expect(tile(page, "Cash price")).toContainText("৳15,999");

  await open(page, manager);
  await lower("16000");
  await expect(tile(page, "Cash price")).toContainText("৳16,000");
});

test("margin: below it a manager is refused, with the lowest price; the Owner gives a reason", async ({
  page,
}) => {
  await open(page, manager);
  const lower = async () => {
    await prices(page).getByRole("button", { name: "Change cash price" }).click();
    await page.getByLabel("New cash price (whole taka)").fill("17000");
    await page.keyboard.press("Enter");
  };
  await lower();
  const refused = page
    .getByRole("status")
    .filter({ hasText: "Not saved: below the minimum margin" });
  await expect(refused).toContainText("Only the Owner can set it, with a reason.");
  await expect(refused).toContainText("The lowest price that keeps the margin is ৳17,778.");
  await expect(page.getByLabel(/^Reason/)).toHaveCount(0);
  await shot(page, "margin");
  await prices(page).getByRole("button", { name: "Go back" }).click();
  await expect(refused).toHaveCount(0);
  await expect(page.getByLabel("New cash price (whole taka)")).toHaveValue("17000");
  await expect(tile(page, "Cash price")).toContainText("৳18,500");

  await open(page, owner);
  await lower();
  await page.getByRole("button", { name: "Save with this reason" }).click();
  await expect(page.getByText("Write a reason of 3 letters or more.")).toBeVisible();
  await page.getByLabel(/^Reason/).fill("Clearing old stock");
  await shot(page, "margin-owner");
  // The server is slow and then does not answer. Until it has, Enter saves nothing twice and the
  // price cannot be typed over (issue 2437); after it, both are still there and Enter saves.
  await fakePost("/fake/answer", {
    method: "POST",
    path: shopPrice,
    status: 503,
    body: {},
    delayMs: 1500,
  });
  const cash = page.getByLabel("New cash price (whole taka)");
  const reason = page.getByLabel(/^Reason/);
  const before = (await writes()).length;
  await reason.press("Enter");
  await expect(reason).toHaveAttribute("readonly");
  await page.keyboard.press("Enter");
  await cash.press("Enter");
  await expect(cash).toHaveAttribute("readonly");
  await expect(reason).toHaveValue("Clearing old stock");
  await expect(prices(page).getByRole("alert")).toContainText("Not saved");
  await expect(prices(page).getByRole("button", { name: "Retry" })).toHaveCount(0);
  expect((await writes()).length).toBe(before + 1);
  await expect(reason).toHaveValue("Clearing old stock");
  await expect(cash).toHaveValue("17000");
  await reason.press("Enter");
  await expect(tile(page, "Cash price")).toContainText("৳17,000");
  expect(await posted(shopPrice)).toEqual({
    amount: 17000,
    below_margin_reason: "Clearing old stock",
    remove_region: false,
    expected: expect.any(Object),
  });
});

test("margin: a role without cost.view can only raise a price, and never receives the cost", async ({
  page,
}) => {
  const answers: Record<string, unknown>[] = [];
  page.on("response", async (res) => {
    if (res.url().includes("/api/admin/variants/")) answers.push(await res.json());
  });
  await open(page, pricer);
  await expect(tile(page, "Cash price")).toContainText("৳18,500");
  await expect(page.getByText("Cost", { exact: false })).toHaveCount(0);
  await expect(page.getByText("৳16,000")).toHaveCount(0);
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await page.getByLabel("New cash price (whole taka)").fill("17000");
  await page.keyboard.press("Enter");
  const refused = page.getByRole("status").filter({ hasText: "cannot see cost prices" });
  await expect(refused).toContainText("Ask the Owner or a manager");
  await expect(refused).not.toContainText("৳");
  await prices(page).getByRole("button", { name: "Go back" }).click();
  await page.getByLabel("New cash price (whole taka)").fill("19000");
  await page.keyboard.press("Enter");
  await expect(tile(page, "Cash price")).toContainText("৳19,000");
  expect(answers.length).toBeGreaterThan(0);
  for (const a of answers) {
    const text = JSON.stringify(a);
    expect(text).not.toContain("cost_amount");
    expect(text).not.toContain("margin_pct");
    expect(text).not.toContain("below_margin");
    expect(text).not.toContain("16000");
  }
  expect(await page.content()).not.toContain("16,000");
});

test("cost: Owner changes it, Manager and Accounts only see it, others never", async ({ page }) => {
  await open(page, owner);
  await prices(page).getByRole("button", { name: "Change cost" }).click();
  await page.getByLabel("Cost (whole taka)").fill("15000");
  await page.keyboard.press("Enter");
  await expect(tile(page, "Cost · margin")).toContainText("৳15,000 · margin 18.9%");
  expect(await posted(cost)).toEqual({ cost_amount: 15000 });

  await open(page, manager);
  await expect(tile(page, "Cost · margin")).toContainText("৳15,000");
  await expect(prices(page).getByRole("button", { name: "Change cost" })).toHaveCount(0);

  await open(page, accounts);
  await expect(tile(page, "Cost · margin")).toContainText("৳15,000");
  await expect(prices(page).getByRole("button")).toHaveCount(0);

  await open(page, orderManager);
  await expect(tile(page, "Cash price")).toBeVisible();
  await expect(page.getByText("Cost · margin")).toHaveCount(0);
});

test("without the right to change prices: read-only; without prices.view: no price tiles", async ({
  page,
}) => {
  await open(page, accounts);
  await expect(tile(page, "Cash price")).toContainText("৳18,500");
  await expect(prices(page).getByRole("button")).toHaveCount(0);
  await expect(prices(page).getByRole("switch")).toHaveCount(0);
  await expect(
    prices(page).getByText("Your role can see prices but not change them."),
  ).toBeVisible();
  await shot(page, "accounts");

  await fetch(`${fake}/log/reset`, { method: "POST" });
  await open(page, writer);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Basics" })).toBeVisible();
  await expect(prices(page)).toHaveCount(0);
  await expect(page.getByText("Cash price")).toHaveCount(0);
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  expect(log.filter((l) => l.includes("/pricing"))).toEqual([]);
});

test("loading, then the prices; a failed read has Retry", async ({ page }) => {
  await fakePost("/fake/answer", {
    method: "GET",
    path: pricing,
    status: 200,
    body: {
      pricing: {
        variant_id: v1,
        amount: 18500,
        shop_amount: 18500,
        region_amount: null,
        card_amount: null,
        call_for_price: false,
        price_updated_at: null,
      },
    },
    delayMs: 1500,
  });
  await open(page, owner);
  await expect(page.getByRole("status").filter({ hasText: "Loading prices…" })).toBeAttached();
  await expect(tile(page, "Cash price")).toContainText("৳18,500");

  await fakePost("/fake/answer", { method: "GET", path: pricing, status: 503, body: {} });
  await page.reload();
  await expect(prices(page).getByRole("alert")).toContainText("The prices could not be loaded.");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(tile(page, "Cash price")).toContainText("৳18,500");
});

test("a failed save keeps the input and Retry saves it", async ({ page }) => {
  await open(page, owner);
  await fakePost("/fake/answer", { method: "POST", path: shopPrice, status: 503, body: {} });
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await page.getByLabel("New cash price (whole taka)").fill("21000");
  await page.keyboard.press("Enter");
  await expect(prices(page).getByRole("alert")).toContainText("Not saved");
  await expect(page.getByLabel("New cash price (whole taka)")).toHaveValue("21000");
  await shot(page, "error");
  // A new value clears the failure: it goes through the checks again.
  await page.getByLabel("New cash price (whole taka)").fill("21500");
  await expect(prices(page).getByRole("alert")).toHaveCount(0);
  await page.getByLabel("New cash price (whole taka)").fill("21000");
  await fakePost("/fake/answer", { method: "POST", path: shopPrice, status: 503, body: {} });
  await page.keyboard.press("Enter");
  await expect(prices(page).getByRole("alert")).toContainText("Not saved");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(tile(page, "Cash price")).toContainText("৳21,000");
  await expect(prices(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});

/** Holds the cash price's saves until the test lets them go. */
async function holdSaves(page: Page) {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(`**${shopPrice}`, async (route) => {
    await held;
    await route.continue();
  });
  return letGo;
}
const changeOf = (page: Page, what: string) =>
  prices(page).getByRole("button", { name: `Change ${what}` });

test("while a price saves no other tile opens, so a cost typed after it is kept", async ({
  page,
}) => {
  await open(page, owner);
  const letGo = await holdSaves(page);
  await changeOf(page, "cash price").click();
  await page.getByLabel("New cash price (whole taka)").fill("21000");
  await page.keyboard.press("Enter");
  for (const what of ["cash price", "card price", "cost"]) {
    await expect(changeOf(page, what)).toBeDisabled();
  }
  await expect(prices(page).getByRole("switch", { name: "Call for price" })).toBeDisabled();
  await expect(prices(page).getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(page.getByLabel("New cash price (whole taka)")).toBeFocused();
  letGo();
  await expect(tile(page, "Cash price")).toContainText("৳21,000");
  await expect(changeOf(page, "cash price")).toBeFocused();
  await expect(prices(page).getByRole("switch", { name: "Call for price" })).toBeEnabled();
  await changeOf(page, "cost").click();
  await page.getByLabel("Cost (whole taka)").fill("15000");
  await page.waitForTimeout(300);
  await expect(page.getByLabel("Cost (whole taka)")).toHaveValue("15000");
});

test("a save that fails is always said: Change and Cancel wait, also with the Owner's reason", async ({
  page,
}) => {
  await open(page, owner);
  const fails = { method: "POST", path: shopPrice, status: 503, body: {}, delayMs: 1500 };
  const waits = async () => {
    await expect(changeOf(page, "cost")).toBeDisabled();
    await expect(prices(page).getByRole("switch", { name: "Call for price" })).toBeDisabled();
  };
  const cash = page.getByLabel("New cash price (whole taka)");
  const alert = prices(page).getByRole("alert");
  await changeOf(page, "cash price").click();
  await cash.fill("21000");
  await fakePost("/fake/answer", fails);
  await page.keyboard.press("Enter");
  await waits();
  await expect(prices(page).getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(alert).toContainText("Not saved");
  await expect(changeOf(page, "cost")).toBeEnabled();
  // Retry goes away with the error: the focus goes to the field, not to the top of the page.
  await fakePost("/fake/answer", fails);
  await prices(page).getByRole("button", { name: "Retry" }).click();
  await waits();
  await expect(cash).toBeFocused();
  await expect(alert).toContainText("Not saved");

  await cash.fill("17000");
  await cash.press("Enter");
  const reason = page.getByLabel(/^Reason/);
  await reason.fill("Clearing old stock");
  await fakePost("/fake/answer", fails);
  await reason.press("Enter");
  await waits();
  await expect(prices(page).getByRole("button", { name: "Go back" })).toBeDisabled();
  await expect(reason).toBeFocused();
  await expect(alert).toContainText("Not saved");
  await expect(changeOf(page, "cost")).toBeEnabled();
});

test("offline a save fails at once, and is not sent by itself once the connection is back", async ({
  page,
}) => {
  await open(page, owner);
  await changeOf(page, "cash price").click();
  await page.getByLabel("New cash price (whole taka)").fill("21000");
  await page.context().setOffline(true);
  await page.keyboard.press("Enter");
  await expect(prices(page).getByRole("alert")).toContainText("Not saved");
  await page.context().setOffline(false);
  await page.waitForTimeout(300);
  expect(await writes()).toEqual([]);
  await prices(page).getByRole("button", { name: "Retry" }).click();
  await expect(tile(page, "Cash price")).toContainText("৳21,000");
});

test("presses in the same moment send one save", async ({ page }) => {
  await open(page, owner);
  await changeOf(page, "cash price").click();
  const cash = page.getByLabel("New cash price (whole taka)");
  await cash.fill("17000");
  await cash.evaluate((field: HTMLInputElement) => {
    for (let i = 0; i < 3; i++) field.form!.requestSubmit();
  });
  const reason = page.getByLabel(/^Reason/);
  await reason.fill("Clearing old stock");
  expect(await writes()).toHaveLength(1);
  await reason.evaluate((field) => {
    const enter = { key: "Enter", bubbles: true, cancelable: true };
    for (let i = 0; i < 3; i++) field.dispatchEvent(new KeyboardEvent("keydown", enter));
  });
  await expect(tile(page, "Cash price")).toContainText("৳17,000");
  expect(await writes()).toHaveLength(2);
});

test("changed meanwhile: nothing is written, Load again shows the new prices", async ({ page }) => {
  await open(page, owner);
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await fakePost("/fake/pricing", { shop: 18900 });
  await page.getByLabel("New cash price (whole taka)").fill("21000");
  await page.keyboard.press("Enter");
  const alert = page.getByRole("status").filter({ hasText: "changed this meanwhile" });
  await expect(alert).toBeVisible();
  expect(await writes()).toEqual([]);
  await alert.getByRole("button", { name: "Load again" }).click();
  await expect(tile(page, "Cash price")).toContainText("৳18,900");
  await expect(page.getByLabel("New cash price (whole taka)")).toHaveValue("21000");
  await page.getByLabel("New cash price (whole taka)").press("Enter");
  await expect(tile(page, "Cash price")).toContainText("৳21,000");
});

test("a refused save (no right) says so", async ({ page }) => {
  await open(page, owner);
  await fakePost("/fake/answer", { method: "POST", path: shopPrice, status: 403, body: {} });
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await page.getByLabel("New cash price (whole taka)").fill("21000");
  await page.keyboard.press("Enter");
  await expect(prices(page).getByRole("alert")).toContainText("Your role does not allow this");
});

test("session ended on a save: the sign-in page says so", async ({ page }) => {
  await open(page, owner);
  await fakePost("/fake/answer", { method: "POST", path: shopPrice, status: 401, body: {} });
  await prices(page).getByRole("button", { name: "Change cash price" }).click();
  await page.getByLabel("New cash price (whole taka)").fill("21000");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/login\?.*error=expired/);
});
