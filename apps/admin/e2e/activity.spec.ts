import { expect, test, type Page } from "@playwright/test";

// Issue 2364: the product screen's activity card, on the fake API (e2e/fake-medusa.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const manager = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit", "audit.view"],
  hidden_menu: [],
};
// As the default Owner, Manager and Accounts: cost prices too.
const owner = {
  role: "owner",
  permissions: [...manager.permissions, "prices.view", "prices.edit", "cost.view"],
  hidden_menu: [],
};
const accounts = {
  role: "accounts",
  permissions: ["catalogue.view", "audit.view"],
  hidden_menu: [],
};
const writer = {
  role: "writer",
  permissions: ["catalogue.view", "catalogue.edit_content"],
  hidden_menu: [],
};

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function open(page: Page, as: Record<string, unknown> = manager) {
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

const card = (page: Page) => page.getByRole("region", { name: "Activity" });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await card(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
  await card(page).screenshot({ path: `${dir}/${name}-card.png` });
}

async function auditReads(): Promise<number> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l === "GET /admin/audit").length;
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("lists who changed what and when, with before → after", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const items = c.getByRole("listitem");
  await expect(items).toHaveCount(7);
  await expect(items.nth(0)).toContainText("Flagged for a data check");
  await expect(items.nth(0)).toContainText("writer@example.com · writer");
  await expect(items.nth(0).locator("time")).toHaveText("31 Dec 2026, 10:30");
  await expect(items.nth(6)).toContainText("Added the product");
  await expect(items.nth(6)).toContainText("System");

  const update = items.nth(2);
  await update.getByText("Show 2 changes").click();
  await expect(update.getByText("metadata.warranty")).toBeVisible();
  await expect(update.getByText("Dome Cam 4MP")).toBeVisible();
  await expect(update.getByText("Dome Camera 4MP")).toBeVisible();
  await shot(page, "activity-1440");

  // The chips narrow the list to one kind.
  await c.getByRole("button", { name: "Texts" }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("Changed product texts");
  await c.getByRole("button", { name: "All" }).click();
  await expect(items).toHaveCount(7);

  const full = c.getByRole("link", { name: /Full activity log/ });
  await expect(full).toHaveAttribute(
    "href",
    new RegExp(`/app/settings/activity-log\\?product_id=${id}$`),
  );
});

test("price, sale and stock changes, each under its filter (issue 2437)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, owner);
  const c = card(page);
  const items = c.getByRole("listitem");
  await expect(items).toHaveCount(8);
  await c.getByRole("button", { name: "Prices" }).click();
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText("Changed the sale");
  await expect(items.nth(1)).toContainText("Changed the price");
  await expect(items.nth(2)).toContainText("Changed the cost");
  await items.nth(0).getByText("Show 3 changes").click();
  await expect(items.nth(0).getByText("20 Jan 2027, 18:00")).toBeVisible();
  await expect(items.nth(0).getByText("Clearing old stock")).toBeVisible();
  await items.nth(1).getByText("Show 1 change").click();
  await expect(items.nth(1).getByText("৳19,000")).toBeVisible();
  await expect(items.nth(1).getByText("৳18,500")).toBeVisible();
  await shot(page, "activity-prices-1440");
  await c.getByRole("button", { name: "Stock" }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("Changed the stock");
  await expect(items.first()).toContainText("warehouse@example.com");
  // Where: the location's name is from the stock the card's reader may see (review).
  await expect(items.first()).not.toContainText("Agargaon showroom");
  await open(page, { ...owner, permissions: [...owner.permissions, "stock.view"] });
  await c.getByRole("button", { name: "Stock" }).click();
  await expect(items.first()).toContainText("Agargaon showroom");
});

test("without cost.view: no cost change and no reason (issue 2437)", async ({ page }) => {
  await open(page, manager);
  const c = card(page);
  await c.getByRole("button", { name: "Prices" }).click();
  await expect(c.getByRole("listitem")).toHaveCount(2);
  await c.getByText("Show 2 changes").click();
  await expect(c).not.toContainText(/cost|margin|Clearing/i);
});

test("reads again after a price save (issue 2437)", async ({ page }) => {
  await open(page, owner);
  await expect(card(page).getByRole("listitem")).toHaveCount(8);
  const prices = page.getByRole("group", { name: "Prices" });
  const before = await auditReads();
  await prices.getByRole("button", { name: "Change cash price" }).first().click();
  await page.getByLabel("New cash price (whole taka)").fill("18600");
  await prices.getByRole("button", { name: "Save", exact: true }).click();
  await expect(prices.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect.poll(auditReads).toBe(before + 1);
});

test("reads again after a save on the screen", async ({ page }) => {
  await open(page);
  await expect(card(page).getByRole("listitem")).toHaveCount(7);
  expect(await auditReads()).toBe(1);
  const basics = page.getByRole("region", { name: "Basics" });
  await basics.getByLabel("Name").fill("Dome Camera 4MP Pro");
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByText("Saved")).toBeVisible();
  await expect.poll(auditReads).toBe(2);
});

test("a role with audit.view but no catalogue rights (Accounts) sees it", async ({ page }) => {
  await open(page, accounts);
  await expect(card(page).getByRole("listitem")).toHaveCount(7);
});

test("a role without audit.view sees no card and asks nothing", async ({ page }) => {
  await open(page, writer);
  await expect(page.getByRole("region", { name: "Basics" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect(await auditReads()).toBe(0);
});

test("skeleton, then Retry after a failed read", async ({ page }) => {
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/audit",
    status: 503,
    body: {},
    delayMs: 500,
  });
  await open(page);
  const c = card(page);
  await expect(c.getByRole("status").filter({ hasText: "Loading" })).toBeAttached();
  await expect(c.getByText("The shop's server does not answer")).toBeVisible();
  await c.getByRole("button", { name: "Retry" }).click();
  await expect(c.getByRole("listitem")).toHaveCount(7);
});

test("a 403 says the role cannot see the log", async ({ page }) => {
  await fakePost("/fake/answer", { method: "GET", path: "/admin/audit", status: 403, body: {} });
  await open(page);
  await expect(card(page).getByText("Your role cannot see the activity log.")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Retry" })).toHaveCount(0);
});

test("an empty log says so", async ({ page }) => {
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/audit",
    status: 200,
    body: { entries: [], count: 0 },
  });
  await open(page);
  await expect(card(page).getByText("No changes recorded yet.")).toBeVisible();
});

test("fits a phone: 390 wide, no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const update = card(page).getByRole("listitem").nth(2);
  await update.getByText("Show 2 changes").click();
  await expect(update.getByText("metadata.warranty")).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await shot(page, "activity-390");
  // Below every other card on a phone; from lg right under the short cards, in their column.
  const box = async (name: string) =>
    (await page.getByRole("region", { name, exact: true }).boundingBox())!;
  expect((await box("Activity")).y).toBeGreaterThan((await box("Advanced SEO")).y);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const [side, log] = [await box("Categories"), await box("Activity")];
  expect(log.x).toBe(side.x);
  expect(log.y - (side.y + side.height)).toBe(16);
});
