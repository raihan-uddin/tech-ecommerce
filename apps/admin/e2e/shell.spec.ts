import { expect, test, type Page } from "@playwright/test";

// Issue 2360: the B · Modern shell: ⌘K, the account menu and the phone layout, on the fake API.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const OWNER = ["catalogue.view", "catalogue.edit", "prices.edit", "prices.view", "stock.view"];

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
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Jump to a page or product" });
const search = (page: Page) => page.getByRole("combobox", { name: "Search pages and products" });

/** The shortcut hint is drawn once the page's script runs: ⌘K works from then on. */
async function ready(page: Page) {
  await expect(
    page.getByRole("button", { name: /Search products or pages/ }).locator("kbd"),
  ).toBeVisible();
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("⌘K opens the palette; typing ranks pages and Enter jumps", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await as(page, OWNER);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ }),
  ).toBeVisible();
  await shot(page, "home-1440");
  await ready(page);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeVisible();
  await expect(search(page)).toBeFocused();
  // Nothing typed: actions and pages the role may use.
  await expect(palette(page).getByRole("option", { name: /Add product/ })).toBeVisible();
  await search(page).fill("catlg");
  const first = palette(page).getByRole("option").first();
  await expect(first).toHaveText(/Catalogue/);
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(first.locator("mark").first()).toBeVisible();
  await search(page).press("Enter");
  await expect(page).toHaveURL(/\/catalogue$/);
  await expect(palette(page)).toBeHidden();

  // Esc closes and returns focus to the opener.
  await page.getByRole("button", { name: /Search products or pages/ }).click();
  await expect(palette(page)).toBeVisible();
  // The last jump is first, as Recent.
  await expect(palette(page).getByRole("option").first()).toHaveText(/Catalogue/);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect(page.getByRole("button", { name: /Search products or pages/ })).toBeFocused();
});

test("⌘K finds a product by name or SKU and an action", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await as(page, OWNER);
  await page.goto("/");
  await page.getByRole("button", { name: /Search products or pages/ }).click();
  await search(page).fill("TN-NVR");
  const product = palette(page).getByRole("option", { name: /Zenit Recorder 16/ });
  await expect(product).toContainText("SKU TN-NVR-0016");
  await shot(page, "palette-1440");
  await product.click();
  await expect(page).toHaveURL(/\/catalogue\/products\/prod_/);

  await ready(page);
  await page.keyboard.press("ControlOrMeta+k");
  await search(page).fill("acme dome");
  await expect(palette(page).getByRole("option", { name: /Acme Dome 4MP/ })).toBeVisible();
  await search(page).fill("no price");
  await palette(page)
    .getByRole("option", { name: /Find products with no price/ })
    .click();
  await expect(page).toHaveURL(/\/catalogue\?noprice=1$/);
  // The list is there: its request must not come in during the next test.
  await expect(
    page
      .getByRole("main")
      .getByRole("link", { name: /Acme|Zenit/ })
      .first(),
  ).toBeVisible();
});

test("⌘K offers only what the role may use", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await as(page, ["orders.view"], ["/settings/store"]);
  await page.goto("/");
  await ready(page);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page).getByRole("option", { name: /Orders/ })).toBeVisible();
  await expect(palette(page).getByRole("option", { name: /Add product/ })).toHaveCount(0);
  await expect(palette(page).getByRole("option", { name: /Settings/ })).toHaveCount(0);
  await search(page).fill("acme");
  await expect(palette(page).getByRole("status")).toHaveText("Nothing matches.");
  expect(
    ((await (await fetch(`${fake}/log`)).json()) as string[]).filter((l) =>
      l.startsWith("GET /admin/products-overview"),
    ),
  ).toEqual([]);
});

