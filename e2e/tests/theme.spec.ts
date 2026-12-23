import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Browser } from "@playwright/test";
import {
  addFromProductPage,
  axeViolations,
  clientHome,
  inCatalogue,
  palettes,
  publishTheme as publish,
  typeArea,
} from "./helpers.ts";

// Theme & Layout (issue 353): what the shop publishes in admin shows on the storefront, and with
// nothing published the shop looks as it was built. The theme is one setting for the whole shop,
// so this file runs alone, after every other test (the "theme" project in playwright.config.ts).
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET || !process.env.CLIENT,
  "needs E2E_BASE_URL, E2E_MOCK=1, REVALIDATE_SECRET and CLIENT",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";

const preset = (patch: object = {}) => ({
  palette: palettes()[0],
  hero: "a",
  flags: { installation: true, shopper_dark_mode: false },
  ...patch,
});

const html = async (request: APIRequestContext, path = "/") => (await request.get(path)).text();

/** The bodies of the scripts `path` loads (a fresh browser: nothing cached). */
async function loadedScripts(browser: Browser, baseURL: string | undefined, path = "/") {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const bodies: Promise<string>[] = [];
  page.on("response", (r) => {
    if (r.request().resourceType() === "script") bodies.push(r.text().catch(() => ""));
  });
  await page.goto(path, { waitUntil: "networkidle" });
  const all = await Promise.all(bodies);
  await context.close();
  return all;
}

/** Whether any script `path` loads contains `text` (a fresh browser: nothing cached). */
async function scriptsContain(
  browser: Browser,
  baseURL: string | undefined,
  text: string,
  path = "/",
) {
  return (await loadedScripts(browser, baseURL, path)).some((b) => b.includes(text));
}

/**
 * Issue 359: every page carries exactly one palette, inline in the theme style; no stylesheet has
 * palette colours. Checks that the style holds only `palette`, and nothing else Theme & Layout
 * adds (a heading font), so this is the look of that palette and no more.
 */
