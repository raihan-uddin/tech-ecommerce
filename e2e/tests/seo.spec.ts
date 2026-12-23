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

// Listing pages (issues 146, 164): each lists `first`, the rank of its first row, where the rows
// it shows are and, for the paged ones, the length of the whole list (the mock has 30 of each).
// 20 rows a page, so a second page starts at 21.
const GRID = '[data-testid="product-grid"] a[data-card-link]';
const TABLE = '[data-testid="price-list-table"] tbody a';
const LISTINGS = [
  { name: "category", path: "/cctv-camera", first: 1, rows: GRID },
  { name: "sub-category", path: "/cctv-camera/ip-camera", first: 1, rows: GRID, total: 30 },
  {
    name: "sub-category page 2",
    path: "/cctv-camera/ip-camera?page=2",
    first: 21,
    rows: GRID,
    total: 30,
  },
  { name: "all brands", path: "/brands", first: 1, rows: "[data-brand-group] a" },
  { name: "brand hub", path: "/brand/dahua", first: 1, rows: GRID },
  { name: "price list", path: "/price-list/cctv-camera", first: 1, rows: TABLE, total: 30 },
  {
    name: "price list page 2",
    path: "/price-list/cctv-camera?page=2",
    first: 21,
    rows: TABLE,
    total: 30,
  },
];
type ListItem = { position: number; name: string; item?: string; url?: string };
const pathOf = (url: string) => new URL(url).pathname.replace(/\/$/, "");

for (const prefix of ["", "/bn"]) {
  test(`listing JSON-LD says what the page shows${prefix ? " (bn)" : ""}`, async ({ page }) => {
    for (const { name, path, first, rows, total } of LISTINGS) {
      expect((await page.goto(prefix + path))?.status(), name).toBe(200);
      const { ld, canonical } = await head(page);
      expect(
        ld.map((d) => d["@type"]),
        name,
      ).toEqual(["BreadcrumbList", "ItemList"]);
      for (const d of ld) expect(jsonLdProblems(d), `${name} ${d["@type"]}`).toEqual([]);
      const [crumbs, list] = ld.map((d) => d.itemListElement as ListItem[]) as [
        ListItem[],
        ListItem[],
      ];

      // The trail in the page (phones hide it on some pages, so read the DOM, not what shows).
      const trail = await page
        .locator("main nav:has(> ol)")
        .first()
        .locator("li")
        .evaluateAll((els) =>
          els.map((li) => ({
            name: li.textContent.trim(),
            href: li.querySelector("a")?.getAttribute("href") ?? null,
          })),
        );
      expect(
        crumbs.map((c) => c.name),
        name,
      ).toEqual(trail.map((c) => c.name));
      // Each linked crumb goes where its `item` says; the last one is this page.
      trail.forEach((c, i) => {
        const item = pathOf(crumbs[i]!.item!);
        expect(item === prefix || item.startsWith(`${prefix}/`), `${name} crumb ${i}`).toBe(true);
        if (prefix === "") expect(item.startsWith("/bn"), `${name} crumb ${i}`).toBe(false);
        if (c.href !== null) expect(item, `${name} crumb ${i}`).toBe(c.href.replace(/\/$/, ""));
      });
      expect(pathOf(crumbs.at(-1)!.item!), name).toBe(pathOf(canonical ?? ""));

      // The list: the rows on this page, in their order, ranked in the whole list.
      const shown = await page
        .locator(rows)
        .evaluateAll((els) => [...new Set(els.map((a) => a.getAttribute("href")))]);
      expect(
        list.map((li) => pathOf(li.url!)),
        name,
      ).toEqual(shown);
      expect(list[0]!.position, name).toBe(first);
      // The count is the whole list's (schema.org), so never less than the last rank shown.
      if (total) expect(ld[1].numberOfItems, name).toBe(total);
      else expect(ld[1].numberOfItems, name).toBeGreaterThanOrEqual(list.at(-1)!.position);
    }
  });
}

test("a listing with no rows has no ItemList, only its breadcrumb", async ({ page }) => {
  for (const path of [
    "/cctv-camera/ip-camera?brand=no-such-brand",
    "/brands?q=no-such-brand",
    "/bn/cctv-camera/ip-camera?brand=no-such-brand",
    "/bn/brands?q=no-such-brand",
  ]) {
    expect((await page.goto(path))?.status(), path).toBe(200);
    const { ld } = await head(page);
    expect(
      ld.map((d) => d["@type"]),
      path,
    ).toEqual(["BreadcrumbList"]);
  }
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
