import { expect, test, type Page } from "@playwright/test";

// Issue 2360, slice 5: Home as B01 Command Center, on the fake API (e2e/fake-medusa.mjs homeRoute).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

// The owner's rights that Home reads with (packages/permissions/default-matrix.json).
const OWNER = [
  "orders.view",
  "payments.mark_paid",
  "catalogue.view",
  "catalogue.edit",
  "stock.view",
  "demand.view",
  "reviews.moderate",
  "audit.view",
  "settings.view",
  "prices.view",
  "prices.edit",
];
// The default Writer: catalogue.view only.
const WRITER = ["catalogue.view"];

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function as(page: Page, role: string, permissions: string[]) {
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({ role, permissions, hidden_menu: [] }),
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

async function log(): Promise<string[]> {
  return (await (await fetch(`${fake}/log`)).json()) as string[];
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

const greeting = (page: Page) =>
  page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ });
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const OLD = (path: string) =>
  new RegExp(`^https://admin\\.[a-z0-9.-]+/app${path.replace(/[?]/g, "\\?")}$`);

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

for (const width of [1440, 390]) {
  test(`the owner sees the day, what waits, the catalogue and the shop's health at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await as(page, "owner", OWNER);
    await page.goto("/");
    await expect(greeting(page)).toBeVisible();
    await expect(page.getByRole("main").getByText(/Signed in as owner/)).toBeVisible();

    // Today: the order queue's counts and the cash to settle; the orders open on their tab of Orders.
    const today = region(page, "Orders waiting");
    const newOrders = today.getByRole("link", { name: /New orders/ });
    await expect(newOrders).toContainText("6");
    await expect(newOrders).toHaveAttribute("href", "/orders?tab=new");
    await expect(newOrders).not.toHaveAttribute("target", "_blank");
    await expect(today.getByRole("link", { name: /Packed/ })).toContainText("3");
    await expect(today).toContainText("New, paid and packed: orders placed 2 Dec – 1 Jan");
    await expect(today.getByRole("link", { name: /Cash to settle/ })).toContainText(
      "At least ৳15,900",
    );
    await expect(today.getByRole("link", { name: /Cash to settle/ })).toContainText("1 to check");

    // Needs attention: only kinds with something waiting.
    const attention = region(page, "Needs attention");
    await expect(attention.getByText("2 online payment issues to sort out")).toBeVisible();
    await expect(attention.getByText("3 reviews · 1 question waiting")).toBeVisible();
    await expect(attention.getByText("2 customer requests open")).toBeVisible();
    await expect(attention.getByText(/to reorder/)).toHaveCount(0);
    await expect(attention.getByRole("link", { name: /Open: 3 reviews/ })).toHaveAttribute(
      "href",
      OLD("/reviews"),
    );

    // Catalogue health: each gap links to the filtered list.
    const catalogue = region(page, "Catalogue health");
    await expect(catalogue.getByRole("link", { name: /No photo/ })).toHaveAttribute(
      "href",
      OLD("/products-overview?tab=needs_photo"),
    );
    await expect(catalogue.getByRole("link", { name: /Low stock/ })).toBeVisible();

    await expect(region(page, "Recent activity").getByText("Price update")).toBeVisible();
    await expect(region(page, "Recent activity").getByText("System")).toBeVisible();
    await expect(region(page, "Store health").getByText("Working").first()).toBeVisible();
    await expect(region(page, "Store health").getByText("Not set up")).toBeVisible();

    await shot(page, `home-owner-${width}`);

    // The numbers were read on the server: the browser never asked for an order list.
    const browserReads = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((n) => n.includes("/api/admin/")),
    );
    expect(browserReads.some((n) => /order-queue|cod-cash|unsettled/.test(n))).toBe(false);

    await catalogue.getByRole("link", { name: /No price/ }).click();
    await expect(page).toHaveURL(/\/catalogue\?noprice=1$/);
  });
}

test("a Writer sees only the catalogue, and nothing else is asked of the API", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await as(page, "writer", WRITER);
  await page.goto("/");
  await expect(greeting(page)).toBeVisible();
  await expect(region(page, "Catalogue health")).toBeVisible();
  await expect(
    region(page, "Catalogue health").getByRole("link", { name: /Low stock/ }),
  ).toHaveCount(0);
  // Product checks are the only kind a Writer may see: one product is marked for a check.
  await expect(region(page, "Needs attention").getByText("1 product to check")).toBeVisible();
  await expect(region(page, "Orders waiting")).toHaveCount(0);
  await expect(region(page, "Recent activity")).toHaveCount(0);
  await expect(region(page, "Store health")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add product" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Change prices" })).toHaveCount(0);
  await shot(page, "home-writer-1440");

  const asked = await log();
  for (const path of [
    "/admin/order-queue",
    "/admin/cod-cash",
    "/admin/unsettled-payments",
    "/admin/system-status",
    "/admin/reviews",
    "/admin/audit",
    "/admin/demand/summary",
    "/admin/reorder-points/report",
  ]) {
    expect(asked).not.toContain(`GET ${path}`);
  }
});

test("a read that fails says so in its card, not a zero", async ({ page }) => {
  // Read once per page (cache in lib/home-data.ts), for Store health and Needs attention.
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({ method: "GET", path: "/admin/system-status", status: 503, body: {} }),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await as(page, "owner", OWNER);
  await page.goto("/");
  await expect(region(page, "Store health")).toContainText("Could not load these numbers");
  // The queue still lists what it could read, and says one read failed.
  const attention = region(page, "Needs attention");
  await expect(attention.getByText("2 online payment issues to sort out")).toBeVisible();
  await expect(attention).toContainText("Could not load these numbers");
  await expect(attention.getByText("All clear")).toHaveCount(0);
});

test("Find a product opens the ⌘K search", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await as(page, "owner", OWNER);
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: /Search products or pages/ }).locator("kbd"),
  ).toBeVisible();
  // A click before the page has hydrated does nothing: again until the dialog is there.
  const dialog = page.getByRole("dialog", { name: "Jump to a page or product" });
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await page.getByRole("button", { name: "Find a product" }).click({ timeout: 1000 });
    }
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(page.getByRole("combobox", { name: "Search pages and products" })).toBeFocused();
});

test("a failed order read says so next to the tiles that loaded", async ({ page }) => {
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({ method: "GET", path: "/admin/order-queue", status: 503, body: {} }),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await as(page, "owner", OWNER);
  await page.goto("/");
  const today = region(page, "Orders waiting");
  await expect(today).toContainText("Could not load these numbers");
  await expect(today.getByRole("link", { name: /New orders/ })).toHaveCount(0);
  await expect(today.getByRole("link", { name: /Cash to settle/ })).toContainText("৳15,900");
});

test("a failed order read is said even when it was the only tile", async ({ page }) => {
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({ method: "GET", path: "/admin/order-queue", status: 503, body: {} }),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await as(page, "support", ["orders.view"]);
  await page.goto("/");
  await expect(region(page, "Orders waiting")).toContainText("Could not load these numbers");
});