function expectOnlyPalette(page: string, palette: string) {
  const style = /<style[^>]*data-href="tn-theme"[^>]*>(.*?)<\/style>/s.exec(page)?.[1] ?? "";
  expect(new Set(style.match(/\[data-theme="[^"]+"\]/g))).toEqual(
    new Set([`[data-theme="${palette}"]`]),
  );
  expect(style).not.toContain(":where(h1,h2,h3)");
}

test.afterAll(async ({ request }) => {
  await publish(request, null);
});

test("nothing published, or the defaults published: the built look, its palette only", async ({
  request,
  page,
}) => {
  const built = `<html lang="en" data-theme="${palettes()[0]}" data-appearance="light">`;
  // The first publish of the defaults changes nothing: same <html>, the default palette, no script.
  for (const theme of [null, preset()]) {
    await publish(request, theme);
    const page = await html(request);
    expect(page).toContain(built);
    expectOnlyPalette(page, palettes()[0]!);
    expect(page).not.toContain("tn_appearance");
  }
  // The last-resort error page's stylesheet: the default palette, and no page names it.
  const sheet = await request.get("/palette.css");
  expect(sheet.headers()["content-type"]).toContain("text/css");
  expectOnlyPalette(`<style data-href="tn-theme">${await sheet.text()}</style>`, palettes()[0]!);
  expect(await html(request)).not.toContain("palette.css");

  await page.goto("/");
  await expect(page.getByRole("switch")).toHaveCount(0);
});

// Issue 855: what holds for the default and one other palette holds for every palette the client
// has. Each one published in turn: every page inlines that palette and no other, no stylesheet has
// palette colours, and the browser bar, the manifest and the share image use its colours.
test("every palette: the page carries only that palette, and the brand images follow it", async ({
  request,
  page,
}) => {
  const built = JSON.parse(
    readFileSync(new URL("../../packages/tokens/dist/tokens.json", import.meta.url), "utf8"),
  ) as { themes: { id: string; colors: { light: Record<string, string> } }[] };
  const light = (id: string) => built.themes.find((t) => t.id === id)!.colors.light;
  const sheets = new Set<string>();
  for (const palette of palettes()) {
    await publish(request, preset({ palette }));
    for (const path of [
      "/",
      "/cctv-camera/ip-camera",
      "/hikvision-ipc2102-4mp",
      "/cart",
      "/account/login",
      "/bn",
    ]) {
      const body = await html(request, path);
      expect(body, `${palette} ${path}`).toContain(`data-theme="${palette}"`);
      expectOnlyPalette(body, palette);
      for (const href of body.match(/\/_next\/static\/[\w/.-]+?\.css/g) ?? []) sheets.add(href);
    }
    const home = await html(request);
    // Its dark mode comes with it (and no other palette's: expectOnlyPalette).
    expect(home, `${palette} dark`).toContain(`[data-theme="${palette}"][data-appearance="dark"]`);
    const brand = light(palette)["brand-primary"]!;
    expect(home).toMatch(new RegExp(`<meta name="theme-color"[^>]*content="${brand}"`, "i"));
    const manifest = await (await request.get("/manifest.webmanifest")).json();
    expect([palette, manifest.theme_color, manifest.background_color]).toEqual([
      palette,
      brand,
      light(palette)["surface-page"],
    ]);
    // The share image (issue 357) is drawn on the palette's brand-primary-dark. It is cached on
    // the theme tag, so the first request after a publish may still get the old one.
    const og = new URL(/<meta property="og:image" content="([^"]+)"/.exec(home)![1]!).pathname;
    await page.goto("/");
    await expect
      .poll(
        () =>
          page.evaluate(async (url) => {
            const image = await createImageBitmap(await (await fetch(url)).blob());
            const canvas = new OffscreenCanvas(1, 1);
            const context = canvas.getContext("2d")!;
            context.drawImage(image, -4, -4);
            const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
            return `#${[r, g, b].map((v) => v!.toString(16).padStart(2, "0")).join("")}`;
          }, og),
        { message: `${palette} share image` },
      )
      .toBe(light(palette)["brand-primary-dark"]!.toLowerCase());
  }
  expect(sheets.size).toBeGreaterThan(0);
  for (const href of sheets) {
    const css = await (await request.get(href)).text();
    expect([href, /\[data-theme=|--tn-brand-primary:/.test(css)]).toEqual([href, false]);
  }
  await publish(request, preset());
});

test("another palette: there on first paint, and it is the only one the page downloads", async ({
  request,
  page,
}) => {
  const [, other] = palettes();
  await publish(request, preset({ palette: other }));

  // Server-rendered: the first bytes already carry the palette, so there is no flash.
  const first = await html(request);
  expect(first).toContain(`data-theme="${other}"`);
  // One palette in the page: the chosen one, inline. The stylesheets (the same files for every
  // palette, so no extra request) have no palette colours at all (issue 359 bundle check). Every
  // CSS file the page names counts: linked, preloaded, or in the page data for later.
  expectOnlyPalette(first, other!);
  const sheets = new Set(first.match(/\/_next\/static\/[\w/.-]+?\.css/g));
  expect(sheets.size).toBeGreaterThan(0);
  for (const href of sheets) {
    const css = await (await request.get(href!)).text();
    expect([href, /\[data-theme=|--tn-brand-primary:/.test(css)]).toEqual([href, false]);
  }

  // Colours follow the palette: a token the two palettes set differently (tokens build output;
  // they may share some, such as the header bar colour) has the chosen palette's value.
  const built = JSON.parse(
    readFileSync(new URL("../../packages/tokens/dist/tokens.json", import.meta.url), "utf8"),
  ) as { themes: { id: string; colors: { light: Record<string, string> } }[] };
  const light = (id: string) => built.themes.find((t) => t.id === id)!.colors.light;
  const token = Object.keys(light(other!)).find(
    (k) => light(other!)[k] !== light(palettes()[0]!)[k],
  )!;
  const value = () =>
    page.evaluate(
      (name) =>
        getComputedStyle(document.documentElement).getPropertyValue(name).trim().toLowerCase(),
      `--tn-${token}`,
    );
  await page.goto("/");
  expect(await value()).toBe(light(other!)[token]!.toLowerCase());
  // The browser bar and the installed app follow the published palette too (issue 1448).
  const brandColours = async (id: string) => {
    const brand = light(id)["brand-primary"]!;
    expect(await html(request)).toMatch(
      new RegExp(`<meta name="theme-color"[^>]*content="${brand}"`, "i"),
    );
    const manifest = await (await request.get("/manifest.webmanifest")).json();
    expect(manifest.theme_color).toBe(brand);
    expect(manifest.background_color).toBe(light(id)["surface-page"]);
  };
  await brandColours(other!);

  for (const path of [
    "/",
    "/cctv-camera/ip-camera?limit=60",
    "/hikvision-ipc2102-4mp",
    "/account/login",
    "/bn",
    "/bn/hikvision-ipc2102-4mp",
  ]) {
    await page.goto(path);
    expect([path, await axeViolations(page)]).toEqual([path, []]);
  }
  await page.goto("/checkout");
  await expect(page.locator("html")).toHaveAttribute("data-theme", other!);

  await publish(request, preset());
  await page.goto("/");
  expect(await value()).toBe(light(palettes()[0]!)[token]!.toLowerCase());
  await brandColours(palettes()[0]!);
});

// Issue 1454: a publish drops only the `theme` tag, served stale while it refreshes. The first
// request after it is answered at once from the old page (no render on the shopper's time), the
// next ones show the new look. Settings (delivery, payments) still expire at once:
// free-delivery-off.spec.ts sees a delivery change on the very first request.
test("a publish is served stale once, then the new look: no shopper waits for a render", async ({
  request,
}) => {
  const [built, other] = palettes();
  const paths = ["/", "/bn", "/hikvision-ipc2102-4mp"];
  for (const [from, to, theme] of [
    [built, other, preset({ palette: other })],
    [other, built, null],
  ] as const) {
    for (const path of paths) await html(request, path);
    await publish(request, theme, ["theme"]);
    for (const path of paths) {
      const first = await request.get(path);
      expect([path, first.headers()["x-nextjs-cache"]]).toEqual([path, "STALE"]);
      expect(await first.text()).toContain(`data-theme="${from}"`);
      await expect
        .poll(async () => (await html(request, path)).includes(`data-theme="${to}"`), {
          message: path,
        })
        .toBe(true);
    }
  }
});

test("a value the shop was not built with keeps the default look", async ({ request }) => {
  await publish(
    request,
    preset({
      palette: "no-such-palette",
      radius: "soft",
      heading_font: "roboto",
      header: "v3",
      home_layout: "d",
      login: "z",
    }),
  );
  const page = await html(request);
  expect(page).toContain(`data-theme="${palettes()[0]}"`);
  expectOnlyPalette(page, palettes()[0]!);
});

test("installation switched off: the shop stops mentioning installation", async ({
  request,
  page,
}) => {
  await page.goto("/");
  const strip = page.getByRole("region", { name: "Our service" });
  await expect(strip.getByText("Installation", { exact: true })).toBeVisible();
  await publish(request, preset({ flags: { installation: false, shopper_dark_mode: false } }));
  await page.goto("/");
  await expect(strip.getByRole("listitem").first()).toBeVisible();
  await expect(strip.getByText("Installation", { exact: true })).toHaveCount(0);
  await expect(strip.getByText("Free site survey", { exact: true })).toHaveCount(0);
});

test("shopper dark mode, when the shop allows it: follows the device, the switch is remembered", async ({
  request,
  page,
}) => {
  await publish(request, preset({ flags: { installation: true, shopper_dark_mode: true } }));
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-appearance", "system");
  const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  // The device prefers dark: the page is dark with no choice made.
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(dark).not.toBe(light);
  const toggle = page.getByRole("switch", { name: "Dark mode" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  // Keyboard: switch to light; the choice wins over the device and survives a reload.
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(root).toHaveAttribute("data-appearance", "light");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await expect(root).toHaveAttribute("data-appearance", "light");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(light);

  // Back to dark: no axe violations on the main page types, EN and বাংলা.
  await page.getByRole("switch", { name: "Dark mode" }).click();
  await expect(root).toHaveAttribute("data-appearance", "dark");
  for (const path of ["/", "/hikvision-ipc2102-4mp", "/cctv-camera/ip-camera", "/bn", "/cart"]) {
    await page.goto(path);
    await expect(root).toHaveAttribute("data-appearance", "dark");
    expect([path, await axeViolations(page)]).toEqual([path, []]);
  }
  // The checkout has no switch but keeps the choice.
  await page.goto("/checkout");
  await expect(root).toHaveAttribute("data-appearance", "dark");

  // Phones: the switch is in the menu.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/bn");
  await page.locator("header").getByRole("button", { name: "মেনু" }).click();
  const mobile = page.getByRole("dialog").getByRole("switch", { name: "ডার্ক মোড" });
  await expect(mobile).toHaveAttribute("aria-checked", "true");
  await mobile.click();
  await expect(root).toHaveAttribute("data-appearance", "light");
});

// Home hero versions (issue 138, Figma 246:14417). The texts are the client's own first slide and
// the message catalogue, so the tests hold for every client.
type L10n = { en: string; bn: string };
const read = (path: string) =>
  JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8"));
const firstSlide = () =>
  (
    read(`clients/${process.env.CLIENT}/client.json`) as {
      home: { heroSlides: { title: L10n; cta: L10n; artwork?: boolean }[] };
    }
  ).home.heroSlides[0]!;
const message = (locale: "en" | "bn", key: string) =>
  (read(`apps/storefront/messages/${locale}.json`) as { home: Record<string, string> }).home[key]!;

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 834, height: 1112 },
  { name: "mobile", width: 390, height: 844 },
];
const LOCALES = [
  { locale: "en", prefix: "" },
  { locale: "bn", prefix: "/bn" },
] as const;

test("hero: nothing published, hero A or an unknown version is today's hero A, unchanged", async ({
  request,
  page,
}) => {
  const hero = page.locator("main > section").first();
  // One tab per slide of client.json whose category the mock catalogue has.
  const slides = await inCatalogue(request, clientHome().heroSlides);
  const seen: string[] = [];
  for (const theme of [null, preset(), preset({ hero: "d" })]) {
    await publish(request, theme);
    await page.goto("/");
    await expect(hero.getByRole("tab")).toHaveCount(slides.length);
    await expect(hero.locator("form")).toHaveCount(0);
    seen.push(await hero.evaluate((el) => el.outerHTML));
  }
  expect(seen[1]).toBe(seen[0]);
  expect(seen[2]).toBe(seen[0]);
  await expect(page.getByRole("region", { name: message("en", "trust") })).toHaveCount(1);
});

test("hero B: the scene with the real search, shortcuts and the trust row", async ({
  request,
  page,
}) => {
  await publish(request, preset({ hero: "b" }));
  const slides = await inCatalogue(request, clientHome().heroSlides);
  const hero = page.locator("main > section").first();
  for (const vp of VIEWPORTS) {
    for (const { locale, prefix } of LOCALES) {
      const at = `${vp.name} ${locale}`;
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(prefix || "/");
      await expect(hero.getByRole("heading", { level: 1 }), at).toHaveText(
        firstSlide().title[locale],
      );
      // An artwork slide is one link named by its title (the words are in the image); otherwise
      // the slide's button.
      const linkName = firstSlide().artwork ? firstSlide().title[locale] : firstSlide().cta[locale];
      await expect(hero.getByRole("link", { name: linkName }).first(), at).toBeVisible();
      // Hero A's slide tabs are not in the page; the other slides are shortcut links.
      await expect(hero.getByRole("tab"), at).toHaveCount(0);
      await expect(
        hero.getByRole("navigation", { name: message(locale, "heroTabs") }).getByRole("link"),
        at,
      ).toHaveCount(slides.length - 1);
      // The trust row is the hero's: the page has it once.
      const trust = page.getByRole("region", { name: message(locale, "trust") });
      await expect(trust, at).toHaveCount(1);
      await expect(hero.getByRole("region").getByRole("listitem").first(), at).toBeVisible();
      expect([at, await axeViolations(page)]).toEqual([at, []]);

      // The header's search: suggestions while typing, Enter opens the results page.
      const field = hero.locator("input[type=search]:visible");
      await expect(field, at).toHaveCount(1);
      await field.click();
      await field.fill("camera");
      await expect(page.getByRole("listbox"), at).toBeVisible();
      await field.press("Enter");
      await expect(page, at).toHaveURL(new RegExp(`${prefix}/search\\?q=camera$`));
    }
  }
});

test("hero C: the story card with hero A's content and no Quick quote form", async ({
  request,
  page,
}) => {
  await publish(request, preset({ hero: "c" }));
  const banners = await inCatalogue(request, clientHome().heroBanners);
  const hero = page.locator("main > section").first();
  for (const vp of VIEWPORTS) {
    for (const { locale, prefix } of LOCALES) {
      const at = `${vp.name} ${locale}`;
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(prefix || "/");
      await expect(hero.getByRole("heading", { level: 1 }), at).toHaveText(
        firstSlide().title[locale],
      );
      // An artwork slide is one link named by its title (the words are in the image); otherwise
      // the slide's button.
      const linkName = firstSlide().artwork ? firstSlide().title[locale] : firstSlide().cta[locale];
      await expect(hero.getByRole("link", { name: linkName }).first(), at).toBeVisible();
      await expect(hero.getByRole("tab"), at).toHaveCount(0);
      // The Quick quote needs the Package Builder: no place picker, stepper or form until then.
      await expect(hero.locator("form, input, select, button, [role=radio]"), at).toHaveCount(0);
      // Hero A's side banners take the widget's column on desktop: an h2 each, or for artwork
      // banners (no heading: the words are in the image) a link named by the banner's title.
      const shown = vp.name === "desktop" ? banners : [];
      const artwork = banners.some((b) => b.artwork);
      await expect(hero.getByRole("heading", { level: 2 }), at).toHaveCount(
        artwork ? 0 : shown.length,
      );
      if (artwork)
        for (const b of shown)
          await expect(
            hero.getByRole("link", { name: b.title[locale] ?? b.title.en }),
            at,
          ).toBeVisible();
      expect([at, await axeViolations(page)]).toEqual([at, []]);
    }
  }
});

// Layout switches (issues 361–363, epic 855 PR 3): header style, home layout, login style and
// heading font. Each is part of the published theme (draft → preview → publish → rollback).
const LAYOUT_DEFAULTS = { header: "v2", home_layout: "a", login: "c", heading_font: "inter" };

test("layout switches: a theme without them, or with their defaults, is today's page", async ({
  request,
}) => {
  const parts = (page: string) =>
    ["header", "main"].map((tag) => new RegExp(`<${tag}[\\s\\S]*?</${tag}>`).exec(page)?.[0]);
  const pages: string[][] = [];
  for (const theme of [preset(), preset(LAYOUT_DEFAULTS)]) {
    await publish(request, theme);
    pages.push([
      ...parts(await html(request)).map(String),
      ...parts(await html(request, "/account/login")).map(String),
    ]);
    expectOnlyPalette(await html(request), palettes()[0]!);
  }
  // Same markup apart from React's generated ids.
  const ids = (s: string) => s.replace(/_R_[\w-]+_|«[^»]+»|:R[\w-]+:/g, "");
  expect(pages[1]!.map(ids)).toEqual(pages[0]!.map(ids));
});

test("header V1: the Browse categories menu works with keyboard and pointer, EN and বাংলা", async ({
  request,
  page,
}) => {
  await publish(request, preset({ header: "v1" }));
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const { locale, prefix } of LOCALES) {
    const at = locale;
    await page.goto(prefix || "/");
    const label = (
      read(`apps/storefront/messages/${locale}.json`) as {
        header: Record<string, string>;
      }
    ).header.browseCategories!;
    const button = page.getByRole("button", { name: label });
    // The state appears once the script takes over (the HTML has none).
    await expect(button, at).toHaveAttribute("aria-expanded", "false");
    const panel = page.locator("#browse-nav-panel");
    await expect(panel, at).toBeHidden();

    // Closed, nothing of the menu can be reached: Tab from the button leaves the menu, and the
    // page under the bar takes clicks (no transparent links over the hero).
    await button.focus();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("#browse-nav")), at).toBe(
      false,
    );
    for (const [x, y] of [
      [300, 260],
      [700, 300],
      [1100, 400],
    ]) {
      expect(
        await page.evaluate(
          ([px, py]) => !!document.elementFromPoint(px!, py!)?.closest("#browse-nav-panel"),
          [x, y],
        ),
        `${at} ${x},${y}`,
      ).toBe(false);
    }

    // Keyboard: Enter opens, Tab walks into the first category and its sub-categories, Esc
    // closes and returns focus to the button.
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button, at).toHaveAttribute("aria-expanded", "true");
    await expect(panel, at).toBeVisible();
    await page.keyboard.press("Tab");
    const first = panel.locator("li.group\\/cat").first();
    await expect(first.locator("> a"), at).toBeFocused();
    const group = first.getByRole("group");
    if (await group.count()) {
      await expect(group, at).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(group.getByRole("link").first(), at).toBeFocused();
    }
    expect([at, await axeViolations(page)]).toEqual([at, []]);
    await page.keyboard.press("Escape");
    await expect(button, at).toHaveAttribute("aria-expanded", "false");
    await expect(button, at).toBeFocused();
    await expect(panel, at).toBeHidden();

    // Pointer: a click opens; hovering another category with sub-categories shows its links.
    await button.click();
    const withSubs = panel.locator("li.group\\/cat:has([role=group])");
    if ((await withSubs.count()) > 1) {
      const second = withSubs.nth(1);
      await second.locator("> a").hover();
      await expect(second.getByRole("group"), at).toBeVisible();
      await expect(withSubs.first().getByRole("group"), at).toBeHidden();
    }
    // A click outside closes it.
    await page.mouse.click(5, 880);
    await expect(button, at).toHaveAttribute("aria-expanded", "false");
  }
  // Phones keep the shared header.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("header").getByRole("button", { name: "Menu" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Browse categories" })).toBeHidden();
});

