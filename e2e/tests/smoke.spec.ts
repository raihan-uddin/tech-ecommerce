import { expect, test, type Page } from "@playwright/test";

// Storefront shell smoke test (#6, #130, #53). Runs against E2E_BASE_URL; works with or without
// a running Medusa (the home shows products or the "temporarily unavailable" note).
test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");

const FONT_BUDGET_BYTES = 120 * 1024; // #130 lead criterion: font bytes on first load

/** data-theme values used by any loaded stylesheet rule. */
async function themesInStylesheets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found = new Set<string>();
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const m of Array.from(rules)
        .map((r) => r.cssText)
        .join("\n")
        .matchAll(/data-theme="?([\w-]+)"?\]/g)) {
        found.add(m[1]!);
      }
    }
    return [...found];
  });
}

/** Font families with at least one face actually downloaded (not just declared). */
async function loadedFamilies(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const loaded = new Set<string>();
    document.fonts.forEach((f) => {
      if (f.status === "loaded") loaded.add(f.family.replace(/"/g, ""));
    });
    return [...loaded];
  });
}

async function fontBytes(page: Page): Promise<number> {
  return page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((e) => e.name.endsWith(".woff2"))
      .reduce((sum, e) => sum + ((e as PerformanceResourceTiming).encodedBodySize || 0), 0),
  );
}

test("English home at / with the client theme and Inter", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  const html = page.locator("html");
  await expect(html).toHaveAttribute("lang", "en");
  await expect(html).toHaveAttribute("data-appearance", "light");
  const theme = await html.getAttribute("data-theme");
  expect(theme).toBeTruthy();

  // Only the active client's theme CSS is loaded (one theme id; its -optN palettes are not).
  expect(await themesInStylesheets(page)).toEqual([theme]);

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await loadedFamilies(page)).toContain("Inter");
  const bytes = await fontBytes(page);
  expect(bytes).toBeGreaterThan(0);
  expect(bytes).toBeLessThanOrEqual(FONT_BUDGET_BYTES);

  // hreflang set: en, bn, x-default
  for (const lang of ["en", "bn", "x-default"]) {
    await expect(page.locator(`link[rel="alternate"][hreflang="${lang}"]`)).toHaveCount(1);
  }
  // Self-canonical, no trailing slash (Next.js prints the root as the bare origin).
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /^https?:\/\/[^/]+$/);
});

test("Bangla home at /bn renders Bangla in Hind Siliguri", async ({ page }) => {
  const response = await page.goto("/bn");
  expect(response?.status()).toBe(200);
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toContainText(/[ঀ-৿]/);
  expect(await loadedFamilies(page)).toContain("Hind Siliguri");
  // Inter has no Bengali glyphs, so the heading falls through to Hind Siliguri, which covers it.
  const covered = await h1.evaluate((el) =>
    document.fonts.check('16px "Hind Siliguri"', el.textContent ?? ""),
  );
  expect(covered).toBe(true);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/bn$/);
});

test("the language links keep the page and switch locale", async ({ page, isMobile }) => {
  await page.goto("/");
  // On phones the switch is in the menu drawer (M02).
  if (isMobile) await page.locator("header").getByRole("button", { name: "Menu" }).click();
  await page.getByRole("link", { name: "বাংলা" }).click();
  await expect(page).toHaveURL(/\/bn$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
});

test("no redirect based on Accept-Language", async ({ browser }) => {
  const context = await browser.newContext({
    locale: "bn-BD",
    extraHTTPHeaders: { "Accept-Language": "bn-BD,bn;q=0.9" },
  });
  const page = await context.newPage();
  const response = await page.goto("/");
  expect(response?.request().redirectedFrom()).toBeNull();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await context.close();
});

test("unknown pages return a localised 404", async ({ page }) => {
  const en = await page.goto("/no-such-page-xyz");
  expect(en?.status()).toBe(404);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const main = page.locator("#main");
  const desktop = (page.viewportSize()?.width ?? 0) >= 768;
  await expect(main.getByRole("heading", { level: 1 })).toContainText(
    desktop ? "This page went offline" : "This page doesn't exist",
  );
  await expect(main.getByText("404", { exact: true })).toBeVisible();
  await expect(main.getByRole("search")).toBeVisible();
  // Pills: the first two top-level categories of the catalogue, then only features that exist.
  await expect(main.getByRole("link", { name: "CCTV Camera", exact: true })).toBeVisible();
  await expect(main.getByRole("link", { name: "Recorder (NVR / DVR)" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Help Center" })).toBeVisible();
  await expect(main.locator('a[href$="/offers"], a[href$="/package-builder"]')).toHaveCount(0);
  // The desktop frame has the two buttons and a fifth pill. The mobile frame does not.
  if (desktop) {
    await expect(main.getByRole("link", { name: "Go to Homepage" })).toBeVisible();
    await expect(main.getByRole("link", { name: "Track Order" })).toBeVisible();
  } else {
    await expect(main.getByRole("link", { name: "Go to Homepage" })).toHaveCount(0);
    await expect(main.getByRole("link", { name: "Track Order" })).toHaveCount(0);
  }

  const bn = await page.goto("/bn/no-such-page-xyz");
  expect(bn?.status()).toBe(404);
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await expect(page.locator("#main").getByRole("heading", { level: 1 })).toContainText(
    "এই পাতাটি আর নেই",
  );
  await expect(page.locator("#main").getByRole("search")).toBeVisible();
  // Category pills use the request locale's names.
  await expect(
    page.locator("#main").getByRole("link", { name: "রেকর্ডার (NVR / DVR)" }),
  ).toBeVisible();
});

// E2E runs on a non-production host (localhost, staging), which must never be indexed.
test("a non-production host is kept out of search engines", async ({ request }) => {
  const home = await request.get("/");
  expect(home.headers()["x-robots-tag"]).toContain("noindex");
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toMatch(/Disallow: \/\s*$/m);
});

test("sitemap.xml is an index; the pages sitemap lists both locales", async ({ request }) => {
  const index = await request.get("/sitemap.xml");
  expect(index.status()).toBe(200);
  expect(await index.text()).toContain("/sitemaps/pages.xml</loc>");
  const pages = await request.get("/sitemaps/pages.xml");
  expect(pages.status()).toBe(200);
  expect(await pages.text()).toContain('hreflang="bn"');
});
