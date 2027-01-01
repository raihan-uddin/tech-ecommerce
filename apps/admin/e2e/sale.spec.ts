import { expect, test, type Page } from "@playwright/test";

// Issue 2390: the Sale card on the product screen and the sale line on the cash tile, on the fake
// API (e2e/fake-medusa.mjs, "Put on sale"). Cash price ৳18,500, cost ৳16,000, minimum margin 10%:
// the lowest price that keeps the margin is ৳17,778.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const v1 = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V01";
const salePath = `/admin/variants/${v1}/sale`;

const role = (name: string, permissions: string[]) => ({
  role: name,
  permissions,
  hidden_menu: [],
});
const base = ["catalogue.view", "catalogue.edit", "catalogue.edit_content", "prices.view"];
const owner = role("owner", [...base, "prices.edit", "cost.view", "cost.edit"]);
const manager = role("manager", [...base, "prices.edit", "cost.view"]);
const orderManager = role("order_manager", ["catalogue.view", "prices.view"]);

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function open(page: Page, as: Record<string, unknown>) {
  await fetch(`${fake}/fake/me`, { method: "POST", body: JSON.stringify(as) });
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

const posted = async () => (await fetch(`${fake}/fake/body?path=${salePath}`)).json();
const card = (page: Page) => page.getByRole("region", { name: "Sale", exact: true });
/** An hour ago, as a Dhaka `datetime-local` value. */
const anHourAgo = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 16);
const END = "2099-01-20T18:00";