test("header V1: the Browse menu's browser code is sent only when V1 is chosen", async ({
  request,
  browser,
  baseURL,
}) => {
  // The selector only BrowseMenu uses.
  const marker = "[data-browse-trigger]";
  await publish(request, preset());
  expect(await scriptsContain(browser, baseURL, marker), "default header").toBe(false);
  await publish(request, preset({ header: "v1" }));
  expect(await scriptsContain(browser, baseURL, marker), "header V1").toBe(true);
});

test("home layout B (Editorial): photo category tiles; no trust row, flash deal or promos", async ({
  request,
  page,
}) => {
  await publish(request, preset({ home_layout: "b" }));
  for (const vp of VIEWPORTS) {
    for (const { locale, prefix } of LOCALES) {
      const at = `${vp.name} ${locale}`;
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(prefix || "/");
      const tiles = page.getByTestId("category-tiles");
      await expect(tiles.getByRole("link").first(), at).toBeVisible();
      expect(await tiles.getByRole("link").count(), at).toBeLessThanOrEqual(5);
      await expect(page.getByRole("region", { name: message(locale, "trust") }), at).toHaveCount(0);
      await expect(page.getByRole("region", { name: message(locale, "promos") }), at).toHaveCount(
        0,
      );
      await expect(page.getByTestId("flash-deals"), at).toHaveCount(0);
      expect([at, await axeViolations(page)]).toEqual([at, []]);
    }
  }
});

