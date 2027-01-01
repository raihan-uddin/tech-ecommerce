import { expect, test, type Page } from "@playwright/test";

// Issue 2366: quantity prices on the product screen, on the fake API (e2e/fake-medusa.mjs,
// "Quantity prices of the product screen"): the variant sells at ৳18,500, from 5 pieces at
// ৳18,000; cost ৳16,000 and a 10 % minimum margin for `cost.view`. The default roles' rights, as
// packages/permissions/default-matrix.json gives them.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const v1 = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V01";
const path = `/admin/variants/${v1}/quantity-prices`;

const role = (name: string, permissions: string[]) => ({
  role: name,
  permissions,
  hidden_menu: [],
});
const owner = role("owner", [
  "catalogue.view",
  "catalogue.edit",
  "prices.view",
  "prices.edit",
  "cost.view",
  "cost.edit",
]);
const orderManager = role("order_manager", ["catalogue.view", "prices.view"]);
const writer = role("writer", ["catalogue.view", "catalogue.edit_content"]);
// May change prices but not see costs: no margin warning.
const pricer = role("custom", ["catalogue.view", "catalogue.edit", "prices.view", "prices.edit"]);

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function posted(): Promise<unknown> {
  return (await fetch(`${fake}/fake/body?path=${path}`)).json();
}

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l === `POST ${path}`);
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

const card = (page: Page) => page.getByRole("region", { name: /^Quantity prices/ });
const quantity = (page: Page, n: number) => card(page).getByLabel(`Row ${n}: from how many pieces`);
const amount = (page: Page, n: number) =>
  card(page).getByLabel(`Row ${n}: price each (whole taka)`);
