import { expect, test } from "@playwright/test";

// Storefront shell smoke (#129 #131-#134): header, mega menu, mobile menu, bottom bar, footer.
// Runs against E2E_BASE_URL. With E2E_MOCK=1 the storefront talks to e2e/mock/store-api.ts and
// the data-dependent checks (categories, business settings) run too.
test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");
const mock = !!process.env.E2E_MOCK;

test.describe("desktop", () => {
  test.skip(({ isMobile }) => isMobile, "desktop only");

  test("header: search, cart, language switch", async ({ page }) => {
    await page.goto("/");
    const search = page.getByRole("search").filter({ visible: true });
    // The field is a combobox since it opens the suggestions panel (issue 876).
    await expect(search.locator('input[name="q"]')).toBeVisible();
    await expect(search.locator('input[name="q"]')).toHaveRole("combobox");
    await expect(search).toHaveAttribute("action", "/search");
    // Account link (accountsLive, #736): /account, which sends a signed-out shopper to login.
    await expect(page.getByRole("link", { name: /^Account/ })).toHaveAttribute("href", "/account");
    await page.getByRole("link", { name: "বাংলা" }).first().click();
    await expect(page).toHaveURL(/\/bn$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  });

  test("mega menu: links in SSR HTML, opens on hover, Esc closes and returns focus", async ({
    page,
    request,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    const html = await (await request.get("/")).text();
    expect(html).toContain('href="/cctv-camera/ip-camera"');
    await page.goto("/");
    const item = page.locator("#category-nav li[data-menu]").first();
    const panel = item.locator("div").first();
    await expect(panel).toBeHidden();
    await item.hover();
    await expect(panel).toBeVisible();
    await item.getByRole("link").first().focus();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(item.getByRole("link").first()).toBeFocused();
  });

  test("mega menu (#878): grouped columns, counts, promo tile, scrim, click/Enter and /bn", async ({
    page,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    await page.goto("/");
    const nav = page.locator("#category-nav");
    const item = nav.locator("li[data-menu][data-has-panel]").first();
    const trigger = item.locator("a[data-mega-trigger]");
    const panel = item.locator("[data-mega-panel]");
    const scrim = page.locator("[data-mega-scrim]");

    // Disclosure semantics: aria-expanded + aria-controls only (no aria-haspopup on plain links).
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toHaveAttribute("aria-controls", "category-nav-panel-cctv-camera");
    expect(await trigger.getAttribute("aria-haspopup")).toBeNull();

    // Opens on click (without navigating away), shows grouped columns, counts, promo tile & scrim.
    await expect(scrim).toBeHidden();
    await trigger.click();
    await expect(page).toHaveURL(/\/$/);
    await expect(panel).toBeVisible();
    await expect(scrim).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(panel.locator("[data-mega-column]")).toHaveCount(4);
    await expect(panel.getByText("Top brands")).toBeVisible();
    await expect(panel.getByRole("link", { name: /IP Camera/ })).toContainText("30");
    await expect(panel.locator("[data-mega-footer]")).toContainText("30 products across 5 brands");
    await expect(panel.locator("[data-mega-footer] a svg")).toBeVisible();

    // Unconditional promo tile check: configured category renders the 230x174 tile and its link.
    const promo = panel.locator("[data-mega-promo]");
    await expect(promo).toBeVisible();
    const box = await promo.boundingBox();
    expect(Math.round(box!.width)).toBe(230);
    expect(Math.round(box!.height)).toBeGreaterThanOrEqual(174);
    await expect(promo.getByRole("link")).toHaveAttribute("href", "/cctv-camera/wifi-camera");

    // Clicking the scrim closes the panel.
    await scrim.click({ position: { x: 40, y: 760 } });
    await expect(panel).toBeHidden();
    await expect(scrim).toBeHidden();

    // Category without a promo config (Network) opens with no promo tile.
    const noPromoItem = nav.locator('li[data-menu][data-has-panel]:has(> a[href="/network"])');
    await noPromoItem.locator("a[data-mega-trigger]").click();
    const noPromoPanel = noPromoItem.locator("[data-mega-panel]");
    await expect(noPromoPanel).toBeVisible();
    await expect(noPromoPanel.locator("[data-mega-promo]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(noPromoPanel).toBeHidden();

    // Opens on Enter; Tab enters panel; focusing the next trigger closes it (no keyboard trap).
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Tab");
    const inPanel = await panel.evaluate((el) => el.contains(document.activeElement));
    expect(inPanel).toBe(true);
    await nav.locator("li[data-menu] a[data-mega-trigger]").nth(1).focus();
    await expect(panel).toBeHidden();

    // Esc closes an open panel and returns focus to its trigger.
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();

    // /bn renders localized headings and summary without horizontal overflow.
    await page.goto("/bn");
    const bnItem = page.locator("#category-nav li[data-menu][data-has-panel]").first();
    await bnItem.locator("a[data-mega-trigger]").click();
    const bnPanel = bnItem.locator("[data-mega-panel]");
    await expect(bnPanel).toBeVisible();
    await expect(bnPanel.getByText("জনপ্রিয় ব্র্যান্ড")).toBeVisible();
    await expect(bnPanel.locator("[data-mega-footer]")).toContainText("5টি ব্র্যান্ডের 30টি পণ্য");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });

  test("sticky main bar does not shift layout on scroll", async ({ page }) => {
    await page.goto("/");
    const bar = page.locator("header .sticky");
    await page.mouse.wheel(0, 800);
    await expect(bar).toBeInViewport();
  });
});

test.describe("mobile", () => {
  test.skip(({ isMobile }) => !isMobile, "mobile only");

  test("menu drawer opens, traps focus in a modal dialog and closes on Esc", async ({ page }) => {
    await page.goto("/");
    const opener = page.locator("header").getByRole("button", { name: "Menu" });
    await opener.click();
    const dialog = page.locator("dialog#mobile-menu");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("navigation", { name: "Product categories" })).toBeVisible();
    // M02 (issue 893): the logo beside the close button; no phone number pinned at the bottom.
    await expect(dialog.locator("form").getByRole("img")).toBeVisible();
    await expect(dialog.locator('a[href^="tel:"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(page.locator("[data-mega-scrim]")).toBeHidden();
  });

  test("bottom bar marks the page shown (issue 893)", async ({ page }) => {
    const bar = page.getByRole("navigation", { name: "Menu" }).last();
    await page.goto("/");
    await expect(bar.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await expect(bar.locator('[aria-current="page"]')).toHaveCount(1);
    await page.goto("/cart");
    await expect(bar.getByRole("link", { name: /^Cart/ })).toHaveAttribute("aria-current", "page");
    await expect(bar.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  test("bottom bar is fixed and does not cover the footer", async ({ page }) => {
    await page.goto("/");
    const bar = page.getByRole("navigation", { name: "Menu" }).last();
    await expect(bar).toBeVisible();
    await page.keyboard.press("End");
    const footer = page.locator("footer");
    const [f, b] = [await footer.boundingBox(), await bar.boundingBox()];
    const scrollH = await page.evaluate(() => document.documentElement.scrollHeight);
    // body padding keeps the footer above the bar (2 px for sub-pixel layout)
    expect((f?.y ?? 0) + (f?.height ?? 0)).toBeLessThanOrEqual(scrollH - (b?.height ?? 0) + 2);
  });
});

test("icons: SVG, 48 px PNG (/favicon.ico) and apple-touch icon are linked and served", async ({
  page,
  request,
}) => {
  await page.goto("/");
  for (const sel of [
    'link[rel="icon"][type="image/svg+xml"]',
    'link[rel="icon"][sizes="48x48"]',
    'link[rel="apple-touch-icon"]',
  ]) {
    const href = await page.locator(sel).getAttribute("href");
    const res = await request.get(href!);
    expect(res.status(), sel).toBe(200);
  }
  const ico = await request.get("/favicon.ico");
  expect(ico.headers()["content-type"]).toBe("image/png");
});

test("footer: business details come from settings; empty legal ids are hidden", async ({
  page,
}) => {
  test.skip(!mock, "needs settings (E2E_MOCK=1)");
  await page.goto("/");
  const footer = page.locator("footer");
  await expect(footer.getByText("01700-000000")).toBeVisible();
  await expect(footer.getByText("TRAD/0000")).toBeVisible();
  await expect(footer.getByText("BIN (VAT)")).toHaveCount(0);
  // Payment marks (issue 885): the online methods from settings, then cash on delivery and showroom.
  const marks = footer.getByText("We accept").locator("xpath=following-sibling::ul[1]");
  await expect(marks.getByRole("listitem")).toHaveText([
    "bKash",
    "Nagad",
    "VISA",
    "Mastercard",
    "CODCash on Delivery",
    "Pay at showroom",
  ]);
  await expect(footer.getByText("Card & EMI payments secured by SSLCOMMERZ")).toBeVisible();
  // Social links are round buttons named after the network (Figma 3:219).
  await expect(
    footer.getByRole("list", { name: "Follow us" }).getByRole("link", { name: "Facebook" }),
  ).toHaveAttribute("href", "https://facebook.example.com/sample");
});

test("tablet header (TT-01, issue 894): dark bar with inline search, category row, no bottom bar", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "sets its own tablet viewport");
  await page.setViewportSize({ width: 834, height: 1194 });
  await page.goto("/");
  const header = page.locator("header").filter({ visible: true });
  await expect(header).toHaveCount(1);
  const search = header.getByRole("search");
  // Inline: the search sits in the first row, beside the logo.
  expect((await search.boundingBox())!.y).toBeLessThan(40);
  await expect(header.getByRole("navigation", { name: "Product categories" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Menu" })).toBeHidden();
  expect(await page.evaluate(() => getComputedStyle(document.body).paddingBottom)).toBe("0px");
});