/** A live deal in the mock shop (flash-deals.spec.ts) on or off, and the cached pages dropped. */
async function liveDeal(request: APIRequestContext, on: boolean) {
  await request.post(
    `${MOCK}/__mock/flash-deal`,
    on ? { data: { ends_in: 7200, products: [{ id: "prod_1" }, { id: "prod_2" }] } } : {},
  );
  const body = JSON.stringify({ tags: ["listing", "settings", "theme"] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  await request.post("/api/revalidate", {
    headers: {
      "content-type": "application/json",
      "x-revalidate-timestamp": timestamp,
      "x-revalidate-signature":
        "sha256=" + createHmac("sha256", SECRET!).update(`${timestamp}.${body}`).digest("hex"),
    },
    data: body,
  });
}

test("home layout C (Deals-first): sale bar, the flash deal, then campaign tiles instead of the hero", async ({
  request,
  page,
  browser,
  baseURL,
}) => {
  const deal = (on: boolean) => liveDeal(request, on);
  try {
    await deal(true);
    const order = async () =>
      page.evaluate(() =>
        [...document.querySelectorAll("main > section")]
          .map((s) =>
            s.matches("[data-testid=flash-deals]")
              ? "flash"
              : s.matches("[data-testid=campaign-tiles]")
                ? "tiles"
                : s.querySelector("h1")
                  ? "hero"
                  : null,
          )
          .filter(Boolean),
      );
    // Layout A with the same deal: no sale bar, the hero first. Read without a browser: a page
    // would prefetch /bn, and a render still running when the theme changes can be cached as new.
    await publish(request, preset());
    const classic = await html(request);
    expect(classic).not.toContain('data-testid="sale-bar"');
    expect(classic).not.toContain('data-testid="campaign-tiles"');
    // The sale bar's clock code is sent only with a bar (issue 362): not to layout A.
    expect(await scriptsContain(browser, baseURL, "sale-bar-clock"), "layout A").toBe(false);

    await publish(request, preset({ home_layout: "c" }));
    for (const vp of VIEWPORTS) {
      for (const { locale, prefix } of LOCALES) {
        const at = `${vp.name} ${locale}`;
        await page.setViewportSize({ width: vp.width, height: vp.height });
        // The deal and the theme drop two cache tags; a page may be rebuilt on the next request.
        await expect
          .poll(async () => (await page.goto(prefix || "/"), order()), { message: at })
          .toEqual(["flash", "tiles"]);
        const tiles = page.getByTestId("campaign-tiles").getByRole("link");
        expect(await tiles.count(), at).toBeGreaterThan(0);
        expect(await tiles.count(), at).toBeLessThanOrEqual(3);
        await expect(tiles.first(), at).toBeVisible();
        // The trust row is in the page once, as in layout A (phones hide it, as they always have).
        expect(
          await page.evaluate(
            (name) => document.querySelectorAll(`main [aria-label="${name}"]`).length,
            message(locale, "trust"),
          ),
          at,
        ).toBe(1);
        // The sale bar: above the header, the live deal and its time left, one link to it.
        const bar = page.getByTestId("sale-bar");
        await expect(bar, at).toBeVisible();
        expect(
          await bar.evaluate(
            (el) =>
              !!(
                el.compareDocumentPosition(document.querySelector("header")!) &
                Node.DOCUMENT_POSITION_FOLLOWING
              ),
          ),
          at,
        ).toBe(true);
        await expect(bar.getByRole("link"), at).toHaveAttribute("href", `${prefix}/deals`);
        await expect(bar.getByTestId("sale-bar-clock"), at).toHaveText(/^\d\d\D+\d\d\D+\d\d/);
        expect([at, await axeViolations(page)]).toEqual([at, []]);
      }
    }
    // The bar is on every page while the layout is C and an offer runs.
    await page.goto("/cctv-camera/ip-camera");
    await expect(page.getByTestId("sale-bar")).toBeVisible();
    expect(await scriptsContain(browser, baseURL, "sale-bar-clock"), "layout C").toBe(true);
  } finally {
    await deal(false);
  }
});

// Issue 362: a home page downloads no code of the presets it does not show. Each preset's own
// sections (strip, tiles, campaign tiles, sale bar) are server components, so no preset's section
// code is in any script. The one piece of browser code only a preset uses, the sale bar's clock
// (C), loads only with C. (The flash deal's countdown is not preset code: the shell's sale bar
// gate shares its module, so every page of every layout has it.)
const SERVER_ONLY = ['"category-strip"', '"category-tiles"', '"campaign-tiles"', '"sale-bar"'];
const PRESET_SECTION = { a: "category-strip", b: "category-tiles", c: "campaign-tiles" } as const;
const PRESET_CLIENT_CODE = { "sale-bar-clock": ["c"] } as const;

test("home layout presets: a page loads no code of the presets it does not show", async ({
  request,
  browser,
  baseURL,
}) => {
  try {
    await liveDeal(request, true);
    for (const layout of ["a", "b", "c"] as const) {
      await publish(request, preset({ home_layout: layout }));
      // The page shows this preset (a theme or deal change can need one more render).
      await expect
        .poll(async () => (await html(request)).includes(`data-testid="${PRESET_SECTION[layout]}"`))
        .toBe(true);
      const scripts = (await loadedScripts(browser, baseURL)).join("\n");
      expect(scripts.length, layout).toBeGreaterThan(0);
      for (const marker of SERVER_ONLY) {
        expect(scripts.includes(marker), `${layout}: ${marker}`).toBe(false);
      }
      for (const [marker, presets] of Object.entries(PRESET_CLIENT_CODE)) {
        const own = (presets as readonly string[]).includes(layout);
        expect(scripts.includes(marker), `${layout}: ${marker}`).toBe(own);
      }
    }
  } finally {
    await liveDeal(request, false);
  }
});

// Epic 353: the home page downloads the browser code of the hero it shows and of no other. Hero
// A's slider (its tabs and carousel) is a chunk of its own, hero C's Quick quote is imported only
// with hero C, and hero B is server components around the header's own search form, so nothing of
// it is in any script. The package builder is on for all three: hero C then shows the Quick
// quote, and A and B are checked while the shop could show it.
const HERO_CLIENT_CODE = {
  "data-carousel-pause": ["a"], // HeroSlider
  '"hero-quote-title"': ["c"], // HeroQuoteWidget
} as const;
const HERO_SERVER_ONLY = '"hero-search"'; // HeroB's name for its search field
const HERO_SHOWN = { b: "hero-search-desktop", c: 'data-testid="hero-quote"' } as const;

test("hero versions: a page loads the browser code of its own hero only", async ({
  request,
  browser,
  baseURL,
}) => {
  for (const hero of ["a", "b", "c"] as const) {
    await publish(request, preset({ hero, flags: { ...preset().flags, package_builder: true } }));
    // The page shows this hero (a theme change can need one more render).
    await expect
      .poll(async () => {
        const page = await html(request);
        return Object.entries(HERO_SHOWN)
          .filter(([, mark]) => page.includes(mark))
          .map(([version]) => version)
          .join();
      }, hero)
      .toBe(hero === "a" ? "" : hero);
    const scripts = (await loadedScripts(browser, baseURL)).join("\n");
    expect(scripts.length, hero).toBeGreaterThan(0);
    expect(scripts.includes(HERO_SERVER_ONLY), `${hero}: ${HERO_SERVER_ONLY}`).toBe(false);
    for (const [marker, versions] of Object.entries(HERO_CLIENT_CODE)) {
      const own = (versions as readonly string[]).includes(hero);
      expect(scripts.includes(marker), `${hero}: ${marker}`).toBe(own);
    }
  }
});

test("sale bar: a cached page drops the bar when its deal ends, with no new publish", async ({
  request,
}) => {
  const revalidate = async () => {
    const body = JSON.stringify({ tags: ["listing", "settings", "theme"] });
    const timestamp = String(Math.floor(Date.now() / 1000));
    await request.post("/api/revalidate", {
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature":
          "sha256=" + createHmac("sha256", SECRET!).update(`${timestamp}.${body}`).digest("hex"),
      },
      data: body,
    });
  };
  const bar = 'data-testid="sale-bar"';
  // A page that reads nothing about the deal itself: only the bar could make it expire.
  const BAR_PAGE = "/about";
  try {
    // A deal ending in a few seconds; the theme and cache are refreshed once, now.
    await request.post(`${MOCK}/__mock/flash-deal`, {
      data: { ends_in: 6, products: [{ id: "prod_1" }] },
    });
    await request.post(`${MOCK}/__mock/theme`, { data: preset({ home_layout: "c" }) });
    await revalidate();
    await expect.poll(async () => (await html(request, BAR_PAGE)).includes(bar)).toBe(true);
    // After the end, with no revalidation call: the cached page expires at the deal's end, so a
    // fresh request is rebuilt without the bar (no bar for the browser to remove later).
    await new Promise((r) => setTimeout(r, 7000));
    await expect
      .poll(async () => (await html(request, BAR_PAGE)).includes(bar), { timeout: 10_000 })
      .toBe(false);
  } finally {
    await request.post(`${MOCK}/__mock/flash-deal`, {});
    await revalidate();
  }
});

test("login styles A and B: the panel moves first, the form works the same", async ({
  request,
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const style of ["a", "b"] as const) {
    await publish(request, preset({ login: style }));
    for (const { locale, prefix } of LOCALES) {
      const at = `${style} ${locale}`;
      await page.goto(`${prefix}/account/login`);
      await expect(page.locator("main"), at).toHaveAttribute("data-login-style", style);
      const panel = page.getByTestId("auth-panel");
      await expect(panel, at).toBeVisible();
      // On screen the panel is left of the form; in the page it comes after it.
      const form = page.locator("main form").first();
      const [p, f] = await Promise.all([panel.boundingBox(), form.boundingBox()]);
      expect(p!.x, at).toBeLessThan(f!.x);
      // B (20:6810) draws the form without a card: no border or shadow around it.
      if (style === "b") {
        expect(
          await form.evaluate((el) => {
            const s = getComputedStyle(el.closest("section")!);
            return [s.borderTopWidth, s.boxShadow];
          }),
          at,
        ).toEqual(["0px", "none"]);
      }
      await expect(page.getByRole("heading", { level: 1 }), at).toBeVisible();
      expect([at, await axeViolations(page)]).toEqual([at, []]);
    }
  }
  // Phones: the form alone, as in every style.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/account/login");
  await expect(page.getByTestId("auth-panel")).toBeHidden();
  await expect(page.locator("main form").first()).toBeVisible();
});

// Epic 353: the three login styles are one server component (AuthShell), so the sign-in page
// downloads the same scripts whichever style is published, and none of them holds the frame.
test("login styles: A, B and C load the same scripts, and none is a style's own", async ({
  request,
  browser,
  baseURL,
}) => {
  const seen: string[][] = [];
  for (const style of ["a", "b", "c"] as const) {
    await publish(request, preset({ login: style }));
    await expect
      .poll(async () => html(request, "/account/login"), style)
      .toContain(`data-login-style="${style}"`);
    const scripts = await loadedScripts(browser, baseURL, "/account/login");
    expect(scripts.length, style).toBeGreaterThan(0);
    expect(scripts.join("\n").includes("data-login-style"), style).toBe(false);
    seen.push([...new Set(scripts)].sort());
  }
  expect(seen[1], "B against A").toEqual(seen[0]);
  expect(seen[2], "C against A").toEqual(seen[0]);
});

test("heading font: only the chosen font is downloaded, headings use it, Bangla keeps Hind Siliguri", async ({
  request,
  browser,
  baseURL,
}) => {
  for (const [key, family, other] of [
    ["poppins", "Poppins", "montserrat"],
    ["montserrat", "Montserrat", "poppins"],
  ] as const) {
    await publish(request, preset({ heading_font: key }));
    // A fresh browser each time: no font from the other run is cached or still loading.
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    const fonts: string[] = [];
    page.on("request", (r) => {
      if (r.resourceType() === "font") fonts.push(r.url());
    });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const h = page.locator("main h1, main h2").first();
    expect(await h.evaluate((el) => getComputedStyle(el).fontFamily)).toContain(family);
    expect(
      fonts.some((u) => u.includes(key)),
      key,
    ).toBe(true);
    expect(
      fonts.some((u) => u.includes(other)),
      key,
    ).toBe(false);
    // Body text stays Inter.
    expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(
      /^"?Inter/,
    );
    await page.goto("/bn");
    const bn = page.locator("main h2").first();
    expect(await bn.evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Hind Siliguri");
    await context.close();
  }
  // Inter: no extra font, the default palette only.
  await publish(request, preset({ heading_font: "inter" }));
  expectOnlyPalette(await html(request), palettes()[0]!);
});

test("square mark and logos (issue 1423): versioned PNG icons, no SVG; the checkout header uses the upload", async ({
  request,
  page,
  isMobile,
}) => {
  const file = new URL(`../../clients/${process.env.CLIENT}/client.json`, import.meta.url);
  const domain = (JSON.parse(readFileSync(file, "utf8")) as { domains: string[] }).domains[0];
  const mark = { url: `https://media.${domain}/e2e-mark.png`, width: 512, height: 512 };
  const dark = { url: `https://media.${domain}/e2e-dark.png`, width: 400, height: 96 };
  await publish(request, preset({ logos: { mark, dark } }));

  // Icons: every PNG carries the mark's version; the built-in SVG is gone.
  await expect
    .poll(async () => (await (await request.get("/manifest.webmanifest")).json()).icons)
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: expect.stringMatching(/^\/brand-icon\/512\.png\?v=\w+$/) }),
      ]),
    );
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  for (const icon of manifest.icons) {
    expect(icon.type).toBe("image/png");
    expect(icon.src).toMatch(/\?v=[0-9a-f]{10}$/);
  }
  const home = await html(request);
  expect(home).toMatch(/<link rel="icon" href="\/favicon\.ico\?v=[0-9a-f]{10}"/);
  expect(home).toMatch(/<link rel="apple-touch-icon" href="\/apple-icon\?v=[0-9a-f]{10}"/);
  expect(home).not.toContain('type="image/svg+xml"');
  // The upload cannot be fetched here: the icon still answers, from the built-in favicon.
  const ico = await request.get("/favicon.ico");
  expect(ico.status()).toBe(200);
  expect(ico.headers()["content-type"]).toBe("image/png");
  // Cacheable by browsers and the edge, with an ETag (security review of PR 1440, M1).
  for (const path of [
    "/favicon.ico",
    "/apple-icon",
    "/brand-icon/512.png?v=x",
    "/manifest.webmanifest",
  ]) {
    const res = await request.get(path);
    expect([path, res.status()]).toEqual([path, 200]);
    expect([path, res.headers()["cache-control"]]).toEqual([
      path,
      "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
    ]);
  }
  const etag = ico.headers()["etag"]!;
  expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
  expect(
    (await request.get("/favicon.ico?v=other", { headers: { "if-none-match": etag } })).status(),
  ).toBe(304);

  // Checkout header: the uploaded dark-background logo. Uploads are not reachable in e2e.
  await page.route(`https://media.${domain}/**`, (r) => r.fulfill({ status: 404 }));
  await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await page.goto("/checkout");
  await expect(page.locator(`header img[src="${dark.url}"]`)).toBeAttached();

  // Back to the built-in icons and logo.
  await publish(request, preset());
  await expect
    .poll(async () => (await (await request.get("/manifest.webmanifest")).json()).icons[0].type)
    .toBe("image/svg+xml");
  await page.goto("/checkout");
  await expect(page.locator(`header img[src="${dark.url}"]`)).toHaveCount(0);
});