test("⌘K finds no products when the shop hides the products menu", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // The role may view the catalogue, but the shop hid its menu item (hidden_menu).
  await as(page, OWNER, ["/products"]);
  await page.goto("/");
  await ready(page);
  // What the palette asks, not what the page itself read on the server (Home's counts).
  const before = ((await (await fetch(`${fake}/log`)).json()) as string[]).length;
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page).getByRole("option", { name: /Orders/ })).toBeVisible();
  await search(page).fill("TN-NVR");
  await expect(palette(page).getByRole("status")).toHaveText("Nothing matches.");
  await expect(palette(page).getByRole("option", { name: /Zenit Recorder 16/ })).toHaveCount(0);
  expect(
    ((await (await fetch(`${fake}/log`)).json()) as string[])
      .slice(before)
      .filter((l) => l.startsWith("GET /admin/products-overview")),
  ).toEqual([]);
});

test("the account menu shows the role and signs out", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await as(page, OWNER);
  await page.goto("/");
  const account = page.getByRole("button", { name: "Account" });
  await expect(account).toHaveAttribute("aria-expanded", "false");
  await account.click();
  await expect(account).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Signed in as owner").last()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();
  await expect(account).toBeFocused();
  await page.evaluate(() =>
    localStorage.setItem("tn-admin-recent:palette", '["{\\"page\\":\\"orders\\"}"]'),
  );
  await account.click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  // The next person on this computer does not see what was opened (review of #2374).
  expect(await page.evaluate(() => localStorage.getItem("tn-admin-recent:palette"))).toBeNull();
});

test("on a phone the rail is a bottom bar and search opens full screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await as(page, OWNER);
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Admin" });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("link")).toHaveText(["Home", /^Orders/, "Catalogue", "Prices"]);
  await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await shot(page, "home-390");
  // No sideways scrolling.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await nav.getByRole("button", { name: "More" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  // Settings has its screen here (issue 469): this tab. SEO & growth is still in the old admin
  // (issue 384): a new tab, this one stays.
  await expect(menu.getByRole("link", { name: /^Settings/ })).toHaveAttribute("href", "/settings");
  await expect(menu.getByRole("link", { name: /^Settings/ })).not.toHaveAttribute(
    "target",
    "_blank",
  );
  await expect(menu.getByRole("link", { name: /^SEO & growth/ })).toHaveAttribute(
    "target",
    "_blank",
  );
  await menu.getByRole("link", { name: "Automations" }).click();
  await expect(page).toHaveURL(/\/automations$/);

  await page.getByRole("button", { name: /Search products or pages/ }).click();
  await expect(palette(page)).toBeVisible();
  const box = await palette(page).boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(388);
  await search(page).fill("zenit rec");
  await expect(palette(page).getByRole("option", { name: /Zenit Recorder 16/ })).toBeVisible();
  await shot(page, "palette-390");
  await palette(page).getByRole("button", { name: "Close" }).click();
  await expect(palette(page)).toBeHidden();
});

test("the rail and the top bar stay in view while a long list scrolls", async ({ page }) => {
  for (const [width, height] of [
    [1440, 900],
    [768, 1024],
    [1280, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    await as(page, OWNER);
    await page.goto("/catalogue");
    await expect(page.locator("tbody tr")).toHaveCount(50);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.getByRole("link", { name: "Page 2" })).toBeInViewport();
    const rail = page.getByRole("navigation", { name: "Admin" });
    await expect(rail).toBeInViewport({ ratio: 0.95 });
    await expect(page.getByRole("button", { name: /Search products or pages/ })).toBeInViewport();
    await expect(page.getByRole("button", { name: "Account" })).toBeInViewport();
    // The bar is --admin-bar tall, and anchors and focus land below it.
    const bar = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>("[data-top-bar]")!;
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.height = "var(--admin-bar)";
      const token = probe.getBoundingClientRect().height;
      probe.remove();
      return {
        height: el.getBoundingClientRect().height,
        token,
        padding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
      };
    });
    expect(bar.height).toBeCloseTo(bar.token, 0);
    expect(bar.padding).toBeGreaterThan(bar.height);
    // On a short screen the rail scrolls inside itself to its last item.
    await rail.getByRole("link", { name: "Settings" }).scrollIntoViewIfNeeded();
    await expect(rail.getByRole("link", { name: "Settings" })).toBeInViewport();
    await expect(page.getByRole("button", { name: /Search products or pages/ })).toBeInViewport();
  }
});
