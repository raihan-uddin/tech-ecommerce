import { expect, test, type Page } from "@playwright/test";

// Issue 382: Catalogue → Products on the fake API (e2e/fake-medusa.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const ACME = "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B01";
const BOLT = "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B02";
const CAMERAS = "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C02";

const OWNER = ["catalogue.view", "stock.view", "prices.view"];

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

async function answer(script: Record<string, unknown>) {
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({ method: "GET", path: "/admin/products-overview", ...script }),
  });
}

async function overviewCalls(): Promise<number> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l === "GET /admin/products-overview").length;
}

const rows = (page: Page) => page.locator("tbody tr");
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("A04 table: 50 a page with tab counts, price and stock", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, OWNER);
  await page.goto("/catalogue");
  await expect(page.getByRole("heading", { name: "Products", level: 1 })).toBeVisible();
  await expect(page.getByText("60 products · 2 need unique content")).toBeVisible();
  for (const tab of [
    "All 60",
    "Active 59",
    "Draft 1",
    "Low stock 1",
    "Out of stock 1",
    "Missing SEO 2",
  ]) {
    await expect(page.getByRole("tab", { name: tab })).toBeVisible();
  }
  await expect(rows(page)).toHaveCount(50);
  for (const col of [
    "Product",
    "SKU",
    "Brand",
    "Price",
    "Stock (all showrooms)",
    "Content",
    "Status",
  ]) {
    await expect(page.getByRole("columnheader", { name: col, exact: true })).toBeVisible();
  }
  const dome = row(page, "Acme Dome 4MP");
  await expect(dome).toContainText("TN-CAM-0001");
  await expect(dome).toContainText("Acme");
  await expect(dome).toContainText("৳1,18,500");
  await expect(dome).toContainText("39 · Agargaon 8 · WH 31 · Repair 3 (not for sale)");
  await expect(dome).toContainText("Unique");
  await expect(dome).toContainText("Active");
  const bullet = row(page, "Acme Bullet range");
  await expect(bullet).toContainText("From ৳32,900");
  await expect(bullet).toContainText("TN-CAM-0002 +1");
  await expect(bullet).toContainText("Low stock");
  await expect(bullet).toContainText("Distributor copy");
  const recorder = row(page, "Zenit Recorder 16");
  await expect(recorder).toContainText("Call for price");
  await expect(recorder).toContainText("Not counted");
  await expect(recorder).toContainText("Draft");
  const cable = row(page, "Zenit Cable");
  await expect(cable).toContainText("No price");
  await expect(cable).toContainText("Out of stock");
  await shot(page, "products-1440");

  await page.getByRole("link", { name: "Page 2" }).click();
  await expect(page).toHaveURL(/\/catalogue\?page=2$/);
  await expect(rows(page)).toHaveCount(10);
  await expect(page.getByText("51–60 of 60")).toBeVisible();
  await page.goBack();
  await expect(rows(page)).toHaveCount(50);
});

test("search asks the overview once, 300 ms after the last key", async ({ page }) => {
  await as(page, OWNER);
  await page.goto("/catalogue");
  await expect(rows(page)).toHaveCount(50);
  const before = await overviewCalls();
  await page.getByLabel("Search").pressSequentially("tn-cam", { delay: 60 });
  await expect(page).toHaveURL(/\?q=tn-cam$/);
  await expect(rows(page)).toHaveCount(2);
  // Nothing more comes after the answer.
  await page.waitForTimeout(500);
  expect((await overviewCalls()) - before).toBe(1);
});

test("search and every filter work together in the URL", async ({ page }) => {
  await as(page, OWNER);
  await page.goto("/catalogue");
  await expect(rows(page)).toHaveCount(50);

  await page.getByLabel("Search").fill("tn-cam");
  await expect(page).toHaveURL(/\?q=tn-cam$/);
  await expect(rows(page)).toHaveCount(2);

  await page.getByLabel("Search").fill("");
  await expect(page).toHaveURL(/\/catalogue$/);
  await page.getByLabel("Brand").fill("Acme Vision");
  await expect(page).toHaveURL(new RegExp(`\\?brand=${ACME}$`));
  await expect(rows(page)).toHaveCount(2);

  await page.getByLabel("Category").selectOption(CAMERAS);
  await expect(page).toHaveURL(new RegExp(`brand=${ACME}&category=${CAMERAS}$`));
  await expect(rows(page)).toHaveCount(2);
  // The box follows the URL, so it changes once the list has moved.
  await page.getByLabel("Include sub-categories").click();
  await expect(page).toHaveURL(new RegExp(`category=${CAMERAS}&subcats=no$`));
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, "Acme Bullet range")).toBeVisible();
  await expect(page.getByLabel("Include sub-categories")).not.toBeChecked();
  await page.getByLabel("Include sub-categories").click();
  await expect(page).not.toHaveURL(/subcats/);

  await page.getByLabel("Stock", { exact: true }).selectOption("low");
  await expect(page).toHaveURL(/stock=low$/);
  await expect(rows(page)).toHaveCount(1);
  await page.getByLabel("Stock", { exact: true }).selectOption("");

  await page.getByRole("tab", { name: /^Draft/ }).click();
  await expect(page).toHaveURL(/tab=draft/);
  await expect(page.getByText("No products match these filters")).toBeVisible();
  await shot(page, "products-no-match");

  // Back goes through every step; a shared link opens the same list.
  await page.goBack();
  await expect(page).not.toHaveURL(/tab=draft/);
  const shared = `/catalogue?tab=draft&brand=${BOLT}&noprice=1`;
  await page.goto(shared);
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, "Zenit Recorder 16")).toBeVisible();
  await expect(page.getByLabel("Brand")).toHaveValue("Bolt Networks");
  // Links from before the Needs work chips (issue 2367) keep working.
  await expect(
    page.getByRole("group", { name: "Needs work" }).getByRole("button", { name: /^No price/ }),
  ).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/catalogue\?tab=draft$/);
});

