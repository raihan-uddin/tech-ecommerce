import { expect, test, type Page } from "@playwright/test";

// Issue 422: Customers, the list and one customer, on the fake API (e2e/fake-medusa.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const RAHIM = "cus_01JG3Z8Q4W5E6R7T8Y9W0V0001";
const SALES = ["customers.view", "orders.view", "demand.view"];
const OWNER = [...SALES, "customers.export", "audit.view"];

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function as(page: Page, permissions: string[]) {
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({ role: "test", permissions, hidden_menu: [] }),
  });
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
}

async function requests(path: string): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l === `GET ${path}`);
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

const rows = (page: Page) => page.locator("tbody tr");
const card = (page: Page, title: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: title }) });

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("list: newest first, 50 a page, search by name, mobile or email", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, OWNER);
  await page.goto("/customers");
  await expect(page.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();
  await expect(page.getByText("230 customers · accounts and guest orders")).toBeVisible();
  await expect(rows(page)).toHaveCount(50);
  for (const col of ["Customer", "Mobile", "Email", "Type", "Joined"]) {
    await expect(page.getByRole("columnheader", { name: col })).toBeVisible();
  }
  await expect(rows(page).first()).toContainText("Rahim Ahmed");
  await expect(page.getByText("1–50 of 230")).toBeVisible();
  await shot(page, "customers-1440");

  const search = page.getByRole("searchbox", { name: "Search" });
  await search.fill("01811000002");
  await expect(rows(page)).toHaveCount(1);
  // Names and mobile numbers stay out of the address bar (and the browser history).
  expect(page.url()).not.toContain("01811000002");
  await expect(rows(page).first()).toContainText("Karim Traders");
  await expect(rows(page).first()).toContainText("Guest");

  await search.fill("rahim@example");
  await expect(rows(page)).toHaveCount(1);
  await search.fill("nobody-at-all");
  await expect(page.getByText("No customers match")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(search).toHaveValue("");
  await expect(rows(page)).toHaveCount(50);

  // A search from page 2 starts on page 1.
  await page.goto("/customers?page=2");
  await expect(page.getByText("51–100 of 230")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search" }).fill("rahim@example");
  await expect(page.getByText(/^1–1 of 1$/)).toBeVisible();
  await expect(page).toHaveURL(/\/customers$/);
});

test("list: guests or accounts, and when they joined, come from the URL", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, OWNER);
  await page.goto("/customers");
  await page.getByLabel("Type").selectOption("guest");
  await expect(page).toHaveURL(/kind=guest/);
  await expect(rows(page).first()).toContainText("Karim Traders");
  await expect(rows(page).filter({ hasText: "Account" })).toHaveCount(0);
  await page.getByLabel("Joined").selectOption("30d");
  await expect(page).toHaveURL(/kind=guest&joined=30d/);
  await expect(rows(page)).toHaveCount(1);
  // The API was asked for guests who joined since a day: nothing is filtered in the browser.
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  expect(log.filter((l) => l === "GET /admin/customers").length).toBeGreaterThan(1);

  await page.goto("/customers?kind=account&page=2");
  await expect(page.getByText("51–100 of")).toBeVisible();
  await expect(rows(page).filter({ hasText: "Guest" })).toHaveCount(0);
});

test("list: a role without customers.export pages through the first 200 only", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, SALES);
  await page.goto("/customers?page=4");
  await expect(page.getByText("151–200 of 230")).toBeVisible();
  await expect(page.getByText(/Your role sees the first 200 customers/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Page 5" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Next page" })).toHaveCount(0);

  // A link past that depth: the hint and the way back, and the API is not asked.
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await as(page, SALES);
  await page.goto("/customers?page=5");
  await expect(page.getByText("This page is past what your role may see")).toBeVisible();
  expect(await requests("/admin/customers")).toHaveLength(0);
  await page.getByRole("button", { name: "Go to page 1" }).click();
  await expect(page.getByText("1–50 of 230")).toBeVisible();
});

test("list: no customers.view, no list", async ({ page }) => {
  await as(page, ["orders.view"]);
  await page.goto("/customers");
  await expect(page.getByRole("heading", { name: "Your role does not allow this" })).toBeVisible();
  expect(await requests("/admin/customers")).toHaveLength(0);
});