const save = (page: Page) => card(page).getByRole("button", { name: "Save quantity prices" });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await page.screenshot({ path: `${dir}/${process.env.CLIENT}-${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("Owner adds a row from the suggestions; Save shows only while changed and saves every row", async ({
  page,
}) => {
  await open(page, owner);
  await expect(card(page).getByText("৳18,500")).toBeVisible();
  await expect(quantity(page, 1)).toHaveValue("5");
  await expect(amount(page, 1)).toHaveValue("18000");
  await expect(
    card(page).getByText("৳500 less each (−2.7%) · 5 pieces: ৳90,000 in all"),
  ).toBeVisible();
  await expect(save(page)).toHaveCount(0);

  await card(page).getByRole("button", { name: "Add a quantity price" }).click();
  // The next usual quantity after 5, with focus in it.
  await expect(quantity(page, 2)).toHaveValue("10");
  await expect(quantity(page, 2)).toBeFocused();
  const chips = card(page).getByRole("group", { name: "Suggested prices" });
  // 2, 5 and 10 % below ৳18,000 all break the minimum margin (lowest ৳17,778): the lowest price
  // that keeps it is offered instead.
  await expect(chips.getByRole("button")).toHaveText(["17,780"]);
  await chips.getByRole("button", { name: "17,780" }).click();
  await expect(amount(page, 2)).toHaveValue("17,780");
  await expect(
    card(page).getByText("৳720 less each (−3.9%) · 10 pieces: ৳1,77,800 in all"),
  ).toBeVisible();
  await expect(card(page).getByTestId("unsaved-dot")).toBeVisible();
  await shot(page, "quantity-prices-1440");

  await save(page).click();
  await expect(card(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(save(page)).toHaveCount(0);
  expect(await posted()).toEqual({
    tiers: [
      { min_quantity: 5, amount: 18000 },
      { min_quantity: 10, amount: 17780 },
    ],
  });
});

test("typing on during a save is kept, and the card stays unsaved", async ({ page }) => {
  await fakePost("/fake/quantity-prices", { delayMs: 1500 });
  await open(page, owner);
  await amount(page, 1).fill("17,900");
  await save(page).click();
  await expect(card(page).getByRole("button", { name: "Saving…" })).toBeVisible();
  await amount(page, 1).fill("17,850");
  await expect(save(page)).toBeVisible();
  await expect(amount(page, 1)).toHaveValue("17,850");
  await expect(card(page).getByRole("status").filter({ hasText: "Saved" })).toHaveCount(0);
  expect(await posted()).toEqual({ tiers: [{ min_quantity: 5, amount: 17900 }] });
  await save(page).click();
  await expect(card(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(amount(page, 1)).toHaveValue("17850");
});

test("a cash price saved in Basics moves the price of one piece here, without 'changed meanwhile'", async ({
  page,
}) => {
  // Above the minimum margin (৳17,778): no question on either save.
  await open(page, owner);
  await page
    .getByRole("group", { name: "Prices" })
    .getByRole("button", { name: "Change cash price" })
    .click();
  await page.getByLabel("New cash price (whole taka)").fill("17,950");
  await page.keyboard.press("Enter");
  await expect(card(page).getByText("৳17,950")).toBeVisible();
  // ৳18,000 from 5 pieces is now above one piece: marked, and fixed by a lower price.
  await expect(card(page).getByText("Must be lower than the price above it.")).toBeVisible();
  await amount(page, 1).fill("17,900");
  await save(page).click();
  await expect(card(page).getByText(/changed this meanwhile/)).toHaveCount(0);
  await expect(card(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({ tiers: [{ min_quantity: 5, amount: 17900 }] });
});

test("a read that fails after a price save keeps the rows and what was typed", async ({ page }) => {
  await open(page, pricer);
  await expect(quantity(page, 1)).toHaveValue("5");
  await amount(page, 1).fill("17,500");
  await fakePost("/fake/answer", { method: "GET", path, status: 503, body: { message: "down" } });
  await page
    .getByRole("group", { name: "Prices" })
    .getByRole("button", { name: "Change cash price" })
    .click();
  await page.getByLabel("New cash price (whole taka)").fill("19,000");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Prices" }).getByText("৳19,000")).toBeVisible();
  // The card's read after the price save failed (the override was used), and the editor stays.
  await expect
    .poll(
      async () =>
        ((await (await fetch(`${fake}/log`)).json()) as string[]).filter((l) => l === `GET ${path}`)
          .length,
    )
    .toBeGreaterThanOrEqual(2);
  await expect(amount(page, 1)).toHaveValue("17,500");
  await expect(card(page).getByText("The quantity prices could not be loaded.")).toHaveCount(0);
  await expect(save(page)).toBeVisible();
  // It says the prices may be old; Retry brings the new price of one piece, the typing stays.
  const stale = card(page)
    .getByRole("status")
    .filter({ hasText: "The latest prices could not be read" });
  await expect(stale).toBeVisible();
  await expect(card(page).getByText("৳18,500")).toBeVisible();
  await stale.getByRole("button", { name: "Retry" }).click();
  await expect(stale).toHaveCount(0);
  await expect(card(page).getByText("৳19,000")).toBeVisible();
  await expect(amount(page, 1)).toHaveValue("17,500");
});

test("a failed Load again keeps the typing and the conflict notice", async ({ page }) => {
  await open(page, owner);
  await amount(page, 1).fill("17,900");
  await fakePost("/fake/quantity-prices", { tiers: [{ min_quantity: 3, amount: 18200 }] });
  await save(page).click();
  const conflict = card(page)
    .getByText(/changed this meanwhile/)
    .first();
  await expect(conflict).toBeVisible();
  await fakePost("/fake/answer", { method: "GET", path, status: 503, body: { message: "down" } });
  await card(page).getByRole("button", { name: "Load again" }).click();
  await expect(
    card(page).getByRole("status").filter({ hasText: "The latest prices could not be read" }),
  ).toBeVisible();
  await expect(amount(page, 1)).toHaveValue("17,900");
  await expect(quantity(page, 1)).toHaveValue("5");
  await expect(conflict).toBeVisible();
  expect(await writes()).toEqual([]);
});

test("a price for one group or region only: shown, not changed here, also when it came meanwhile", async ({
  page,
}) => {
  await open(page, owner);
  await amount(page, 1).fill("17,900");
  await fakePost("/fake/quantity-prices", { restricted: true });
  await save(page).click();
  await card(page).getByRole("button", { name: "Load again" }).click();
  await expect(card(page).getByText(/for one customer group or one region only/)).toBeVisible();
  await expect(card(page).getByText("৳18,000")).toBeVisible();
  await expect(card(page).getByRole("textbox")).toHaveCount(0);
  await expect(card(page).getByRole("button")).toHaveCount(0);
});

test("says when its price list is off and which other lists sell it (issue 2442)", async ({
  page,
}) => {
  const list = { starts_at: null, ends_at: null, groups: [], limited: false };
  await open(page, owner);
  await expect(card(page).getByText(/price list/)).toHaveCount(0);
  await fakePost("/fake/quantity-prices", {
    list: { ...list, title: "Bulk pricing", state: "off" },
    other_lists: [{ ...list, title: "Trade", state: "on", groups: ["Dealers"] }],
  });
  await page.reload();
  await expect(card(page).getByText("Customers do not pay these prices")).toBeVisible();
  await expect(card(page).getByText(/“Bulk pricing”, is switched off/)).toBeVisible();
  const other = card(page).getByText(
    /“Trade” \(only for the customer group Dealers, no end date\)/,
  );
  await expect(other).toBeVisible();
  // Also when the prices cannot be changed here.
  await fakePost("/fake/quantity-prices", { restricted: true });
  await page.reload();
  await expect(other).toBeVisible();
  await expect(card(page).getByText("Customers do not pay these prices")).toBeVisible();
});

test("removing a row moves focus to the row above, or to Add", async ({ page }) => {
  await open(page, owner);
  await card(page).getByRole("button", { name: "Add a quantity price" }).click();
  await card(page).getByRole("button", { name: "Remove row 2" }).click();
  await expect(quantity(page, 1)).toBeFocused();
  await card(page).getByRole("button", { name: "Remove row 1" }).click();
  await expect(card(page).getByRole("button", { name: "Add a quantity price" })).toBeFocused();
});

test("a row that breaks the rules is marked and nothing is sent", async ({ page }) => {
  await open(page, owner);
  await card(page).getByRole("button", { name: "Add a quantity price" }).click();
  await quantity(page, 2).fill("4");
  await amount(page, 2).fill("18,200");
  await expect(card(page).getByText("Must be more pieces than the row above.")).toBeVisible();
  await expect(card(page).getByText("Must be lower than the price above it.")).toBeVisible();
  await save(page).click();
  await expect(card(page).getByText("Fix the marked rows, then save.")).toBeVisible();
  expect(await writes()).toEqual([]);
});

test("no minimum margin: below cost a manager is refused at once, without a question", async ({
  page,
}) => {
  await fakePost("/fake/pricing", { pct: 0 });
  await open(page, { ...owner, role: "manager" });
  await amount(page, 1).fill("15999");
  await save(page).click();
  await expect(
    card(page).getByRole("status").filter({ hasText: "Not saved: below the minimum margin" }),
  ).toContainText("Only the Owner can set it, with a reason.");
  await expect(card(page).getByRole("button", { name: "Save anyway" })).toHaveCount(0);
});

test("below the minimum margin: the row warns, a manager is refused, the Owner gives a reason", async ({
  page,
}) => {
  await open(page, { ...owner, role: "manager" });
  await amount(page, 1).fill("17000");
  await expect(
    card(page).getByText("Below cost plus the minimum margin. Lowest that keeps it: ৳17,778."),
  ).toBeVisible();
  await save(page).click();
  const refused = card(page)
    .getByRole("status")
    .filter({ hasText: "Not saved: below the minimum margin" });
  await expect(refused).toContainText("Only the Owner can set it, with a reason.");
  await card(page).getByRole("button", { name: "Go back" }).click();
  await expect(refused).toHaveCount(0);
  await expect(amount(page, 1)).toHaveValue("17000");

  page.on("dialog", (d) => void d.accept());
  await open(page, owner);
  await amount(page, 1).fill("17000");
  await save(page).click();
  const reason = card(page).getByLabel(/^Reason/);
  await reason.fill("Clearing old stock");
  // The server does not answer: the reason is still there when the save is tried again.
  await fakePost("/fake/answer", {
    method: "POST",
    path,
    status: 503,
    body: { message: "down" },
    delayMs: 1500,
  });
  // Presses in the same moment send one save; one more while it runs sends none.
  const sent = async () => {
    const log = (await (await fetch(`${fake}/log`)).json()) as string[];
    return log.filter((l) => l === `POST ${path}`).length;
  };
  const before = await sent();
  await reason.evaluate((field) => {
    const enter = { key: "Enter", bubbles: true, cancelable: true };
    for (let i = 0; i < 3; i++) field.dispatchEvent(new KeyboardEvent("keydown", enter));
  });
  await reason.press("Enter");
  // A price typed while it runs goes with the next try, not the one sent before.
  await amount(page, 1).fill("16900");
  await expect(card(page).getByRole("alert")).toBeVisible();
  expect(await sent()).toBe(before + 1);
  await expect(reason).toHaveValue("Clearing old stock");
  await card(page).getByRole("button", { name: "Save with this reason" }).click();
  await expect(card(page).getByText("Saved", { exact: true })).toBeVisible();
  expect(await posted()).toEqual({
    tiers: [{ min_quantity: 5, amount: 16900 }],
    below_margin_reason: "Clearing old stock",
  });
});

test("a role that cannot see costs can only raise them", async ({ page }) => {
  await open(page, pricer);
  await amount(page, 1).fill("17000");
  await expect(card(page).getByText(/minimum margin/)).toHaveCount(0);
  await save(page).click();
  const refused = card(page).getByRole("status").filter({ hasText: "cannot see cost prices" });
  await expect(refused).not.toContainText("৳");
  await card(page).getByRole("button", { name: "Go back" }).click();
  await amount(page, 1).fill("18100");
  await save(page).click();
  await expect(card(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});

test("removing every row and saving removes them", async ({ page }) => {
  await open(page, owner);
  await card(page).getByRole("button", { name: "Remove row 1" }).click();
  await expect(card(page).getByText("No quantity prices")).toBeVisible();
  await save(page).click();
  await expect(card(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({ tiers: [] });
});

test("changed meanwhile: the save is refused, the typing stays, Load again shows theirs", async ({
  page,
}) => {
  await open(page, owner);
  await amount(page, 1).fill("17,900");
  await fakePost("/fake/quantity-prices", { tiers: [{ min_quantity: 3, amount: 18200 }] });
  await save(page).click();
  await expect(card(page).getByText("Someone else changed this meanwhile")).toBeVisible();
  await expect(amount(page, 1)).toHaveValue("17,900");
  expect(await writes()).toEqual([]);
  await card(page).getByRole("button", { name: "Load again" }).click();
  await expect(quantity(page, 1)).toHaveValue("3");
  await expect(amount(page, 1)).toHaveValue("18200");
});

test("prices.view without prices.edit: the rows as text, no fields, no Save", async ({ page }) => {
  await open(page, orderManager);
  await expect(card(page).getByText("From 5 pieces")).toBeVisible();
  await expect(
    card(page).getByText("Your role can see quantity prices but not change them."),
  ).toBeVisible();
  await expect(card(page).getByRole("textbox")).toHaveCount(0);
  await expect(card(page).getByRole("button")).toHaveCount(0);
});

test("no card without prices.view, and none when the shop does not sell with them", async ({
  page,
}) => {
  await open(page, writer);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await fakePost("/fake/quantity-prices", { enabled: false });
  await open(page, owner);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Loading quantity prices" })).toHaveCount(
    0,
  );
  await expect(card(page)).toHaveCount(0);
});

test("a refused read says so; a failed one offers Retry", async ({ page }) => {
  await fakePost("/fake/answer", { method: "GET", path, status: 403, body: { message: "no" } });
  await open(page, owner);
  await expect(card(page).getByText("Your role does not allow this")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Retry" })).toHaveCount(0);
  await fakePost("/fake/answer", { method: "GET", path, status: 500, body: { message: "x" } });
  await page.reload();
  await card(page).getByRole("button", { name: "Retry" }).click();
  await expect(quantity(page, 1)).toHaveValue("5");
});

test("fits a phone: 390 wide, no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, owner);
  await card(page).getByRole("button", { name: "Add a quantity price" }).click();
  await expect(card(page).getByRole("group", { name: "Suggested prices" })).toBeVisible();
  await card(page).scrollIntoViewIfNeeded();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await shot(page, "quantity-prices-390");
});

test("offline a save fails at once, and is not sent by itself once the connection is back", async ({
  page,
}) => {
  await open(page, owner);
  await amount(page, 1).fill("17900");
  await page.context().setOffline(true);
  await save(page).click();
  await expect(card(page).getByRole("alert")).toBeVisible();
  await page.context().setOffline(false);
  await page.waitForTimeout(300);
  expect(await writes()).toEqual([]);
  await expect(amount(page, 1)).toHaveValue("17900");
  await card(page).getByRole("button", { name: "Retry" }).click();
  await expect(card(page).getByText("Saved", { exact: true })).toBeVisible();
});
