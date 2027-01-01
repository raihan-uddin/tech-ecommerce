import { expect, test, type Page } from "@playwright/test";

// Issue 587: SEO & growth on the fake API (e2e/fake-seo-center.mjs), by role.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const contentSeo = {
  role: "content_seo",
  permissions: ["catalogue.view", "content.view", "content.publish"],
  hidden_menu: [],
};
// Reads the SEO Center, changes nothing.
const writer = { role: "writer", permissions: ["catalogue.view", "content.view"], hidden_menu: [] };
const warehouse = {
  role: "warehouse_stock",
  permissions: ["catalogue.view"],
  hidden_menu: ["/seo"],
};

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function open(page: Page, as: Record<string, unknown>, path = "/seo") {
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
  await page.goto(path);
}

const writes = async (): Promise<string[]> => (await fetch(`${fake}/fake/seo-center`)).json();
const card = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("Content & SEO sees the health, fixes from here and sends all pages once", async ({
  page,
}) => {
  await open(page, contentSeo);
  await expect(page.getByRole("heading", { name: "SEO & growth", level: 1 })).toBeVisible();

  const health = card(page, "Health");
  await expect(health.getByText("Pages in the sitemaps")).toBeVisible();
  await expect(health.getByText("1,584", { exact: true })).toBeVisible();
  await expect(health.getByText("English 1,204 · Bangla 380")).toBeVisible();
  await expect(health.getByText("Not run yet")).toBeVisible();

  // Products without SEO text open their SEO card.
  const missing = card(page, "Products without SEO text");
  const write = missing.getByRole("link", { name: /^Write SEO text/ }).first();
  await expect(write).toHaveAttribute("href", /^\/catalogue\/products\/prod_\w+#seo$/);
  await expect(missing.getByRole("link", { name: "See all" })).toHaveAttribute(
    "href",
    "/catalogue?tab=missing_seo",
  );

  // The issues report runs, and its counts show.
  const issues = card(page, "Issues to fix");
  await issues.getByRole("button", { name: "Run the report" }).click();
  await expect(page.getByText("The report has been run.")).toBeVisible();
  await expect(
    issues.getByRole("row", { name: /Missing meta description\s+18\s+Medium/ }),
  ).toBeVisible();
  await expect(health.getByText("39", { exact: true })).toBeVisible();

  // Feeds: the counts and the two files.
  const feeds = card(page, "Product feeds");
  await expect(feeds.getByText("940 products in the feeds")).toBeVisible();
  await expect(feeds.getByText("No photo · 31")).toBeVisible();
  await expect(feeds.getByRole("link", { name: "google.xml" })).toHaveAttribute(
    "href",
    "https://shop.example/feeds/google.xml",
  );
  await expect(feeds.getByRole("link", { name: "meta.csv" })).toHaveAttribute(
    "href",
    "https://shop.example/feeds/meta.csv",
  );

  // IndexNow: asked first, then sent; a second send within the hour is refused by the API.
  const indexNow = card(page, "IndexNow");
  await expect(indexNow.getByText("12 pages sent today")).toBeVisible();
  if (shots)
    await page.screenshot({
      path: `${shots}/${process.env.CLIENT}-seo-center-1440.png`,
      fullPage: true,
    });
  await indexNow.getByRole("button", { name: "Send all pages" }).click();
  const dialog = page.getByRole("dialog", { name: "Send every page to IndexNow?" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await writes()).toEqual(["POST /admin/seo/issues/run"]);
  await indexNow.getByRole("button", { name: "Send all pages" }).click();
  await dialog.getByRole("button", { name: "Send all pages" }).click();
  await expect(page.getByText("1,584 of 1,584 pages sent.")).toBeVisible();
  await expect(indexNow.getByText(/^All pages last sent/)).toBeVisible();
  await indexNow.getByRole("button", { name: "Send all pages" }).click();
  await dialog.getByRole("button", { name: "Send all pages" }).click();
  await expect(
    page.getByText("All pages were sent less than an hour ago. Try again later."),
  ).toBeVisible();

  // The rest of the old SEO Center is one link away.
  await expect(page.getByRole("link", { name: /^More in the old admin/ })).toHaveAttribute(
    "href",
    /^https:\/\/admin\.[a-z0-9.-]+\/app\/seo$/,
  );
});

test("a Writer reads it without the buttons; IndexNow off says so", async ({ page }) => {
  await fetch(`${fake}/fake/seo-center`, {
    method: "POST",
    body: JSON.stringify({ indexNowOff: true }),
  });
  await open(page, writer);
  await expect(card(page, "Health").getByText("Sent to IndexNow today")).toBeVisible();
  await expect(card(page, "IndexNow").getByText(/^Off on this installation/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Send all pages" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run the report" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Count pages" })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  if (shots)
    await page.screenshot({
      path: `${shots}/${process.env.CLIENT}-seo-center-390.png`,
      fullPage: true,
    });
  expect(await writes()).toEqual([]);
});

test("a role without content.view gets no SEO Center", async ({ page }) => {
  await open(page, warehouse);
  await expect(page.getByRole("heading", { name: "Your role does not allow this" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Health" })).toHaveCount(0);
});

test("the product screen opens at the card a link names", async ({ page }) => {
  await open(page, contentSeo, "/catalogue/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P#seo");
  await expect(page.locator("section#seo")).toBeInViewport();
});
