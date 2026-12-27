import { expect, test } from "@playwright/test";
import { axeViolations, clientHome, hasFilterPage } from "./helpers.ts";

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

  test("language switch does not loop prefetches on /bn sub-category or control (issue 968)", async ({
    page,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    test.setTimeout(45_000);
    for (const c of [
      { path: "/bn/cctv-camera/ip-camera", target: "/cctv-camera/ip-camera" },
      { path: "/cctv-camera/ip-camera", target: "/bn/cctv-camera/ip-camera" },
      { path: "/bn/cctv-camera", target: "/cctv-camera" },
    ]) {
      const hits: { seg: string | null }[] = [];
      const onRequest = (req: { url(): string; headers(): Record<string, string> }) => {
        if (new URL(req.url()).pathname === c.target) {
          hits.push({ seg: req.headers()["next-router-segment-prefetch"] ?? null });
        }
      };
      page.on("request", onRequest);
      await page.goto(c.path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForTimeout(5000);
      page.off("request", onRequest);
      // One Next.js prefetch is at most 1 /_tree + 1 metadata request (never a 400+ req/5s loop).
      const nonTree = hits.filter((h) => h.seg !== "/_tree");
      expect(nonTree.length, `${c.path} -> ${c.target} non-tree prefetches`).toBeLessThanOrEqual(1);
      expect(hits.length, `${c.path} -> ${c.target} total prefetches`).toBeLessThanOrEqual(2);
    }
  });

  test("language switch navigates both ways on sub-category and brand landing without looping (issue 968)", async ({
    page,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    test.setTimeout(30_000);
    // Also verify no prefetch loop on a 2-segment /bn brand landing page.
    const hits: { seg: string | null }[] = [];
    const onRequest = (req: { url(): string; headers(): Record<string, string> }) => {
      if (new URL(req.url()).pathname === "/cctv-camera/dahua") {
        hits.push({ seg: req.headers()["next-router-segment-prefetch"] ?? null });
      }
    };
    page.on("request", onRequest);
    await page.goto("/bn/cctv-camera/dahua");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForTimeout(5000);
    page.off("request", onRequest);
    expect(hits.filter((h) => h.seg !== "/_tree").length).toBeLessThanOrEqual(1);
    expect(hits.length).toBeLessThanOrEqual(2);

    const enLink = () => page.getByRole("link", { name: "EN (English)" }).filter({ visible: true });
    const bnLink = () => page.getByRole("link", { name: "বাং (বাংলা)" }).filter({ visible: true });

    // Brand landing page: /bn -> EN -> /bn.
    await enLink().first().click();
    await expect(page).toHaveURL(/\/cctv-camera\/dahua$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await bnLink().first().click();
    await expect(page).toHaveURL(/\/bn\/cctv-camera\/dahua$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "bn");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // Nested sub-category: /bn -> EN -> /bn.
    await page.goto("/bn/cctv-camera/ip-camera");
    await expect(page.locator("html")).toHaveAttribute("lang", "bn");
    await enLink().first().click();
    await expect(page).toHaveURL(/\/cctv-camera\/ip-camera$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await bnLink().first().click();
    await expect(page).toHaveURL(/\/bn\/cctv-camera\/ip-camera$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "bn");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("mega menu: links in SSR HTML; hover opens one panel at a time and leaving closes", async ({
    page,
    request,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    // The sub-categories (phone menu), the category page itself (the panel's "Show all") and the
    // brand landing pages (the panel's Top brands column) are links in the served HTML. The other
    // columns load on demand from a cached route (issue 1455), so pages stop carrying them twice
    // (HTML and RSC payload).
    const html = await (await request.get("/")).text();
    expect(html).toContain('href="/cctv-camera/ip-camera"');
    expect(html).toContain('href="/cctv-camera"');
    const brandLanding = /href="(\/cctv-camera\/[a-z0-9-]+)"/.exec(
      html.slice(html.indexOf('id="category-nav-panel-cctv-camera"')),
    )?.[1];
    expect(brandLanding, "a brand landing link in the CCTV panel's HTML").toBeTruthy();
    const panelHtml = /id="category-nav-panel-cctv-camera".*?data-mega-footer/s.exec(html)![0];
    expect(panelHtml.match(/data-mega-column/g)).toHaveLength(1);
    expect(panelHtml).not.toContain("?sort=");
    const columns = await request.get("/api/mega-menu/en");
    expect(columns.ok()).toBe(true);
    const body = JSON.stringify(await columns.json());
    expect(body).toContain('"href":"/cctv-camera/ip-camera"');
    expect(body).toContain("?sort=");
    expect(body).not.toContain(`"href":"${brandLanding}"`);
    await page.goto("/");
    const items = page.locator("#category-nav li[data-has-panel]");
    const first = items.nth(0).locator("[data-mega-panel]");
    const second = items.nth(1).locator("[data-mega-panel]");
    await expect(page.locator("#category-nav")).toHaveAttribute("data-enhanced", "");
    await expect(first).toBeHidden();
    await items.nth(0).locator("[data-mega-trigger]").hover();
    await expect(first).toBeVisible();
    await expect(first.locator("[data-mega-column]").first()).toBeVisible();
    await items.nth(1).locator("[data-mega-trigger]").hover();
    await expect(second).toBeVisible();
    await expect(first).toBeHidden();
    await expect(page.locator('#category-nav [aria-expanded="true"]')).toHaveCount(1);
    // The pointer may cross from the trigger into the panel without closing it.
    await second.locator("a").first().hover();
    await expect(second).toBeVisible();
    await page.mouse.move(720, 860);
    await expect(second).toBeHidden();
    await expect(page.locator("[data-mega-scrim]")).toBeHidden();
  });

  test("mega menu keyboard (issue 878): a button that Enter and Space toggle, Tab into the panel, Esc back", async ({
    page,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    await page.goto("/");
    const nav = page.locator("#category-nav");
    await expect(nav).toHaveAttribute("data-enhanced", "");
    const item = nav.locator("li[data-has-panel]").first();
    const trigger = item.locator("[data-mega-trigger]");
    const panel = item.locator("[data-mega-panel]");

    // Disclosure pattern: a real button with aria-expanded and aria-controls, no aria-haspopup.
    expect(await trigger.evaluate((el) => el.tagName)).toBe("BUTTON");
    await expect(trigger).toHaveAttribute("type", "button");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toHaveAttribute("aria-controls", "category-nav-panel-cctv-camera");
    expect(await trigger.getAttribute("aria-haspopup")).toBeNull();
    expect(await trigger.getAttribute("href")).toBeNull();

    // Tab reaches the trigger from the control before it; focus alone opens nothing.
    await page.locator("header").getByRole("link", { name: /^Cart/ }).focus();
    await page.keyboard.press("Tab");
    await expect(trigger).toBeFocused();
    await expect(panel).toBeHidden();
    // The focus ring is the outline token, drawn inside the item (nothing clips it).
    const ring = await trigger.evaluate((el) => {
      const cs = getComputedStyle(el);
      return [cs.outlineStyle, cs.outlineWidth, cs.outlineOffset];
    });
    expect(ring).toEqual(["solid", "2px", "-2px"]);

    // Enter opens without leaving the page; the panel is a group named by its trigger.
    await page.keyboard.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(panel).toHaveRole("group");
    await expect(panel).toHaveAccessibleName("CCTV Camera");

    // Tab moves into the panel in DOM order: its first link.
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("link").first()).toBeFocused();
    await expect(panel).toBeVisible();

    // Esc closes and returns focus to the trigger.
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();

    // Space toggles too.
    await page.keyboard.press("Space");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Space");
    await expect(panel).toBeHidden();

    // Focus leaving the item closes it (Shift+Tab back to the cart): no trap, nothing left open.
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Shift+Tab");
    await expect(panel).toBeHidden();
    await expect(nav.locator('[aria-expanded="true"]')).toHaveCount(0);
  });

  test("mega menu while its columns load (issue 1455): the latest click or ↓ wins; Esc and focus leaving cancel", async ({
    page,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    // Hold the columns until released: each step below happens while they are still loading.
    let release = () => {};
    await page.route("**/api/mega-menu/**", async (route) => {
      await new Promise<void>((resolve) => (release = resolve));
      await route.continue();
    });
    const gate = () => new Promise<void>((resolve) => setTimeout(resolve, 300));
    await page.goto("/");
    const nav = page.locator("#category-nav");
    await expect(nav).toHaveAttribute("data-enhanced", "");
    const item = nav.locator("li[data-has-panel]").first();
    const trigger = item.locator("[data-mega-trigger]");
    const panel = item.locator("[data-mega-panel]");

    // Esc before the columns are in: nothing opens once they arrive.
    await trigger.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    // Focus leaving the item before they are in: nothing opens either.
    await nav.locator("[data-mega-trigger]").nth(1).focus();
    await page.keyboard.press("Enter");
    await page.locator("#search-desktop").focus();
    await gate();
    release();
    await gate();
    await expect(page.locator('#category-nav [aria-expanded="true"]')).toHaveCount(0);
    await expect(panel).toBeHidden();

    // A hover starts the open, ↓ on the trigger takes over: pinned, focus on the first link.
    await page.reload();
    await expect(nav).toHaveAttribute("data-enhanced", "");
    await trigger.hover();
    await gate();
    await trigger.focus();
    await page.keyboard.press("ArrowDown");
    release();
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("link").first()).toBeFocused();
    // Pinned: the pointer leaving does not close it.
    await page.mouse.move(720, 860);
    await gate();
    await expect(panel).toBeVisible();
  });

  test("mega menu arrows (issue 1277): left/right wrap, down enters the panel, up/down walk links, Home/End, Esc back", async ({
    page,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    await page.goto("/");
    const nav = page.locator("#category-nav");
    await expect(nav).toHaveAttribute("data-enhanced", "");
    const heads = nav.locator("li[data-menu] > :is(button, a)");
    const count = await heads.count();
    expect(count).toBeGreaterThan(2);
    const first = nav.locator("[data-mega-trigger]").first();
    await first.focus();

    await page.keyboard.press("ArrowRight");
    await expect(heads.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(heads.nth(0)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(heads.nth(count - 1)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(heads.nth(0)).toBeFocused();
    await page.keyboard.press("End");
    await expect(heads.nth(count - 1)).toBeFocused();
    await page.keyboard.press("Home");
    await expect(heads.nth(0)).toBeFocused();

    const item = nav.locator("li[data-has-panel]").first();
    const panel = item.locator("[data-mega-panel]");
    const links = panel.getByRole("link");
    await page.keyboard.press("ArrowDown");
    await expect(first).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await expect(links.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(links.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(links.first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(first).toBeFocused();
  });

  test("mega menu counts and brand links (issue 878): names read '<label>, N products'; brand links resolve", async ({
    page,
    request,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    await page.goto("/");
    const nav = page.locator("#category-nav");
    await expect(nav).toHaveAttribute("data-enhanced", "");
    const item = nav.locator("li[data-has-panel]").first();
    await item.locator("[data-mega-trigger]").click();
    const panel = item.locator("[data-mega-panel]");
    await expect(panel).toBeVisible();

    // Every link with a count: the bare number is hidden from the name, which reads
    // "<label>, N products". The words are a visually hidden span, and a browser may put a space
    // between two boxes of text ("IP Camera , 30 products"): the same to a screen reader.
    const counted = panel.locator("a:has([data-mega-count])");
    const n = await counted.count();
    expect(n).toBeGreaterThan(1);
    for (let i = 0; i < n; i++) {
      const link = counted.nth(i);
      const label = (await link.locator("span").first().innerText()).trim();
      const count = (await link.locator("[data-mega-count]").innerText()).trim();
      await expect(link.locator("[data-mega-count]")).toHaveAttribute("aria-hidden", "true");
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      await expect(link).toHaveAccessibleName(new RegExp(`^${escaped} ${count} products$`));
    }
    await expect(panel.getByRole("link", { name: /^IP Camera 30 products$/ })).toBeVisible();
    // axe with the panel open: names, roles and label-in-name of everything in it.
    expect(await axeViolations(page)).toEqual([]);

    // Figma density (252:44873): 14/20 links 30 px apart, the count 6 px after its label.
    const m = await panel
      .locator("[data-mega-column]")
      .nth(1)
      .evaluate((col) => {
        const [a, b] = [...col.querySelectorAll("a")].map((el) => el.getBoundingClientRect());
        const label = col.querySelector("a span")!.getBoundingClientRect();
        const count = col.querySelector("[data-mega-count]")!.getBoundingClientRect();
        return { pitch: b!.top - a!.top, gap: Math.round(count.left - label.right) };
      });
    expect(m).toEqual({ pitch: 30, gap: 6 });

    // Brand links: the category's curated brand page where the client has one, else the brand
    // page. Both kinds are pages that answer.
    const brands = panel.locator("[data-mega-column]", { hasText: "Top brands" });
    await expect(brands.getByRole("link", { name: /^Dahua/ })).toHaveAttribute(
      "href",
      hasFilterPage("cctv-camera", "dahua") ? "/cctv-camera/dahua" : "/brand/dahua",
    );
    await expect(brands.getByRole("link", { name: /^EZVIZ/ })).toHaveAttribute(
      "href",
      "/brand/ezviz",
    );
    for (const a of await brands.getByRole("link").all()) {
      const path = (await a.getAttribute("href"))!;
      expect(path).toMatch(/^\/(cctv-camera|brand)\/[a-z0-9-]+$/);
      expect((await request.get(path)).status(), path).toBe(200);
    }
  });

  test("mega menu (issue 878): grouped columns, counts, promo tile, scrim, click/Enter and /bn", async ({
    page,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    await page.goto("/");
    const nav = page.locator("#category-nav");
    await expect(nav).toHaveAttribute("data-enhanced", "");
    const item = nav.locator("li[data-menu][data-has-panel]").first();
    const trigger = item.locator("[data-mega-trigger]");
    const panel = item.locator("[data-mega-panel]");
    const scrim = page.locator("[data-mega-scrim]");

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
    // The category page is the footer's "Show all" link.
    await expect(
      panel.locator("[data-mega-footer]").getByRole("link", { name: "Show all CCTV Camera" }),
    ).toHaveAttribute("href", "/cctv-camera");

    // Promo tile: a client whose `home.menuPromos` names a category of this menu gets the
    // 230x174 tile and its link; a client without one gets no tile.
    const promo = panel.locator("[data-mega-promo]");
    if (clientHome().menuPromos?.some((p) => p.category === "wifi-camera")) {
      await expect(promo).toBeVisible();
      const box = await promo.boundingBox();
      expect(Math.round(box!.width)).toBe(230);
      expect(Math.round(box!.height)).toBeGreaterThanOrEqual(174);
      await expect(promo.getByRole("link")).toHaveAttribute("href", "/cctv-camera/wifi-camera");
    } else {
      await expect(promo).toHaveCount(0);
    }

    // A second click on the trigger closes it again.
    await trigger.click();
    await expect(panel).toBeHidden();
    await trigger.click();
    await expect(panel).toBeVisible();

    // Clicking the scrim closes the panel.
    await scrim.click({ position: { x: 40, y: 760 } });
    await expect(panel).toBeHidden();
    await expect(scrim).toBeHidden();

    // Category without a promo config (Network) opens with no promo tile.
    const noPromoItem = nav.locator("li[data-has-panel]:has(> #category-nav-trigger-network)");
    await noPromoItem.locator("[data-mega-trigger]").click();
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
    await nav.locator("li[data-menu] [data-mega-trigger]").nth(1).focus();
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
    await expect(page.locator("#category-nav")).toHaveAttribute("data-enhanced", "");
    const bnItem = page.locator("#category-nav li[data-menu][data-has-panel]").first();
    await bnItem.locator("[data-mega-trigger]").click();
    const bnPanel = bnItem.locator("[data-mega-panel]");
    await expect(bnPanel).toBeVisible();
    await expect(bnPanel.getByText("জনপ্রিয় ব্র্যান্ড")).toBeVisible();
    await expect(bnPanel.locator("[data-mega-footer]")).toContainText("5টি ব্র্যান্ডের 30টি পণ্য");
    await expect(bnPanel.getByRole("link", { name: /^IP Camera 30টি পণ্য$/ })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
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
  // Payment marks (issue 885): the marks of the gateways switched on (bKash and SSLCOMMERZ in
  // the mock, issue 945), then cash on delivery and showroom.
  const marks = footer.getByText("We accept").locator("xpath=following-sibling::ul[1]");
  await expect(marks.getByRole("listitem")).toHaveText([
    "bKash",
    "VISA",
    "Mastercard",
    "AMEX",
    "CODCash on Delivery",
    "Pay at showroom",
  ]);
  // The gateway name is the one in settings; the shop offers no EMI, so the line never says so.
  await expect(footer.getByText(/payments secured by/)).toHaveText(
    "Card payments secured by SSLCOMMERZ",
  );
  // Social links are round buttons named after the network (Figma 3:219).
  await expect(
    footer.getByRole("list", { name: "Follow us" }).getByRole("link", { name: "Facebook" }),
  ).toHaveAttribute("href", "https://facebook.example.com/sample");
});

// About paragraph (issue 945, Figma 3:204): the shop's own text from settings. The mock shop wrote
// it in English only, so /bn keeps the Bangla tagline and never shows the English text.
test("footer about: the shop's text where written, else that language's tagline", async ({
  page,
}) => {
  test.skip(!mock, "needs settings (E2E_MOCK=1)");
  const about = "Sample Store sells CCTV cameras and delivers them across Dhaka.";
  await page.goto("/");
  await expect(page.locator("footer").getByText(about)).toBeVisible();
  await expect(page.locator("footer").getByText("CCTV & security solutions")).toHaveCount(0);

  await page.goto("/bn");
  await expect(page.locator("footer").getByText("সিসিটিভি ও নিরাপত্তা সমাধান")).toBeVisible();
  await expect(page.locator("footer").getByText(about)).toHaveCount(0);
});

// Owner bug, 5 Dec: one row per day with the times far to the right. Days with the same hours
// are one row, and each time sits right after its day.
for (const [locale, heading, rows] of [
  ["en", "Opening hours", ["Sat–Thu", "10:00 AM – 8:00 PM", "Fri", "Closed"]],
  ["bn", "খোলার সময়", ["শনি–বৃহস্পতি", "10:00 AM – 8:00 PM", "শুক্র", "বন্ধ"]],
] as const) {
  test(`footer opening hours (${locale}): day ranges in compact rows`, async ({ page }) => {
    test.skip(!mock, "needs settings (E2E_MOCK=1)");
    await page.goto(locale === "en" ? "/" : "/bn");
    const hours = page
      .locator("footer")
      .getByRole("heading", { name: heading })
      .locator("xpath=following-sibling::dl[1]");
    await expect(hours.locator("dt, dd")).toHaveText([...rows]);
    const boxes = await hours
      .locator("dt, dd")
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    const [day, time, day2, time2] = boxes as { left: number; right: number; top: number }[];
    // The time starts 12 px after the longest day label, on the same line; rows share columns.
    expect(time!.left - day!.right).toBe(12);
    expect(time!.top).toBe(day!.top);
    expect(time2!.left).toBe(time!.left);
    expect(day2!.left).toBe(day!.left);
  });
}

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

// Owner bug, 5 Dec (Figma Bottom Bar 3:273): legal block left, payment block right, 132 px tall.
test("footer bottom bar: legal ids in one dotted row, 60x34 marks, secured line", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock, "needs settings (E2E_MOCK=1)");
  test.skip(isMobile, "desktop bar; phones stack the two blocks");
  await page.goto("/");
  const bar = page.locator("footer > div").last();
  expect((await bar.boundingBox())!.height).toBe(132);
  const legal = bar.getByRole("definition");
  await expect(legal).toHaveText(["TRAD/0000", "000000000000", "DBID-0000"]);
  // One row, each id 24 px after the one before (a middle dot with 10 px either side).
  const ids = await bar
    .locator("dl > div")
    .evaluateAll((els) =>
      els.map((e) =>
        [e.querySelector("dt")!, e.querySelector("dd")!].map((x) =>
          x.getBoundingClientRect().toJSON(),
        ),
      ),
    );
  for (const [i, [dt, dd]] of ids.entries()) {
    expect(dt.top).toBe(ids[0]![0].top);
    if (i) expect(Math.round(dt.left - ids[i - 1]![1].right)).toBe(24);
    expect(dd.left).toBeGreaterThan(dt.left);
  }
  expect(
    await bar
      .locator("dl > div")
      .nth(1)
      .evaluate((e) => getComputedStyle(e, "::before").content),
  ).toBe('"·"');
  // The first id starts at the copyright line's left edge: its own dot is clipped away.
  const copyright = await bar.getByText(/All rights reserved/).boundingBox();
  expect(ids[0]![0].left).toBe(copyright!.x);
  // Payment marks: 34 px tall on one row, right-aligned with "We accept" and the secured line.
  const marks = bar.getByText("We accept").locator("xpath=following-sibling::ul[1]/li");
  const boxes = await marks.evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().toJSON()),
  );
  expect(boxes.every((b) => b.height === 34 && b.top === boxes[0].top)).toBe(true);
  // Mastercard is its two discs in a 52 px mark (3:285), named for screen readers.
  const mastercard = await marks.filter({ hasText: "Mastercard" }).boundingBox();
  expect(mastercard!.width).toBe(52);
  const secured = await bar.getByText("Card payments secured by SSLCOMMERZ").boundingBox();
  const accept = await bar.getByText("We accept").boundingBox();
  const right = boxes.at(-1).right;
  expect(Math.round(secured!.x + secured!.width)).toBe(Math.round(right));
  expect(Math.round(accept!.x + accept!.width)).toBe(Math.round(right));
  expect(copyright!.x + copyright!.width).toBeLessThan(boxes[0].left);

  await page.goto("/bn");
  await expect(page.locator("footer").getByText(/দ্বারা সুরক্ষিত/)).toHaveText(
    "কার্ড পেমেন্ট SSLCOMMERZ দ্বারা সুরক্ষিত",
  );
});