async function fillDates(page: Page) {
  await card(page).getByLabel("Starts (Bangladesh time)").fill(anHourAgo());
  await card(page).getByLabel("Ends (Bangladesh time)").fill(END);
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("Manager puts it on sale in taka: the other value live, Save only when changed, the tile line", async ({
  page,
}) => {
  await open(page, manager);
  await expect(card(page).getByText("Not on sale.")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Save sale" })).toHaveCount(0);
  await card(page).getByLabel("Sale price (whole taka)").fill("18000");
  await expect(card(page).getByText("Normal price ৳18,500. 2.7% off")).toBeVisible();
  await fillDates(page);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(
    card(page).getByText("৳18,000 now, was ৳18,500 until 20 Jan 2099, 6:00 pm"),
  ).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Save sale" })).toHaveCount(0);
  await expect(card(page).getByText("Normal price ৳18,500.")).toBeVisible();
  // The cash tile says it too.
  await expect(page.getByRole("group", { name: "Prices" })).toContainText(
    "৳18,000 now, was ৳18,500 until 20 Jan 2099, 6:00 pm",
  );
  expect(await posted()).toEqual({
    sale_amount: 18000,
    starts_at: expect.any(String),
    ends_at: END,
    flash: null,
    expected: { price_list_id: null, updated_at: null },
  });

  // Switching to % off turns the price into a percent.
  await card(page).getByText("% off", { exact: true }).click();
  await expect(card(page).getByLabel("Percent off (1–90)")).toHaveValue("3");
  // And back: the price typed stays (not ৳17,945 from the rounded 3%).
  await card(page).getByText("Price (৳)", { exact: true }).click();
  await expect(card(page).getByLabel("Sale price (whole taka)")).toHaveValue("18000");
  await expect(card(page).getByRole("button", { name: "Save sale" })).toHaveCount(0);

  // Ending it.
  await card(page).getByRole("button", { name: "End sale" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End sale" }).click();
  await expect(card(page).getByText("Not on sale.")).toBeVisible();
  await expect(card(page).getByText(/Last sale: ৳18,000, ended/)).toBeVisible();
  // The end named the sale the card showed.
  expect(
    (await (await fetch(`${fake}/fake/body?path=${salePath}%23delete`)).json()).price_list_id,
  ).toBe("plist_1");
});

test("below the margin: a warning, the Manager is refused, the Owner saves with a reason; a flash deal", async ({
  page,
}) => {
  await open(page, manager);
  await card(page).getByLabel("Sale price (whole taka)").fill("17000");
  await fillDates(page);
  await expect(
    card(page).getByText(
      /Below cost plus the minimum margin \(10%\)\. The lowest price that keeps it is ৳17,778\./,
    ),
  ).toBeVisible();
  await expect(card(page).getByText("Only the Owner can save a sale this low.")).toBeVisible();
  await expect(card(page).getByLabel("Reason (the activity log keeps it)")).toHaveCount(0);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(card(page).getByText(/Not saved: this sale price is below cost/)).toBeVisible();

  await open(page, owner);
  await card(page).getByText("% off", { exact: true }).click();
  await card(page).getByLabel("Percent off (1–90)").fill("10");
  await expect(card(page).getByText("Sale price ৳16,650")).toBeVisible();
  await fillDates(page);
  await card(page).getByRole("switch", { name: "Show as a flash deal" }).check();
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(
    card(page).getByText("Enter the deal quantity as a whole number from 1."),
  ).toBeVisible();
  await card(page).getByLabel("Deal quantity").fill("5");
  await card(page).getByLabel("Reason (the activity log keeps it)").fill("Clearance");
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(card(page).getByText("Flash deal · 5")).toBeVisible();
  // The price shown is what is saved, also when given as a percent.
  expect(await posted()).toEqual({
    sale_amount: 16650,
    starts_at: expect.any(String),
    ends_at: END,
    flash: { quantity: 5 },
    below_margin_reason: "Clearance",
    expected: { price_list_id: null, updated_at: null },
  });
});

test("checks before sending: not below the price, dates in order", async ({ page }) => {
  await open(page, owner);
  await card(page).getByLabel("Sale price (whole taka)").fill("18500");
  await fillDates(page);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(
    card(page).getByText("The sale price must be lower than the normal price."),
  ).toBeVisible();
  await card(page).getByLabel("Sale price (whole taka)").fill("18000");
  await card(page).getByLabel("Ends (Bangladesh time)").fill("2020-01-01T10:00");
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(card(page).getByText("The sale must end after it starts.")).toBeVisible();
  expect(await posted()).toBeNull();
});

test("a role without prices.edit sees the sale, read only", async ({ page }) => {
  await open(page, manager);
  await card(page).getByLabel("Sale price (whole taka)").fill("18000");
  await fillDates(page);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(card(page).getByText(/৳18,000 now/)).toBeVisible();

  await open(page, orderManager);
  await expect(card(page).getByText(/৳18,000 now, was ৳18,500/)).toBeVisible();
  await expect(card(page).getByText("Your role can see sales but not change them.")).toBeVisible();
  await expect(card(page).getByLabel("Sale price (whole taka)")).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: "End sale" })).toHaveCount(0);
});

async function saveSale(page: Page, amount: string) {
  await card(page).getByLabel("Sale price (whole taka)").fill(amount);
  await fillDates(page);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(
    card(page).getByText(new RegExp(`৳${Number(amount).toLocaleString("en-US")} now`)),
  ).toBeVisible();
}
const touch = (change: Record<string, unknown>) =>
  fetch(`${fake}/fake/sale/touch`, { method: "POST", body: JSON.stringify({ id: v1, ...change }) });

test("a cash price save refreshes the card's normal price", async ({ page }) => {
  await open(page, manager);
  await expect(card(page).getByText("Normal price ৳18,500.")).toBeVisible();
  await page
    .getByRole("group", { name: "Prices" })
    .getByRole("button", { name: "Change cash price" })
    .click();
  await page.getByLabel("New cash price (whole taka)").fill("18,200");
  await page.keyboard.press("Enter");
  await expect(card(page).getByText("Normal price ৳18,200.")).toBeVisible();
});

test("typing during a save is kept; Saved shows when nothing was typed", async ({ page }) => {
  await open(page, manager);
  await saveSale(page, "18000");
  await expect(card(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

  await fetch(`${fake}/fake/slow`, { method: "POST", body: JSON.stringify({ ms: 1200 }) });
  await card(page).getByLabel("Sale price (whole taka)").fill("17900");
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await card(page).getByLabel("Sale price (whole taka)").fill("17800");
  await expect(card(page).getByText(/৳17,900 now/)).toBeVisible();
  await expect(card(page).getByLabel("Sale price (whole taka)")).toHaveValue("17800");
  await expect(card(page).getByRole("button", { name: "Save sale" })).toBeVisible();
});

test("changed meanwhile: a save and a cancel are refused, Load again shows the sale now", async ({
  page,
}) => {
  await open(page, manager);
  await saveSale(page, "18000");
  await touch({ amount: 17900 });
  await card(page).getByLabel("Sale price (whole taka)").fill("17950");
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(
    card(page).getByText("The sale changed while you were editing.", { exact: false }),
  ).toBeVisible();
  await card(page).getByRole("button", { name: "Load again" }).click();
  await expect(card(page).getByText(/৳17,900 now/)).toBeVisible();
  await expect(card(page).getByLabel("Sale price (whole taka)")).toHaveValue("17900");

  // An upcoming sale that started meanwhile is not cancelled: it is running now.
  await open(page, manager);
  await card(page).getByRole("button", { name: "End sale" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End sale" }).click();
  await card(page).getByLabel("Sale price (whole taka)").fill("18000");
  await card(page).getByLabel("Starts (Bangladesh time)").fill("2099-01-10T10:00");
  await card(page).getByLabel("Ends (Bangladesh time)").fill(END);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(card(page).getByRole("button", { name: "Cancel sale" })).toBeVisible();
  await touch({ starts_at: new Date(Date.now() - 3_600_000).toISOString() });
  await card(page).getByRole("button", { name: "Cancel sale" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel sale" }).click();
  await expect(
    card(page).getByText("The sale changed while you were editing.", { exact: false }),
  ).toBeVisible();
  expect(await (await fetch(`${fake}/fake/body?path=${salePath}%23delete`)).json()).not.toEqual(
    expect.objectContaining({ price_list_id: "plist_2" }),
  );
});

test("the server's warning shows; a sold-out flash deal is not 'now'", async ({ page }) => {
  await open(page, owner);
  await fetch(`${fake}/fake/sale/warn`, { method: "POST" });
  await card(page).getByLabel("Sale price (whole taka)").fill("18000");
  await fillDates(page);
  await card(page).getByRole("switch", { name: "Show as a flash deal" }).check();
  await card(page).getByLabel("Deal quantity").fill("3");
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(
    card(page).getByText(/could not be checked now; it is checked again with the next order/),
  ).toBeVisible();

  await touch({ sold_out: true });
  await open(page, owner);
  await expect(
    card(page).getByText(/Flash deal at ৳18,000 is sold out: customers pay ৳18,500\./),
  ).toBeVisible();
  await expect(page.getByRole("group", { name: "Prices" })).not.toContainText("৳18,000 now");
});

test("a role with prices.edit but not cost.view may end a sale, not set one", async ({ page }) => {
  await open(page, manager);
  await saveSale(page, "18000");
  await open(page, role("pricer", [...base, "prices.edit"]));
  await expect(card(page).getByText(/Your role can end a sale but not set one/)).toBeVisible();
  await expect(card(page).getByLabel("Sale price (whole taka)")).toHaveCount(0);
  await card(page).getByRole("button", { name: "End sale" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End sale" }).click();
  await expect(card(page).getByText("Not on sale.")).toBeVisible();
});

test("a refused check puts the focus on its field", async ({ page }) => {
  await open(page, owner);
  await card(page).getByLabel("Sale price (whole taka)").fill("18000");
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(card(page).getByLabel("Starts (Bangladesh time)")).toBeFocused();
});

for (const width of [1440, 390]) {
  test(`the card fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, owner);
    await expect(card(page).getByText("Not on sale.")).toBeVisible();
    const box = await card(page).boundingBox();
    expect(box!.width).toBeLessThanOrEqual(width);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
}

test("offline a save and an end fail at once, and are not sent by themselves later (issue 2437)", async ({
  page,
}) => {
  const sent = async () =>
    ((await (await fetch(`${fake}/log`)).json()) as string[]).filter((l) =>
      /^(POST|DELETE) .*\/sale$/.test(l),
    );
  await open(page, manager);
  await card(page).getByLabel("Sale price (whole taka)").fill("18000");
  await fillDates(page);
  await page.context().setOffline(true);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(card(page).getByRole("alert")).toContainText("Not saved");
  await page.context().setOffline(false);
  await page.waitForTimeout(300);
  expect(await sent()).toEqual([]);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(card(page).getByText(/^৳18,000 now/)).toBeVisible();

  await page.context().setOffline(true);
  await card(page).getByRole("button", { name: "End sale" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End sale" }).click();
  await expect(card(page).getByRole("alert")).toContainText("Not saved");
  await page.context().setOffline(false);
  await page.waitForTimeout(300);
  expect(await sent()).toHaveLength(1);
  await expect(card(page).getByText(/^৳18,000 now/)).toBeVisible();
});