// Store pickup switch (issue 1434): off removes every pickup entry point (product page line,
// footer "Pay at showroom", the checkout's pickup card and showroom payment) and checkout is home
// delivery only; on brings them back. The mock refuses pickup while off, like the backend.
for (const lang of [
  { prefix: "", pickup: /Store Pickup/, showroom: /Pay at showroom/, add: "Add to Cart" },
  { prefix: "/bn", pickup: /শোরুম থেকে পিকআপ/, showroom: /শোরুমে পেমেন্ট/, add: "কার্টে যোগ করুন" },
]) {
  test(`store pickup off and on (${lang.prefix || "en"})`, async ({ page, request, isMobile }) => {
    const product = `${lang.prefix}/hikvision-ipc2102-4mp`;
    const footer = page.getByRole("contentinfo");
    const delivery = page.getByTestId("delivery-card").filter({ visible: true });
    try {
      await publish(request, preset({ flags: { ...preset().flags, store_pickup: false } }));
      await page.goto(product);
      await expect(delivery).toHaveCount(1);
      await expect(delivery.getByTestId("pickup-text")).toHaveCount(0);
      await expect(footer.getByText(lang.showroom)).toHaveCount(0);
      await addFromProductPage(page, product, isMobile, lang.add);
      await page.goto(`${lang.prefix}/checkout`);
      await expect(page.getByRole("radio", { name: lang.pickup })).toHaveCount(0);
      await expect(page.getByRole("radio", { name: lang.showroom })).toHaveCount(0);

      await publish(request, preset({ flags: { ...preset().flags, store_pickup: true } }));
      await page.goto(product);
      await expect(delivery.getByTestId("pickup-text")).toHaveCount(1);
      await expect(footer.getByText(lang.showroom)).toHaveCount(1);
      await page.goto(`${lang.prefix}/checkout`);
      await page.getByRole("radio", { name: lang.pickup }).check();
      await expect(page.getByRole("radio", { name: lang.showroom })).toBeChecked();
    } finally {
      await publish(request, preset());
    }
  });
}

