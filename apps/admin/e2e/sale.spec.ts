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
  await expect(card(page).getByText("Customers pay ৳18,500 now. 2.7% off")).toBeVisible();
  await fillDates(page);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(
    card(page).getByText("৳18,000 now, was ৳18,500 until 20 Jan 2099, 6:00 pm"),
  ).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Save sale" })).toHaveCount(0);
  // The cash tile says it too.
  await expect(page.getByRole("group", { name: "Prices" })).toContainText(
    "৳18,000 now, was ৳18,500 until 20 Jan 2099, 6:00 pm",
  );
  expect(await posted()).toEqual({
    sale_amount: 18000,
    starts_at: expect.any(String),
    ends_at: END,
    flash: null,
  });

  // Switching to % off turns the price into a percent.
  await card(page).getByText("% off", { exact: true }).click();
  await expect(card(page).getByLabel("Percent off (1–90)")).toHaveValue("3");

  // Ending it.
  await card(page).getByRole("button", { name: "End sale" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End sale" }).click();
  await expect(card(page).getByText("Not on sale.")).toBeVisible();
  await expect(card(page).getByText(/Last sale: ৳18,000, ended/)).toBeVisible();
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
  expect(await posted()).toEqual({
    percent: 10,
    starts_at: expect.any(String),
    ends_at: END,
    flash: { quantity: 5 },
    below_margin_reason: "Clearance",
  });
});

test("checks before sending: not below the price, dates in order", async ({ page }) => {
  await open(page, owner);
  await card(page).getByLabel("Sale price (whole taka)").fill("18500");
  await fillDates(page);
  await card(page).getByRole("button", { name: "Save sale" }).click();
  await expect(
    card(page).getByText("The sale price must be lower than the price customers pay now."),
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
