import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

// Issue 452: Insights, the sales report, on the fake API (e2e/fake-medusa.mjs, "Insights" block).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const OWNER = ["orders.view", "reports.view"];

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

async function asked(): Promise<number> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l === "GET /admin/insights/sales").length;
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

const card = (page: Page, title: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: title }) });
const tiles = (page: Page) => page.getByRole("region", { name: "Sales" });

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("the figures as the server sends them, against the period before", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, OWNER);
  await page.goto("/insights?from=2026-12-01&to=2026-12-31");
  await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
  await expect(
    page.getByText(
      "December 1, 2026 – December 31, 2026, compared with October 31, 2026 – November 30, 2026",
    ),
  ).toBeVisible();

  await expect(tiles(page)).toContainText("Orders48Up 20% from 40");
  await expect(tiles(page)).toContainText("Revenue৳6,24,000Down 4% from ৳6,50,000");
  await expect(tiles(page)).toContainText("Average order৳13,000Down 20% from ৳16,250");

  const products = card(page, "Top products");
  await expect(products.locator("tbody tr")).toHaveCount(3);
  await expect(products.locator("tbody tr").first()).toContainText("Dome Camera 4MP30৳2,85,000");
  await expect(products.locator("tbody tr").nth(2)).toContainText("A product without a name");
  const brands = card(page, "Top brands");
  await expect(brands.locator("tbody tr").nth(1)).toContainText("No brand6৳99,000");

  const status = card(page, "Orders by status");
  for (const [name, n] of [
    ["New", 6],
    ["Delivered", 28],
    ["Returns", 2],
    ["Cancelled", 3],
  ] as const) {
    await expect(status.getByRole("listitem").filter({ hasText: name })).toContainText(String(n));
  }
  await shot(page, "insights-1440");
});

test("the period: a named one, chosen dates, and a period that is too long", async ({ page }) => {
  await as(page, OWNER);
  await page.goto("/insights");
  // No dates in the address: the server's default, the last 30 days.
  const period = page.getByLabel("Period", { exact: true });
  await expect(period).toHaveValue("30");
  await expect(tiles(page)).toContainText("48");

  await period.selectOption("7");
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
  await expect(period).toHaveValue("7");

  await period.selectOption("custom");
  await page.getByLabel("From", { exact: true }).fill("2026-11-01");
  await page.getByLabel("To", { exact: true }).fill("2026-11-30");
  await expect(page).toHaveURL(/from=2026-11-01&to=2026-11-30/);
  await expect(page.getByText(/^November 1, 2026 – November 30, 2026, compared/)).toBeVisible();

  // More than 366 days is said at the field and never asked for.
  const before = await asked();
  await page.getByLabel("From", { exact: true }).fill("2025-01-01");
  await expect(page.getByText("Choose at most 366 days.")).toBeVisible();
  await expect(page).toHaveURL(/from=2026-11-01&to=2026-11-30/);
  expect(await asked()).toBe(before);
});

test("Download CSV saves what is shown, names that look like formulas made harmless", async ({
  page,
}) => {
  await as(page, OWNER);
  await page.goto("/insights?from=2026-12-01&to=2026-12-31");
  await expect(tiles(page)).toContainText("48");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("sales-2026-12-01-to-2026-12-31.csv");
  const text = await readFile((await download.path())!, "utf8");
  const lines = text.replace(/^\uFEFF/, "").split("\r\n");
  expect(lines.slice(0, 6)).toEqual([
    "Figure,This period,Period before",
    "From,2026-12-01,2026-10-31",
    "To,2026-12-31,2026-11-30",
    "Orders,48,40",
    "Revenue,624000,650000",
    "Average order,13000,16250",
  ]);
  expect(lines).toContain("Delivered,28");
  expect(lines).toContain("'=cmd|' /C calc'!A0,4,96000");
  expect(lines).toContain("No brand,6,99000");
});

test("a role without reports.view: no Insights in the rail, the page says so, nothing asked", async ({
  page,
}) => {
  await as(page, ["orders.view", "catalogue.view"]);
  await page.goto("/");
  await expect(
    page.getByRole("navigation").getByRole("link", { name: "Orders" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link", { name: "Insights" })).toHaveCount(0);
  await page.goto("/insights");
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
  expect(await asked()).toBe(0);
});

test("the API failing: the reason, and Retry loads the report", async ({ page }) => {
  await as(page, OWNER);
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({ method: "GET", path: "/admin/insights/sales", status: 500, body: {} }),
  });
  await page.goto("/insights");
  await expect(page.getByText("Something went wrong")).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(tiles(page)).toContainText("48");
});

test("fits at 1440, 1280, a tablet and a phone: no sideways scroll", async ({ page }) => {
  await as(page, OWNER);
  for (const [width, height] of [
    [1440, 1000],
    [1280, 900],
    [768, 1024],
    [390, 844],
  ]) {
    await page.setViewportSize({ width: width!, height: height! });
    await page.goto("/insights?from=2026-12-01&to=2026-12-31");
    await expect(tiles(page)).toContainText("48");
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scroll, `${width}px`).toBeLessThanOrEqual(width!);
    if (width === 390) await shot(page, "insights-390");
  }
});