// Issue 1547: with the wishlist switch off, the cart has no "Move to wishlist" and no link; on,
// the action is there.
test("wishlist off: the cart has no Move to wishlist; on: it has", async ({
  page,
  request,
  isMobile,
}) => {
  try {
    await publish(request, preset({ flags: { ...preset().flags, wishlist: false } }));
    await addFromProductPage(page, "/uniview-ipc2101-3mp", isMobile);
    await page.goto("/cart");
    await expect(page.getByTestId("cart-line")).toHaveCount(1);
    await expect(page.getByTestId("move-to-wishlist")).toHaveCount(0);
    await expect(page.getByText("View Wishlist")).toHaveCount(0);

    await publish(request, preset({ flags: { ...preset().flags, wishlist: true } }));
    await page.goto("/cart");
    await expect(page.getByTestId("move-to-wishlist")).toHaveCount(1);
  } finally {
    await publish(request, preset());
  }
});

test("store pickup off: a home-delivery order still goes through", async ({
  page,
  request,
  isMobile,
}) => {
  try {
    await publish(request, preset({ flags: { ...preset().flags, store_pickup: false } }));
    await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
    await page.goto("/checkout");
    await page.getByLabel("Full name").fill("Rahim Ahmed");
    await page
      .getByLabel("Mobile number")
      .fill(`017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`);
    await expect(page.getByRole("radio", { name: /Home delivery/ })).toBeChecked();
    await page.getByLabel("Division").selectOption("dhaka");
    await page.getByLabel("District").selectOption("dhaka");
    await typeArea(page, "Upazila / Thana", "Mirpur");
    await page.getByLabel("Full address").fill("House 12, Road 4, Section 10");
    await page.getByLabel(/I agree to the/).check();
    await page.getByRole("button", { name: "Place Order" }).click();
    await expect(page).toHaveURL(/\/order-confirmed$/);
    await expect(
      page.getByText("Please pay ৳3,260 in cash when you receive your order."),
    ).toBeVisible();
  } finally {
    await publish(request, preset());
  }
});