test("no match offers Clear filters, back to the whole list", async ({ page }) => {
  await as(page, OWNER);
  await page.goto("/catalogue?q=nothing-like-this");
  await expect(
    page.getByRole("heading", { name: "No products match these filters" }),
  ).toBeVisible();
  await page.getByRole("tabpanel").getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/catalogue$/);
  await expect(rows(page)).toHaveCount(50);
  await expect(page.getByLabel("Search")).toHaveValue("");
});

test("In stock lists what the shop sells as in stock, also when not counted (issue 2353)", async ({
  page,
}) => {
  await as(page, OWNER);
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/catalogue?brand=${BOLT}`);
    await expect(rows(page)).toHaveCount(2);
    await page.getByLabel("Stock", { exact: true }).selectOption({ label: "In stock" });
    await expect(page).toHaveURL(new RegExp(`brand=${BOLT}&stock=in$`));
    // Zenit Recorder is not counted, so the shop sells it as in stock; Zenit Cable is out.
    await expect(rows(page)).toHaveCount(1);
    await expect(row(page, "Zenit Recorder 16")).toBeVisible();
    await shot(page, `products-in-stock-${width}`);
  }
});

test("a role without prices.view and stock.view: no price, no stock, a stock link opens All", async ({
  page,
}) => {
  await as(page, ["catalogue.view"]);
  await page.goto("/catalogue?tab=low_stock&stock=out");
  await expect(rows(page)).toHaveCount(50);
  await expect(page.getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("columnheader", { name: "Price", exact: true })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: /^Stock/ })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /Low stock|Out of stock/ })).toHaveCount(0);
  await expect(page.getByLabel("Stock", { exact: true })).toHaveCount(0);
  await expect(page.getByText("৳")).toHaveCount(0);
  await shot(page, "products-no-price-no-stock");
});

test("a role without catalogue.view gets one sentence, no table", async ({ page }) => {
  await as(page, ["orders.view"]);
  await page.goto("/catalogue");
  await expect(
    page.getByRole("alert").filter({ hasText: "Your role does not allow this" }),
  ).toBeVisible();
  await expect(page.locator("table")).toHaveCount(0);
});

test("the overview refusing the role is the same sentence", async ({ page }) => {
  await as(page, OWNER);
  await answer({ status: 403, body: { message: "Your role (x) does not allow this." } });
  await page.goto("/catalogue");
  await expect(
    page.getByRole("alert").filter({ hasText: "Your role does not allow this" }),
  ).toBeVisible();
  await expect(page.locator("table")).toHaveCount(0);
  await expect(page.getByLabel("Search")).toHaveCount(0);
});

test("loading shows skeleton rows, then the table", async ({ page }) => {
  await as(page, OWNER);
  await answer({
    status: 200,
    delayMs: 1500,
    body: { products: [], count: 0, counts: { all: 0 }, stock: true, prices: true },
  });
  await page.goto("/catalogue");
  await expect(page.getByRole("status").filter({ hasText: "Loading…" })).toBeAttached();
  await shot(page, "products-loading");
  await expect(page.getByRole("heading", { name: "No products yet" })).toBeVisible();
  await shot(page, "products-empty-shop");
});

test("API error: Retry loads the list", async ({ page }) => {
  await as(page, OWNER);
  await answer({ status: 503, body: { message: "down" } });
  await page.goto("/catalogue");
  await expect(page.getByText("The shop's server does not answer")).toBeVisible();
  await shot(page, "products-error");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(rows(page)).toHaveCount(50);
});

test("a row opens the product, by mouse and by keyboard", async ({ page }) => {
  await as(page, OWNER);
  await page.goto("/catalogue");
  await row(page, "Acme Dome 4MP").getByText("TN-CAM-0001").click();
  await expect(page).toHaveURL(/\/catalogue\/products\/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B$/);

  await page.goto("/catalogue?q=zenit");
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("link", { name: "Zenit Cable" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/catalogue\/products\/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2E$/);
});

test("tabs move with the arrow keys", async ({ page }) => {
  await as(page, OWNER);
  await page.goto("/catalogue");
  await page.getByRole("tab", { name: /^All/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/tab=published/);
  await expect(page.getByRole("tab", { name: /^Active/ })).toBeFocused();
});

test("works at 1280 px and tablet width", async ({ page }) => {
  await as(page, OWNER);
  for (const [width, name] of [
    [1280, "products-1280"],
    [768, "products-768"],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/catalogue");
    await expect(rows(page)).toHaveCount(50);
    await expect(page.getByLabel("Search")).toBeVisible();
    await shot(page, name);
  }
});

test("an empty tab with nothing filtered says so, with nothing to clear", async ({ page }) => {
  await as(page, OWNER);
  await answer({
    status: 200,
    body: { products: [], count: 0, counts: { all: 5, draft: 0 }, stock: true, prices: true },
  });
  await page.goto("/catalogue?tab=draft");
  await expect(page.getByText("No products here.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
});

test("a row whose id is not a product id is plain text, not a link", async ({ page }) => {
  await as(page, OWNER);
  const odd = {
    id: "prod_../../users",
    title: "Odd row",
    status: "published",
    thumbnail: null,
    skus: ["X-1"],
    brand_id: null,
    content_status: "unique",
    no_price: false,
  };
  await answer({
    status: 200,
    body: { products: [odd], count: 1, counts: { all: 1 }, stock: false, prices: false },
  });
  await page.goto("/catalogue");
  await expect(row(page, "Odd row")).toBeVisible();
  await expect(page.getByRole("link", { name: "Odd row" })).toHaveCount(0);
  await row(page, "Odd row").getByText("X-1").click();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/catalogue$/);
});

// Issue 2367: "Needs work" chips, combined, counted, kept in the URL.
const needs = (page: Page) => page.getByRole("group", { name: "Needs work" });
const chip = (page: Page, name: string) =>
  needs(page).getByRole("button", { name: new RegExp(`^${name} \\d`) });

test("Needs work chips combine, show counts and stay in the URL", async ({ page }) => {
  await as(page, OWNER);
  await page.goto("/catalogue");
  await expect(needs(page).getByRole("button")).toHaveText([
    "No price 2",
    "No category 57",
    "Needs photo 60",
    "Missing content 1",
    "Needs check 1",
    "Possible duplicates 2",
    "Hidden from Google 1",
    "Distributor text 1",
  ]);
  await expect(chip(page, "No price")).toHaveAttribute("aria-pressed", "false");
  await expect(needs(page)).toHaveAccessibleDescription(
    "Counts cover the search and filters, not the tab.",
  );

  // Two quick clicks both count: each reads the URL as it is now.
  await chip(page, "No category").click();
  await chip(page, "Needs check").click();
  await expect(page).toHaveURL(/\?needs=no_category%2Cneeds_check$/);
  await page.goto("/catalogue");

  await chip(page, "No price").click();
  await expect(page).toHaveURL(/\?needs=no_price$/);
  await expect(chip(page, "No price")).toHaveAttribute("aria-pressed", "true");
  await expect(rows(page)).toHaveCount(2);
  // The counts follow: of the two without a price, one is a possible duplicate.
  await expect(chip(page, "Possible duplicates")).toHaveText("Possible duplicates 1");

  await chip(page, "Possible duplicates").click();
  await expect(page).toHaveURL(/\?needs=no_price%2Cpossible_duplicates$/);
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, "Zenit Cable")).toBeVisible();
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(chip(page, "Possible duplicates")).toHaveAttribute("aria-pressed", "true");

  // Off again with the keyboard; Clear filters clears them all.
  await chip(page, "No price").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?needs=possible_duplicates$/);
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/catalogue$/);
  await expect(rows(page)).toHaveCount(50);
});

test("only the chips the overview counts for the role are drawn", async ({ page }) => {
  await as(page, ["catalogue.view"]);
  const one = {
    id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
    title: "Acme Dome 4MP",
    status: "published",
    thumbnail: null,
    skus: ["TN-CAM-0001"],
    brand_id: null,
    content_status: "unique",
    no_price: false,
  };
  await answer({
    status: 200,
    body: {
      products: [one],
      count: 1,
      counts: { all: 1, no_price: 0, noindex: 1 },
      stock: false,
      prices: false,
    },
  });
  await page.goto("/catalogue");
  await expect(needs(page).getByRole("button")).toHaveText(["No price 0", "Hidden from Google 1"]);
});

test("Needs work chips fit at 1440 and 390", async ({ page }) => {
  await as(page, OWNER);
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/catalogue?needs=no_price");
    await expect(rows(page)).toHaveCount(2);
    await expect(chip(page, "Distributor text")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, String(width)).toBe(false);
    await shot(page, `products-needs-work-${width}`);
  }
});
