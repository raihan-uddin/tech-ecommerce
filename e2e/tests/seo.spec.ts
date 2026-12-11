import { expect, test, type Page } from "@playwright/test";
import { jsonLdProblems } from "../../apps/storefront/test/jsonld-rules.ts";
import { pageIndexable } from "./helpers.ts";

// Launch SEO spot check (#178, #263, #262, #258): one page per type against the mock Store API.
// JSON-LD meets the required fields, head tags are unique and self-canonical, hreflang sets are
// reciprocal. Google's Rich Results Test needs the live domain (go-live step, not CI).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

// Mock products: low stock, out of stock (with a card price), call for price.
const PAGES = {
  home: "/",
  category: "/cctv-camera/ip-camera",
  "product in stock": "/uniview-ipc2101-3mp",
  "product out of stock": "/dahua-ipc2100-2mp",
  "product call for price": "/hikvision-ipc2107-3mp",
  privacy: "/privacy",
  "bn home": "/bn",
  "bn category": "/bn/cctv-camera/ip-camera",
};

const head = (page: Page) =>
  page.evaluate(() => {
    const attr = (sel: string, a: string) => document.querySelector(sel)?.getAttribute(a) ?? null;
    return {
      title: document.title,
      canonical: attr('link[rel="canonical"]', "href"),
      ogTitle: attr('meta[property="og:title"]', "content"),
      description: attr('meta[name="description"]', "content"),
      hreflang: Object.fromEntries(
        [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((l) => [
          l.getAttribute("hreflang"),
          l.getAttribute("href"),
        ]),
      ),
      ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((e) =>
        JSON.parse(e.textContent ?? "{}"),
      ),
    };
  });

test("JSON-LD on one page per type meets the required fields", async ({ page }) => {
  const types: Record<string, string[]> = {};
  for (const [name, path] of Object.entries(PAGES)) {
    expect((await page.goto(path))?.status(), name).toBe(200);
    const { ld } = await head(page);
    types[name] = ld.map((d) => d["@type"]);
    for (const d of ld) expect(jsonLdProblems(d), `${name} ${d["@type"]}`).toEqual([]);
  }
  expect(types.home).toEqual(expect.arrayContaining(["Organization", "WebSite"]));
  expect(types.category).toEqual(["BreadcrumbList", "ItemList"]);
  expect(types["product in stock"]).toEqual(["BreadcrumbList", "Product"]);
  expect(types["product out of stock"]).toEqual(["BreadcrumbList", "Product"]);
  // No Offer, no Product (Rich Results error).
  expect(types["product call for price"]).toEqual(["BreadcrumbList"]);
});

test("head tags: unique titles, self canonical, og:title, a description", async ({ page }) => {
  const titles = new Map<string, string>();
  for (const [name, path] of Object.entries(PAGES)) {
    await page.goto(path);
    const h = await head(page);
    expect(h.title, name).not.toBe("");
    expect(titles.has(h.title), `${name} repeats the title of ${titles.get(h.title)}`).toBe(false);
    titles.set(h.title, name);
    expect(new URL(h.canonical ?? "").pathname.replace(/\/$/, ""), name).toBe(
      path === "/" ? "" : path,
    );
    expect(h.ogTitle, name).toBeTruthy();
    expect(h.description, name).toBeTruthy();
  }
});

test("hreflang is reciprocal and matches the sitemap (home, category, privacy)", async ({
  page,
  request,
}) => {
  const sitemaps = await Promise.all(
    ["pages", "categories", "bn"].map(async (n) =>
      (await request.get(`/sitemaps/${n}.xml`)).text(),
    ),
  );
  const listed = sitemaps.join("\n");
  // The privacy page takes part once both language versions are approved (a draft has no hreflang).
  const privacy = pageIndexable("privacy") && pageIndexable("privacy", "bn");
  for (const path of ["/", "/cctv-camera/ip-camera", ...(privacy ? ["/privacy"] : [])]) {
    await page.goto(path);
    const en = (await head(page)).hreflang;
    await page.goto(path === "/" ? "/bn" : `/bn${path}`);
    const bn = (await head(page)).hreflang;
    expect(Object.keys(en).sort(), path).toEqual(["bn", "en", "x-default"]);
    expect(bn, path).toEqual(en);
    expect(en["x-default"]).toBe(en.en);
    for (const href of Object.values(en))
      expect(listed, String(href)).toContain(`<loc>${href}</loc>`);
  }
});

test("an untranslated or draft page has no bn alternate and no bn sitemap entry", async ({
  page,
  request,
}) => {
  // Products: /bn product pages are noindex until translated (HANDOFF §2).
  await page.goto("/bn/uniview-ipc2101-3mp");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
  const xml = await (await request.get("/sitemaps/products.xml")).text();
  expect(xml).not.toContain("/bn/");
});