// Pickup switched off while a shopper is on a checkout that still offers it (issue 1462): the
// backend's English-only refusal is said in the page's language.
for (const lang of [
  {
    prefix: "",
    pickup: /Store Pickup/,
    name: "Full name",
    phone: "Mobile number",
    agree: /I agree to the/,
    place: "Place Order",
    add: "Add to Cart",
  },
  {
    prefix: "/bn",
    pickup: /শোরুম থেকে পিকআপ/,
    name: "পুরো নাম",
    phone: "মোবাইল নম্বর",
    agree: /মেনে নিচ্ছি/,
    place: "অর্ডার করুন",
    add: "কার্টে যোগ করুন",
  },
]) {
  test(`store pickup switched off during checkout: the refusal in ${lang.prefix ? "Bangla" : "English"}`, async ({
    page,
    request,
    isMobile,
  }) => {
    const locale = lang.prefix ? "bn" : "en";
    const words = (
      read(`apps/storefront/messages/${locale}.json`) as {
        checkout: { pickupOff: string };
      }
    ).checkout.pickupOff;
    try {
      await publish(request, preset());
      await addFromProductPage(page, `${lang.prefix}/hikvision-ipc2102-4mp`, isMobile, lang.add);
      await page.goto(`${lang.prefix}/checkout`);
      await page.getByLabel(lang.name).fill("Rahim Ahmed");
      await page
        .getByLabel(lang.phone)
        .fill(`017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`);
      await page.getByRole("radio", { name: lang.pickup }).check();
      await page.getByLabel(lang.agree).check();
      // Switched off in admin: the backend refuses at once; this page was rendered before.
      await request.post(`${MOCK}/__mock/theme`, {
        data: preset({ flags: { ...preset().flags, store_pickup: false } }),
      });
      await page.getByRole("button", { name: lang.place }).click();
      await expect(page.getByRole("alert").filter({ hasText: words })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${lang.prefix}/checkout$`));
    } finally {
      await publish(request, preset());
    }
  });
}

test("Bangla site off (issue 1435): English only, /bn answers 302; switched on again, all returns", async ({
  request,
  page,
}) => {
  const product = "/hikvision-ipc2102-4mp";
  const canonical = (s: string) => /<link rel="canonical" href="([^"]+)"/.exec(s)?.[1];
  const hreflangBn = /hreflang="bn"/i;
  const switches = page.locator('nav[aria-label="Language"]');
  const status = async (path: string) => {
    const res = await request.get(path, { maxRedirects: 0 });
    return [res.status(), res.headers()["location"]?.replace(/^https?:\/\/[^/]+/, "")];
  };

  // Today's shop: the switch, hreflang, the /bn pages and bn.xml.
  await publish(request, preset());
  const before = { home: await html(request), product: await html(request, product) };
  expect(before.home).toMatch(hreflangBn);
  expect(before.product).toMatch(hreflangBn);
  await page.goto("/");
  await expect(switches.first()).toBeAttached();
  expect((await status("/bn"))[0]).toBe(200);
  expect(await html(request, "/sitemap.xml")).toContain("/sitemaps/bn.xml");

  await publish(request, preset({ flags: { ...preset().flags, bangla_site: false } }));
  // 302 (temporary, never 301) to the same page in English, the query kept.
  await expect.poll(() => status("/bn")).toEqual([302, "/"]);
  expect(await status(`/bn${product}?ref=x`)).toEqual([302, `${product}?ref=x`]);
  // A guide article may be Bangla-only, so it is not redirected here (the page decides; the CMS
  // is off in e2e, so it is a 404).
  expect((await status("/bn/guides/best-2mp-cameras"))[0]).toBe(404);
  expect((await request.get("/bn/brands", { maxRedirects: 0 })).headers()["cache-control"]).toBe(
    "public, max-age=300",
  );
  // No hreflang, no switch (header and phone menu), no /bn in the sitemaps; canonical unchanged.
  await expect.poll(async () => hreflangBn.test(await html(request))).toBe(false);
  const after = { home: await html(request), product: await html(request, product) };
  expect(after.product).not.toMatch(hreflangBn);
  expect(canonical(after.home)).toBe(canonical(before.home));
  expect(canonical(after.product)).toBe(canonical(before.product));
  expect(after.home).not.toMatch(/href="\/bn[/"]/);
  await page.goto("/");
  await expect(switches).toHaveCount(0);
  await expect(page.locator("dialog").getByText("Language", { exact: true })).toHaveCount(0);
  await expect.poll(() => html(request, "/sitemap.xml")).not.toContain("/sitemaps/bn.xml");
  const pages = await html(request, "/sitemaps/pages.xml");
  expect(pages).toContain("<loc>");
  expect(pages).not.toContain("/bn");
  expect(await html(request, "/sitemaps/bn.xml")).not.toContain("<loc>");
  // A filter landing page (issue 859) follows: no hreflang, and no /bn landing URL anywhere.
  const landing = await html(request, "/cctv-camera/3mp");
  expect(canonical(landing)).toMatch(/\/cctv-camera\/3mp$/);
  expect(landing).not.toMatch(/hreflang=/i);
  const categoriesXml = await html(request, "/sitemaps/categories.xml");
  expect(categoriesXml).toContain("/cctv-camera/3mp</loc>");
  expect(categoriesXml).not.toContain("/bn/cctv-camera/3mp");
  expect((await status(product))[0]).toBe(200);

  // On again: everything returns.
  await publish(request, preset({ flags: { ...preset().flags, bangla_site: true } }));
  await expect.poll(async () => (await status("/bn"))[0]).toBe(200);
  await expect.poll(async () => hreflangBn.test(await html(request))).toBe(true);
  await page.goto("/");
  await expect(switches.first()).toBeAttached();
  await expect.poll(() => html(request, "/sitemap.xml")).toContain("/sitemaps/bn.xml");
  expect(await html(request, "/sitemaps/bn.xml")).toContain("<loc>");
});

test("header search takes the free width: the longest category never squeezes the field, v2 and V1, EN and বাংলা", async ({
  request,
  page,
}) => {
  // Owner report (19 Dec): on desktop the field shrank to "Se" once a long category was picked,
  // and the placeholder was cut mid-word. The Package Builder button is on, as on the live shop.
  const flags = { installation: true, shopper_dark_mode: false, package_builder: true };
  for (const header of ["v2", "v1"] as const) {
    await publish(request, preset({ header, flags }));
    for (const width of [1024, 1280, 1440, 1920]) {
      for (const { locale, prefix } of LOCALES) {
        const at = `${header} ${width} ${locale}`;
        await page.setViewportSize({ width, height: 900 });
        await page.goto(prefix || "/");
        const form = page.locator("header form[role=search]:visible").first();
        const select = form.locator("select");
        const input = form.locator("input[type=search]");
        await expect(select, at).toBeVisible();
        const before = (await select.boundingBox())!.width;
        // Pick the longest category name the select offers.
        const value = await select.evaluate(
          (s: HTMLSelectElement) =>
            [...s.options].reduce((a, o) => (o.text.length > a.text.length ? o : a)).value,
        );
        await select.selectOption(value);
        const name = await select.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]!.text);
        // The select keeps its width and names the whole category on hover.
        expect((await select.boundingBox())!.width, at).toBe(before);
        await expect(select, at).toHaveAttribute("title", name);
        // The field keeps at least 240 px (146 on the narrowest desktops, below xl); a cut
        // placeholder ends in an ellipsis.
        const min = width >= 1280 ? 240 : 146;
        expect((await input.boundingBox())!.width, at).toBeGreaterThanOrEqual(min);
        expect(await input.evaluate((el) => getComputedStyle(el).textOverflow), at).toBe(
          "ellipsis",
        );
        // Nothing in the bar spills out of its row or the page.
        const spill = await form.evaluate((f) => {
          const row = f.closest("[data-header-row]")!.getBoundingClientRect();
          return [...f.closest("[data-header-row]")!.querySelectorAll("a, button, form")]
            .map((c) => c.getBoundingClientRect())
            .filter((r) => r.width > 0)
            .some((r) => r.right > row.right + 0.5 || r.left < row.left - 0.5);
        });
        expect(spill, at).toBe(false);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          at,
        ).toBe(true);
      }
    }
  }
});