test("one customer: at a glance, contact, addresses, orders, quotations and activity", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, OWNER);
  await page.goto("/customers");
  await rows(page).first().getByRole("link", { name: "Rahim Ahmed" }).click();
  await expect(page).toHaveURL(`/customers/${RAHIM}`);
  await expect(page.getByRole("heading", { level: 1, name: "Rahim Ahmed" })).toBeVisible();
  await expect(page.getByText(/^Account · joined /)).toBeVisible();

  const glance = card(page, "At a glance");
  await expect(glance.getByText("Lifetime spend")).toBeVisible();
  await expect(glance.getByText("21 orders")).toBeVisible();
  await expect(glance.getByText("Returns", { exact: true })).toBeVisible();
  await expect(
    glance.getByText(/phone the customer before sending cash on delivery/),
  ).toBeVisible();

  const contact = card(page, "Contact");
  await expect(contact.getByRole("link", { name: "Call 01711000001" })).toHaveAttribute(
    "href",
    "tel:01711000001",
  );
  await expect(contact.getByRole("link", { name: "Email rahim@example.com" })).toBeVisible();
  await expect(card(page, "Addresses").getByText("House 12, Road 5")).toBeVisible();
  await expect(
    card(page, "Addresses").getByText("Default delivery · Default billing"),
  ).toBeVisible();

  const orders = card(page, "Orders");
  await expect(orders.locator("tbody tr")).toHaveCount(20);
  await expect(orders.getByText("Latest 20 of 23 orders.")).toBeVisible();
  // Unpaid cash on delivery is "authorized" in Medusa: it reads as not paid.
  await expect(orders.locator("tbody tr").first()).toContainText("Not paid yet");
  await expect(orders.locator("tbody tr").nth(2)).toContainText("Paid ৳920 too much");
  await expect(orders.locator("tbody").getByText("Cancelled").first()).toBeVisible();

  await expect(card(page, "Quotations").locator("tbody").getByText("Q-2027-0012")).toBeVisible();
  await expect(card(page, "Activity").getByText("Address added")).toBeVisible();
  await expect(card(page, "Activity").getByText(/by manager@example.com/)).toBeVisible();
  await expect(card(page, "Activity").getByText("Password changed")).toBeVisible();

  // Changes are made in the old admin for now; nothing here writes.
  await expect(page.getByRole("link", { name: /^Edit in the old admin/ })).toHaveAttribute(
    "href",
    new RegExp(`^https://admin\\.[a-z0-9.-]+/app/customers/${RAHIM}$`),
  );
  await expect(page.getByRole("link", { name: "Customers" }).first()).toBeVisible();
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  expect(log.filter((l) => l.includes(" /admin/") && !l.startsWith("GET "))).toEqual([]);
  await shot(page, "customer-1440");

  // An order opens in the Orders screen's drawer.
  await orders.getByRole("link", { name: "Open order #20140" }).click();
  await expect(page).toHaveURL("/orders?order=order_01JG3Z8Q4W5E6R7T8Y9W0V0001");
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: `Order ${"#"}20140` }),
  ).toBeVisible();
});

test("one customer: cards the role cannot read are not asked for", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, ["customers.view"]);
  await page.goto(`/customers/${RAHIM}`);
  await expect(page.getByRole("heading", { level: 1, name: "Rahim Ahmed" })).toBeVisible();
  await expect(card(page, "At a glance").getByText("Reviews")).toBeVisible();
  await expect(card(page, "At a glance").getByText("Lifetime spend")).toHaveCount(0);
  for (const title of ["Orders", "Quotations", "Activity"]) {
    await expect(card(page, title)).toHaveCount(0);
  }
  expect(await requests("/admin/orders")).toHaveLength(0);
  expect(await requests("/admin/quotations")).toHaveLength(0);
  expect(await requests("/admin/audit")).toHaveLength(0);
});

test("one customer: a guest without orders, and an unknown id", async ({ page }) => {
  await as(page, OWNER);
  await page.goto("/customers/cus_01JG3Z8Q4W5E6R7T8Y9W0V0002");
  await expect(page.getByRole("heading", { level: 1, name: "Karim Traders" })).toBeVisible();
  await expect(page.getByText(/^Guest · joined /)).toBeVisible();
  await expect(
    page.getByText("No orders yet. Figures appear after the first order."),
  ).toBeVisible();
  await expect(card(page, "Addresses").getByText("No saved addresses.")).toBeVisible();

  await page.goto("/customers/cus_01JG3Z8Q4W5E6R7T8Y9W0V9999");
  await expect(page.getByText("This customer does not exist")).toBeVisible();
  await page.goto("/customers/not-an-id");
  await expect(page.getByText("This customer does not exist")).toBeVisible();
});

for (const width of [768, 390]) {
  test(`list and customer at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await as(page, OWNER);
    await page.goto("/customers");
    await expect(page.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();
    if (width < 768) {
      // Phones: cards, no table.
      await expect(page.locator("table")).toBeHidden();
      await expect(page.getByRole("list", { name: "Customers" }).locator("li")).toHaveCount(50);
    } else {
      await expect(rows(page)).toHaveCount(50);
    }
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scroll).toBeLessThanOrEqual(width);
    await shot(page, `customers-${width}`);

    await page.goto(`/customers/${RAHIM}`);
    await expect(page.getByRole("heading", { level: 1, name: "Rahim Ahmed" })).toBeVisible();
    await expect(card(page, "Orders")).toBeVisible();
    const detailScroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(detailScroll).toBeLessThanOrEqual(width);
    await shot(page, `customer-${width}`);
  });
}
