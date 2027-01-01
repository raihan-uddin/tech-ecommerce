import { expect, test, type Page } from "@playwright/test";

// Issue 384: places with no screen here yet open the Medusa admin (admin.<shop host>/app/…) in a
// new tab; their own pages say so. The host is the installation's, baked in at build time. The
// old admin is never really loaded: a new tab gets a stand-in page.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const OWNER = ["catalogue.view", "catalogue.edit", "prices.edit", "prices.view", "stock.view"];
const old = (path: string) => new RegExp(`^https://admin\\.[a-z0-9.-]+/app${path}$`);

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function as(page: Page, permissions: string[], hidden: string[] = []) {
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({ role: "owner", permissions, hidden_menu: hidden }),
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
  await page
    .context()
    .route(/^https:\/\/admin\./, (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>Old admin</title>" }),
    );
}

async function shot(page: Page, name: string) {
  if (shots) {
    await page.screenshot({ path: `${shots}/${process.env.CLIENT}-${name}.png`, fullPage: true });
  }
}

const rail = (page: Page) => page.getByRole("navigation", { name: "Admin" });

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("the rail opens places without a screen in the old admin, in a new tab, and says so", async ({
  page,
}) => {
  await as(page, OWNER);
  await page.goto("/");
  const settings = rail(page).getByRole("link", {
    name: "Settings (opens the old admin in a new tab)",
  });
  await expect(settings).toHaveAttribute("href", old("/settings"));
  await expect(settings).toHaveAttribute("target", "_blank");
  await expect(settings).toHaveAttribute("title", "Opens the old admin in a new tab");
  for (const [name, path] of [["Apps", "/settings/business"]] as const) {
    await expect(rail(page).getByRole("link", { name: new RegExp(`^${name}`) })).toHaveAttribute(
      "href",
      old(path),
    );
  }
  // Screens of this app stay in this tab.
  await expect(rail(page).getByRole("link", { name: "Catalogue" })).toHaveAttribute(
    "href",
    "/catalogue",
  );
  // SEO & growth has its screen here now (issue 587), which links the old admin for the rest.
  await expect(rail(page).getByRole("link", { name: "SEO & growth" })).toHaveAttribute(
    "href",
    "/seo",
  );
  // Promotions has its screen here now (issue 2391): never the old admin's.
  await expect(
    rail(page).getByRole("link", { name: "Promotions (opens the old admin in a new tab)" }),
  ).toHaveCount(0);
  await expect(rail(page).getByRole("link", { name: "Automations" })).toHaveAttribute(
    "href",
    "/automations",
  );
  await shot(page, "fallback-rail-1440");

  const [tab] = await Promise.all([page.waitForEvent("popup"), settings.click()]);
  await expect(tab).toHaveURL(old("/settings"));
  await expect(page).toHaveURL(`${app}/`);
});

test("a hidden menu still hides its place", async ({ page }) => {
  await as(page, OWNER, ["/order-queue"]);
  await page.goto("/");
  await expect(rail(page).getByRole("link", { name: /^Home/ })).toBeVisible();
  await expect(rail(page).getByRole("link", { name: /^Orders/ })).toHaveCount(0);
  await as(page, OWNER, ["/settings/business"]);
  await page.goto("/");
  await expect(rail(page).getByRole("link", { name: /^Settings/ })).toBeVisible();
  await expect(rail(page).getByRole("link", { name: /^Apps/ })).toHaveCount(0);
});

test("opened by its address, a place says where the job is done and links there", async ({
  page,
}) => {
  await as(page, OWNER);
  await page.goto("/settings");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(main.getByRole("heading", { name: "In the old admin for now" })).toBeVisible();
  await expect(main).toContainText("Settings is not in the new admin yet.");
  await expect(main).not.toContainText("not in this app yet");
  const open = main.getByRole("link", {
    name: "Open Settings in the old admin (opens in a new tab)",
  });
  await expect(open).toHaveAttribute("href", old("/settings"));
  await expect(open).toHaveAttribute("target", "_blank");
  await shot(page, "fallback-page-1440");

  // A place the old admin has no page for comes later.
  await page.goto("/automations");
  await expect(main.getByRole("heading", { name: "Comes later" })).toBeVisible();
  await expect(main.getByRole("link", { name: /old admin/ })).toHaveCount(0);
  await main.getByRole("link", { name: "Back to Home" }).click();
  await expect(page).toHaveURL(`${app}/`);
});

test("⌘K marks them as the old admin and opens them in a new tab", async ({ page }) => {
  await as(page, OWNER);
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: /Search products or pages/ }).locator("kbd"),
  ).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Jump to a page or product" });
  await page.getByRole("combobox", { name: "Search pages and products" }).fill("settings");
  const first = palette.getByRole("option").first();
  await expect(first).toContainText("Settings");
  await expect(first).toContainText("Old admin");
  const [tab] = await Promise.all([page.waitForEvent("popup"), page.keyboard.press("Enter")]);
  await expect(tab).toHaveURL(old("/settings"));
});

test("on a phone: the More menu marks them, and the page fits 390", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await as(page, OWNER);
  await page.goto("/");
  await rail(page).getByRole("button", { name: "More" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await expect(
    menu.getByRole("link", { name: "Settings (opens the old admin in a new tab)" }),
  ).toHaveAttribute("href", old("/settings"));
  await shot(page, "fallback-menu-390");
  await page.goto("/settings");
  await expect(
    page.getByRole("link", { name: "Open Settings in the old admin (opens in a new tab)" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "fallback-page-390");
});

test("an unknown address shows a not-found page inside the admin, with a way back", async ({
  page,
}) => {
  await as(page, OWNER);
  const answer = await page.goto("/nope");
  expect(answer?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible();
  await expect(rail(page)).toBeVisible();
  await expect(page).toHaveTitle("Page not found · Admin");
  await page.goto("/catalogue/nope/deeper");
  await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Back to Home" }).click();
  await expect(page).toHaveURL(`${app}/`);
});
