import { expect, test, type Page } from "@playwright/test";
import { hasFilterPage, pricesUpdated } from "./helpers.ts";

// Category listing smoke (#146-#150). Needs the mock Store API (E2E_MOCK=1): 30 IP cameras +
// 6 NVRs with mixed stock, call-for-price and no-photo products.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

/**
 * `load` fires while the sort select and the Filters button are still server HTML. A change or
 * a click in that gap does nothing, and the 5s URL expect then fails (issue 952).
 */
async function whenListingHydrated(page: Page) {
  await page.waitForFunction(() =>
    [...document.querySelectorAll("select[name='sort'], button[aria-haspopup='dialog']")].some(
      (el) => Object.keys(el).some((key) => key.startsWith("__reactFiber")),
    ),
  );
}

test("sub-category page: H1, breadcrumb, JSON-LD, in-stock first, self-canonical", async ({
  page,
  isMobile,
}) => {
  const res = await page.goto("/cctv-camera/ip-camera");
  expect(res?.status()).toBe(200);
  // No "(Month Year)" until a real "prices updated" stamp exists.
  await expect(page).toHaveTitle(/^IP Camera Price in Bangladesh \| /);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("IP Camera Price in Bangladesh");
  // The trail shows at every width; phones get its parents on one line (issue 1640,
  // breadcrumb-mobile.spec.ts).
  const crumbs = page.locator('main nav[aria-label="Breadcrumb"]');
  await expect(crumbs.locator("a")).toHaveCount(2);
  await expect(crumbs).toBeVisible();
  await expect(crumbs.locator('[aria-current="page"]')).toBeVisible({ visible: !isMobile });
  const types = await page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((els) => els.map((e) => JSON.parse(e.textContent ?? "{}")["@type"]));
  expect(types).toEqual(["BreadcrumbList", "ItemList"]);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/cctv-camera\/ip-camera$/,
  );
  const states = await page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-stock")));
  expect(states).toHaveLength(20);
  expect(states.slice(states.indexOf("out_of_stock")).every((s) => s === "out_of_stock")).toBe(
    states.includes("out_of_stock"),
  );
});

test("cards: call for price has no amount; no photo shows the placeholder; no badge out of stock", async ({
  page,
}) => {
  await page.goto("/cctv-camera/ip-camera?limit=60");
  const grid = page.getByTestId("product-grid");
  await expect(grid.getByText("Call for price").first()).toBeVisible();
  await expect(grid.getByText("Photo coming soon").first()).toBeVisible();
  await expect(grid.locator('li[data-stock="out_of_stock"]').getByText(/^-\d+%$/)).toHaveCount(0);
});

test("pagination: ?page=2 self-canonical, out of range 404, bad page 404", async ({
  page,
  request,
}) => {
  await page.goto("/cctv-camera/ip-camera?page=2");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /ip-camera\?page=2$/);
  expect((await request.get("/cctv-camera/ip-camera?page=99")).status()).toBe(404);
  expect((await request.get("/cctv-camera/ip-camera?page=abc")).status()).toBe(404);
  expect((await request.get("/no-such-category")).status()).toBe(404);
});

test("filter = noindex,follow; sort is canonical to the plain URL; unknown params are dropped", async ({
  page,
}) => {
  await page.goto("/cctv-camera/ip-camera?in_stock=1&sort=price_desc&utm_x=%3Cb%3E");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /ip-camera$/);
  await expect(page.locator('a[href*="utm_x"]')).toHaveCount(0);
  await expect(
    page.getByTestId("product-grid").locator('li[data-stock="out_of_stock"]'),
  ).toHaveCount(0);
});

// Issue 797: low-stock products can be bought, so they share one price order with in-stock ones.
test("price sort: one order across in-stock and low-stock products, out of stock last", async ({
  page,
}) => {
  for (const [sort, dir] of [
    ["price_asc", 1],
    ["price_desc", -1],
  ] as const) {
    await page.goto(`/cctv-camera/ip-camera?sort=${sort}&limit=60`);
    const cards = await page
      .getByTestId("product-grid")
      .locator(":scope > li")
      .evaluateAll((els) =>
        els.map((e) => ({
          stock: e.getAttribute("data-stock"),
          // The first amount is the price (a former price follows it); none = call for price.
          price: Number(/৳([\d,]+)/.exec(e.textContent ?? "")?.[1]?.replace(/,/g, "") ?? NaN),
        })),
      );
    const firstOut = cards.findIndex((c) => c.stock === "out_of_stock");
    expect(firstOut).toBeGreaterThan(0);
    expect(cards.slice(firstOut).every((c) => c.stock === "out_of_stock")).toBe(true);
    const buyable = cards.slice(0, firstOut);
    expect(new Set(buyable.map((c) => c.stock))).toEqual(new Set(["in_stock", "low_stock", null]));
    for (const group of [buyable, cards.slice(firstOut)]) {
      const prices = group.map((c) => c.price).filter((p) => !Number.isNaN(p));
      expect(prices).toEqual([...prices].sort((a, b) => (a - b) * dir));
    }
  }
});

test("changing the sort submits the form and keeps allowlisted params only", async ({ page }) => {
  await page.goto("/cctv-camera/ip-camera");
  await expect(page.getByLabel("Sort by")).toHaveValue("recommended");
  await page.getByLabel("Sort by").selectOption("price_asc");
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(page.getByLabel("Sort by")).toHaveValue("price_asc");
});

// Issue 888 (T-02 198:1878, 198:1879, 198:2014, 198:2064).
test("desktop: header card, one-row toolbar, breadcrumb icon and left-aligned pagination", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop listing");
  await page.goto("/cctv-camera");
  const main = page.getByRole("main");
  // Breadcrumb: a 14 px home icon, then a 14 px separator before every crumb ("Home" too).
  const crumbs = main.getByRole("navigation", { name: "Breadcrumb" });
  const icons = await crumbs
    .locator("svg")
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
  expect(icons).toEqual([14, 14, 14]);
  expect(await crumbs.locator("li").first().locator("svg + svg + a").textContent()).toBe("Home");

  // Header card: the count line 4 px under the title; the client's intro on one line, opened
  // with "Read more"; "Popular:" links to the curated brand pages.
  const header = main.locator("header");
  const [titleBottom, countTop] = await header.evaluate((h) => [
    h.querySelector("h1")!.getBoundingClientRect().bottom,
    h.querySelector("div:has(> h1) + p")!.getBoundingClientRect().top,
  ]);
  expect(countTop - titleBottom).toBe(4);
  const intro = header.getByTestId("listing-intro");
  await expect(intro).toContainText("Sample intro for the mock store");
  const oneLine = (await intro.boundingBox())!.height;
  expect(oneLine).toBe(22);
  await header.getByRole("button", { name: "Read more" }).click();
  expect((await intro.boundingBox())!.height).toBeGreaterThan(oneLine);
  await expect(header.getByRole("button", { name: "Show less" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  // "Popular:" lists the client's curated brand pages of this category; without any, no row.
  const popular = header.getByRole("navigation", { name: "Popular" });
  if (hasFilterPage("cctv-camera", "dahua")) {
    await expect(popular).toContainText("Popular:");
    await expect(popular.getByRole("link", { name: /^Dahua/ })).toHaveAttribute(
      "href",
      "/cctv-camera/dahua",
    );
  } else {
    await expect(popular).toHaveCount(0);
  }

  // Toolbar: one row 64 high, labels beside 38 px selects, results text, grid / list toggle.
  const toolbar = main.locator("#listing-heading").locator("xpath=..");
  expect((await toolbar.boundingBox())!.height).toBe(64);
  await expect(main.locator("#listing-heading")).toHaveText(/^Showing 1–20 of \d+ results$/);
  for (const name of ["Show:", "Sort by:"]) {
    const select = toolbar.getByLabel(name);
    const label = toolbar.locator("label", { hasText: name });
    const [s, l] = [(await select.boundingBox())!, (await label.boundingBox())!];
    // The box around the select is 38 high with a 6 px radius; the label sits beside it.
    const box = select.locator("xpath=..");
    expect((await box.boundingBox())!.height, name).toBe(38);
    await expect(box).toHaveCSS("border-radius", "6px");
    expect(l.x + l.width, name).toBeLessThanOrEqual(s.x);
    expect(Math.abs(l.y + l.height / 2 - (s.y + s.height / 2)), name).toBeLessThan(1);
  }
  const view = toolbar.getByRole("group", { name: "View" });
  const buttons = await view
    .getByRole("link")
    .evaluateAll((els) => els.map((e) => [e.clientWidth, e.clientHeight]));
  expect(buttons).toEqual([
    [32, 32],
    [32, 32],
  ]);
  await expect(view.getByRole("link", { name: "Grid view" })).toHaveAttribute(
    "aria-current",
    "true",
  );

  // Load more only: "Showing X of Y" and the button on the left edge of the results column. The
  // page links stay in the HTML for crawlers but are visually hidden.
  const showing = main.getByTestId("load-more-showing");
  await expect(showing).toHaveText(/^Showing \d+ of \d+$/);
  expect(Math.round((await showing.boundingBox())!.x)).toBe(
    Math.round((await toolbar.boundingBox())!.x),
  );
  const pagination = main.getByRole("navigation", { name: "Pagination" });
  const page2 = pagination.getByRole("link", { name: "Page 2" });
  await expect(page2).toHaveAttribute("href", /page=2/);
  expect((await page2.boundingBox())!.width).toBeLessThanOrEqual(1);
});

test("desktop: the list view shows one product per row and keeps sort, page and canonical", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop listing");
  await page.goto("/cctv-camera/ip-camera?sort=price_asc&page=2");
  const grid = page.getByTestId("product-grid");
  const names = await grid.getByRole("heading").allTextContents();
  await page.getByRole("group", { name: "View" }).getByRole("link", { name: "List view" }).click();
  await expect(page).toHaveURL(/view=list/);
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(page).toHaveURL(/page=2/);
  // The same products, one per row: photo left, price and Add to Cart on the right.
  expect(await grid.getByRole("heading").allTextContents()).toEqual(names);
  const rows = await grid.locator(":scope > li").evaluateAll((els) =>
    els.map((li) => {
      const box = li.getBoundingClientRect();
      const img = li.querySelector("article > div")!.getBoundingClientRect();
      return {
        left: Math.round(box.left),
        width: Math.round(box.width),
        photo: [img.width, img.height],
      };
    }),
  );
  expect(new Set(rows.map((r) => r.left)).size).toBe(1);
  expect(new Set(rows.map((r) => r.width)).size).toBe(1);
  for (const r of rows) expect(r.photo).toEqual([140, 140]);
  // A layout choice is not another page: same canonical, still indexable.
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /ip-camera\?page=2$/);
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  // Changing the sort keeps the list view; the toggle goes back to the grid.
  await page.getByLabel("Sort by").selectOption("price_desc");
  await expect(page).toHaveURL(/view=list/);
  await page.getByRole("group", { name: "View" }).getByRole("link", { name: "Grid view" }).click();
  await expect(page).not.toHaveURL(/view=/);
});

// Issues 762, 877 and 963. The mock has the launch store's nine top categories, each with a menu
// arrow. Figma's fourteen items fill the row (45:16830); fewer are not spread out to fill it.
test("desktop: the category bar is one row from the left edge, items 2 px apart, from 1024 up", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop header");
  // Bangla labels are wider; the row relies on wrapping rules, so check /bn too.
  for (const [prefix, nav] of [
    ["", "Product categories"],
    ["/bn", "পণ্যের ক্যাটাগরি"],
  ] as const)
    for (const width of [1728, 1440, 1280, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${prefix}/cctv-camera/ip-camera`);
      const tops = await page
        .getByRole("navigation", { name: nav })
        .locator("ul")
        .first()
        .locator(":scope > li")
        .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(tops).toHaveLength(9);
      expect(new Set(tops).size, `rows at ${width}`).toBe(1);
      // No sideways scroll; the first item starts at the content's left edge, the gaps are Figma's
      // 2 px at every width, and the 3 px line still runs across the whole content width.
      const m = await page.evaluate(() => {
        const list = document.querySelector("#category-nav > ul")!;
        const items = [...list.querySelectorAll(":scope > li")].map((e) =>
          e.getBoundingClientRect(),
        );
        const style = getComputedStyle(list);
        const line = getComputedStyle(list, "::after");
        const box = list.getBoundingClientRect();
        const inner = box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return {
          scroll: document.documentElement.scrollWidth - innerWidth,
          start: Math.round(items[0]!.left - box.left - parseFloat(style.paddingLeft)),
          gaps: items.slice(1).map((b, i) => Math.round(b.left - items[i]!.right)),
          end: Math.round(items.at(-1)!.right),
          contentEnd: Math.round(box.right - parseFloat(style.paddingRight)),
          line: [Math.round(parseFloat(line.width)), line.height, Math.round(inner)],
        };
      });
      expect(m.scroll, `sideways scroll at ${width}`).toBe(0);
      expect(m.start, `first item at ${width}`).toBe(0);
      expect(m.gaps, `gaps at ${width}`).toEqual(Array.from({ length: 8 }, () => 2));
      expect(m.end, `last item at ${width}`).toBeLessThanOrEqual(m.contentEnd);
      expect(m.line, `line at ${width}`).toEqual([m.line[2], "3px", m.line[2]]);
    }
});

test("mobile: the first products are on the first screen; chips are one scrolling row", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "mobile listing");
  for (const path of ["/cctv-camera/ip-camera", "/bn/cctv-camera/ip-camera"]) {
    await page.goto(path);
    // Whole card visible (the bottom navigation covers the last 64 px of the screen).
    const box = await page.getByTestId("product-grid").locator(":scope > li").first().boundingBox();
    expect(box!.y + box!.height, path).toBeLessThanOrEqual(page.viewportSize()!.height - 64);
    const chipTops = await page
      .locator("main header nav li")
      .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(chipTops).size, path).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
  }
});

// Owner bug, 5 Dec (T-02 198:1929): without the search index the sidebar showed Availability
// only. Brand and price work from the category's own products, with the index or without it.
test("camera category: Brand and Price Range filters in the sidebar", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto("/cctv-camera/ip-camera");
  const filters = page.getByRole("form", { name: "Filters" });
  const cards = filters.locator(":scope > details > summary");
  expect((await cards.allTextContents()).slice(0, 3)).toEqual([
    "Price Range",
    "Availability",
    "Brand",
  ]);
  // The slider's ends are the category's lowest and highest price (৳1,550 to ৳25,250 in the mock).
  const price = filters.getByRole("group", { name: "Price Range" });
  await expect(price.getByRole("textbox", { name: "Minimum price" })).toHaveValue("1,500");
  await expect(price.getByRole("textbox", { name: "Maximum price" })).toHaveValue("25,300");
  // Every brand of the category with its number of products.
  const brand = filters.getByRole("group", { name: "Brand" });
  expect(
    await brand
      .getByRole("checkbox")
      .evaluateAll((els) => els.map((e) => e.closest("label")?.textContent?.trim())),
  ).toEqual(["Dahua (6)", "EZVIZ (6)", "Hikvision (6)", "Imou (6)", "Uniview (6)"]);

  await brand.getByRole("checkbox", { name: "Dahua (6)" }).check();
  await expect(page).toHaveURL(/brand=dahua/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const titles = () => page.getByTestId("product-grid").getByRole("heading").allTextContents();
  expect(await titles()).toHaveLength(6);
  expect((await titles()).every((t) => t.startsWith("Dahua"))).toBe(true);
  // The other brands stay selectable, and the filter is a chip that can be removed.
  await expect(
    page.getByRole("form", { name: "Filters" }).getByRole("checkbox", { name: "Uniview (6)" }),
  ).toBeVisible();
  const applied = page.getByRole("navigation", { name: "Active filters" });
  await expect(applied.getByRole("link", { name: "Remove filter: Dahua" })).toBeVisible();

  // A price limit on top of the brand.
  await page.waitForLoadState("networkidle");
  const max = page
    .getByRole("form", { name: "Filters" })
    .getByRole("textbox", { name: "Maximum price" });
  await max.fill("6000");
  await max.press("Enter");
  await expect(page).toHaveURL(/price_max=6000/);
  await expect(page).toHaveURL(/brand=dahua/);
  const prices = await page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((els) =>
      els.map((e) => Number(/৳([\d,]+)/.exec(e.textContent ?? "")?.[1]?.replace(/,/g, ""))),
    );
  expect(prices.length).toBeGreaterThan(0);
  expect(prices.every((p) => p <= 6000)).toBe(true);
  expect((await titles()).every((t) => t.startsWith("Dahua"))).toBe(true);
  await page
    .getByRole("navigation", { name: "Active filters" })
    .getByRole("link", { name: "Clear all" })
    .click();
  await expect(page).not.toHaveURL(/brand=|price_m/);
  expect(await titles()).toHaveLength(20);
});

test("camera category on a phone: Brand and Price Range in the filter sheet", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phone filter sheet");
  await page.goto("/cctv-camera/ip-camera");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await expect(sheet.getByRole("slider", { name: "Maximum price" })).toBeVisible();
  await sheet.getByRole("group", { name: "Brand" }).getByText("Dahua", { exact: true }).click();
  await expect(sheet.getByRole("checkbox", { name: "Dahua (6)" })).toBeChecked();
  await sheet.getByRole("button", { name: "Show results", exact: true }).click();
  await expect(page).toHaveURL(/brand=dahua/);
  const titles = await page.getByTestId("product-grid").getByRole("heading").allTextContents();
  expect(titles).toHaveLength(6);
  expect(titles.every((t) => t.startsWith("Dahua"))).toBe(true);
});

// Issue 887: the sidebar is there without the search index too, so the in-stock filter never
// disappears and the grid keeps its 3 columns (T-02 198:2013).
test("desktop: availability is in the filter sidebar and shows as a chip", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto("/cctv-camera/ip-camera?sort=price_desc");
  const filters = page.getByRole("form", { name: "Filters" });
  await expect(page.locator("#listing-heading ~ form").getByRole("checkbox")).toHaveCount(0);
  await filters
    .getByRole("group", { name: "Availability" })
    .getByRole("checkbox", { name: /^In Stock/ })
    .check();
  await expect(page).toHaveURL(/in_stock=1/);
  await expect(page).toHaveURL(/sort=price_desc/);
  await expect(
    page.getByTestId("product-grid").locator('li[data-stock="out_of_stock"]'),
  ).toHaveCount(0);
  expect(
    await page
      .getByTestId("product-grid")
      .evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length),
  ).toBe(3);
  const applied = page.getByRole("navigation", { name: "Active filters" });
  await applied.getByRole("link", { name: "Remove filter: In Stock" }).click();
  await expect(page).not.toHaveURL(/in_stock/);
  await expect(page).toHaveURL(/sort=price_desc/);
});

// Issue 890 (TM-02 198:10812): the sort is in the toolbar beside the Filters button, not in the
// sheet.
test("mobile filter sheet: result count, availability, Clear all; sort in the toolbar", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "mobile sheet");
  await page.goto("/cctv-camera/ip-camera");
  await whenListingHydrated(page);
  await page.getByLabel("Sort by").selectOption("price_asc");
  await page.waitForURL(/sort=price_asc/, { waitUntil: "domcontentloaded" });
  await whenListingHydrated(page);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  // The count of the current results, until a choice changes.
  await expect(sheet.getByRole("button", { name: "Show 30 results" })).toBeVisible();
  await expect(sheet.getByLabel("Sort by")).toHaveCount(0);
  await sheet.getByRole("checkbox", { name: "In stock only" }).check();
  await Promise.all([
    page.waitForURL(/in_stock=1/, { waitUntil: "domcontentloaded" }),
    sheet.getByRole("button", { name: "Show results", exact: true }).click(),
  ]);
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(
    page.getByTestId("product-grid").locator('li[data-stock="out_of_stock"]'),
  ).toHaveCount(0);
  await whenListingHydrated(page);
  await page.getByRole("button", { name: "Filters (1)" }).click();
  await Promise.all([
    page.waitForURL((u) => !u.searchParams.has("in_stock"), { waitUntil: "domcontentloaded" }),
    page.getByRole("dialog", { name: "Filters" }).getByRole("link", { name: "Clear all" }).click(),
  ]);
  await expect(page).toHaveURL(/sort=price_asc/);
});

// Issue 890: phone TM-02 198:10812 and sheet M04 27:15175.
test("mobile listing: short title with the count, 28 px chips, one 38 px toolbar row", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "mobile listing");
  await page.goto("/cctv-camera");
  // Geometry below is exact pixels. Measure after webfonts, not at the first paint (issue 952).
  await page.evaluate(() => document.fonts.ready);
  const main = page.getByRole("main");
  // One line of parents above the title (issue 1640): here, the home page alone.
  await expect(main.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link")).toHaveText([
    "Home",
  ]);
  // The h1 keeps its full text; a phone shows the name, with the count beside it.
  const h1 = main.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText("CCTV Camera Price in Bangladesh");
  expect(await h1.innerText()).toBe("CCTV Camera");
  await expect(main.getByTestId("listing-count")).toHaveText("(30)");
  await expect(h1).toHaveCSS("font-size", "24px");
  const box = async (l: ReturnType<typeof main.locator>) => (await l.boundingBox())!;
  const title = await box(h1);
  const chip = await box(main.locator("header nav a").first());
  const filter = await box(main.getByRole("button", { name: "Filters", exact: true }));
  const sort = await box(main.getByLabel("Sort by").locator("xpath=.."));
  const toggle = await box(main.getByRole("link", { name: "List view" }));
  const grid = await box(page.getByTestId("product-grid"));
  expect(chip.height).toBe(28);
  expect([filter.height, sort.height]).toEqual([38, 38]);
  expect([toggle.width, toggle.height]).toEqual([34, 34]);
  // One row; 16 px between the title, the chips, the toolbar and the products.
  expect(new Set([filter.y, sort.y]).size).toBe(1);
  expect(chip.y - (title.y + title.height)).toBe(16);
  expect(filter.y - (chip.y + chip.height)).toBe(16);
  expect(grid.y - (filter.y + filter.height)).toBe(16);

  // The toggle switches to one product per row and back.
  await main.getByRole("link", { name: "List view" }).click();
  await expect(page).toHaveURL(/view=list/);
  const cards = await page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((els) => els.slice(0, 3).map((e) => Math.round(e.getBoundingClientRect().left)));
  expect(new Set(cards).size).toBe(1);
  await main.getByRole("link", { name: "Grid view" }).click();
  await expect(page).not.toHaveURL(/view=/);
});

test("mobile filter sheet: handle, 24 px title, red Clear all, Reset and Show results", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "mobile sheet");
  await page.goto("/cctv-camera/ip-camera?in_stock=1");
  await page.getByRole("button", { name: "Filters (1)" }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await expect(sheet.getByRole("heading", { name: "Filters" })).toHaveCSS("font-size", "24px");
  const clear = sheet.getByRole("link", { name: "Clear all" });
  // status-danger-text, light (issue 2400: #D12323, AA on its background).
  await expect(clear).toHaveCSS("color", "rgb(209, 35, 35)");
  const dialog = (await sheet.boundingBox())!;
  const handle = (await sheet.locator("span[aria-hidden]").first().boundingBox())!;
  const title = (await sheet.getByRole("heading", { name: "Filters" }).boundingBox())!;
  const clearBox = (await clear.boundingBox())!;
  expect([handle.width, handle.height]).toEqual([40, 4]);
  expect([handle.x - dialog.x, handle.y - dialog.y]).toEqual([20, 20]);
  expect(title.y - (handle.y + handle.height)).toBe(14);
  expect(Math.round(dialog.x + dialog.width - (clearBox.x + clearBox.width))).toBe(20);
  const reset = sheet.getByRole("link", { name: "Reset" });
  const show = sheet.getByRole("button", { name: /^Show \d+ results$/ });
  expect((await reset.boundingBox())!.height).toBe(50);
  expect((await show.boundingBox())!.height).toBe(48);
  // Focus lands on the heading, never on the destructive "Clear all" (#977 review).
  await expect(sheet.getByRole("heading", { name: "Filters" })).toBeFocused();
  await expect(clear).not.toBeFocused();
  // Tab reaches the keyboard-only Close button, which closes and returns focus to the opener.
  const close = sheet.getByRole("button", { name: "Close", exact: true });
  for (let i = 0; i < 5 && !(await close.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: "Filters (1)" })).toBeFocused();
  // Esc closes (the design has no close button).
  await page.getByRole("button", { name: "Filters (1)" }).click();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await page.getByRole("button", { name: "Filters (1)" }).click();
  await page.getByRole("dialog", { name: "Filters" }).getByRole("link", { name: "Reset" }).click();
  await expect(page).not.toHaveURL(/in_stock/);
});

// Issue 890 (TT-02 255:32890).
test("tablet listing: title on the page, one row of Filters, chips and sort", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "tablet layout, run in the desktop project");
  await page.setViewportSize({ width: 834, height: 1100 });
  await page.goto("/cctv-camera");
  const main = page.getByRole("main");
  const h1 = main.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText("CCTV Camera Price in Bangladesh");
  await expect(h1).toHaveCSS("font-size", "24px");
  // No white card behind the title.
  await expect(main.locator("header")).toHaveCSS("border-top-width", "0px");
  const filters = (await main.getByRole("button", { name: "Filters", exact: true }).boundingBox())!;
  const chip = (await main.locator("#listing-heading ~ nav a").first().boundingBox())!;
  const sort = (await main.getByLabel("Sort by").boundingBox())!;
  expect(filters.height).toBe(41);
  expect(chip.height).toBe(36);
  const mid = (b: { y: number; height: number }) => b.y + b.height / 2;
  expect(Math.abs(mid(chip) - mid(filters))).toBeLessThanOrEqual(1);
  expect(Math.abs(mid(sort) - mid(filters))).toBeLessThanOrEqual(1);
  expect(filters.x).toBeLessThan(chip.x);
  expect(chip.x).toBeLessThan(sort.x);
  // The header's own chip row is the phone and desktop one.
  await expect(main.locator("header nav").first()).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

test("wrong parent path redirects to the one canonical URL", async ({ request }) => {
  const res = await request.get("/ip-camera", { maxRedirects: 0 });
  expect(res.status()).toBe(308);
  expect(res.headers().location).toBe("/cctv-camera/ip-camera");
});

test("Bangla listing: Bangla UI, Latin digits", async ({ page }) => {
  await page.goto("/bn/cctv-camera/ip-camera");
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await expect(page.locator("main header")).not.toContainText(/[০-৯]/);
  await expect(page.locator("main header")).toContainText("30টি পণ্য");
});

// Issue 976 (T-02 198:1879): category note chip (locale-specific), real "Prices updated" pill
// (hidden when >30 days or unknown), and the link to the full price list (issue 167).
test("desktop: category note chip per locale, Prices updated pill and price list link", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop header chips");

  // cctv-camera: EN & BN notes, updated today, has price table.
  await page.goto("/cctv-camera");
  const header = page.locator("main header");
  await expect(header.getByTestId("category-note")).toHaveText(
    "Sample category note for the mock store",
  );
  await expect(header.getByTestId("prices-updated-pill")).toHaveText(pricesUpdated(0));
  const jump = header.getByTestId("price-list-link");
  await expect(jump).toHaveAttribute("href", "/price-list/cctv-camera");
  await expect(jump).toContainText("See the full price list");

  await page.goto("/bn/cctv-camera");
  await expect(page.getByTestId("category-note")).toHaveText("মক স্টোরের জন্য নমুনা ক্যাটাগরি নোট");
  await expect(page.getByTestId("prices-updated-pill")).toHaveText(pricesUpdated(0, "bn"));
  await expect(page.getByTestId("price-list-link")).toContainText("সম্পূর্ণ দামের তালিকা দেখুন");
  await expect(page.getByTestId("price-list-link")).toHaveAttribute(
    "href",
    "/bn/price-list/cctv-camera",
  );

  // recorder: EN-only note (must NOT fall back to EN on /bn), updated 3 days ago (Latin digits).
  await page.goto("/recorder");
  await expect(page.getByTestId("category-note")).toHaveText("Sample English-only category note");
  await expect(page.getByTestId("prices-updated-pill")).toHaveText(pricesUpdated(3));

  await page.goto("/bn/recorder");
  await expect(page.getByTestId("category-note")).toHaveCount(0);
  await expect(page.getByTestId("prices-updated-pill")).toHaveText(pricesUpdated(3, "bn"));
  await expect(page.locator("main header")).not.toContainText(/[০-৯]/);

  // ip-camera: no note set, updated today.
  await page.goto("/cctv-camera/ip-camera");
  await expect(page.getByTestId("category-note")).toHaveCount(0);
  await expect(page.getByTestId("prices-updated-pill")).toHaveText(pricesUpdated(0));

  // accessories/cable-connectors: >30 days old -> pill hidden, price-list link still shown.
  await page.goto("/accessories/cable-connectors");
  await expect(page.getByTestId("prices-updated-pill")).toHaveCount(0);
  await expect(page.getByTestId("price-list-link")).toBeVisible();

  // storage: empty category (unknown date + no price table) -> neither pill nor link renders.
  await page.goto("/storage");
  await expect(page.getByTestId("category-note")).toHaveCount(0);
  await expect(page.getByTestId("prices-updated-pill")).toHaveCount(0);
  await expect(page.getByTestId("price-list-link")).toHaveCount(0);
});

test("desktop: ticking a brand keeps the scroll position and the sidebar state", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto("/cctv-camera/ip-camera");
  const filters = page.getByRole("form", { name: "Filters" });
  await filters.getByPlaceholder("Search brand").fill("dah");
  await page.mouse.wheel(0, 500);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  const before = await page.evaluate(() => window.scrollY);
  await filters.getByRole("group", { name: "Brand" }).getByRole("checkbox").first().check();
  await expect(page).toHaveURL(/brand=/);
  await expect(page.getByTestId("listing-results")).toHaveAttribute("aria-busy", "false");
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThanOrEqual(50);
  // The sidebar was not remounted: the brand search keeps what was typed.
  await expect(filters.getByPlaceholder("Search brand")).toHaveValue("dah");
});

test("list view: Add to Cart is never clipped, in EN and বাংলা, on every width", async ({
  page,
}) => {
  for (const prefix of ["", "/bn"]) {
    await page.goto(`${prefix}/cctv-camera/ip-camera?view=list`);
    const buttons = page.getByTestId("product-grid").locator('button[type="submit"]:visible');
    expect(await buttons.count()).toBeGreaterThan(0);
    const clipped = await buttons.evaluateAll(
      (els) => els.filter((b) => b.scrollWidth > b.clientWidth).length,
    );
    expect(clipped).toBe(0);
    // Quick view: never a pill over the thumbnail. Mouse desktops get a small button under the
    // price; phones and tablets have none.
    const quick = page.getByRole("button", { name: /^(Quick view|এক নজরে দেখুন):/ });
    if (page.viewportSize()!.width >= 1024) {
      expect(await quick.count()).toBeGreaterThan(0);
      const photo = await page.locator("article > div").first().boundingBox();
      const btn = (await quick.first().boundingBox())!;
      expect(btn.x).toBeGreaterThan(photo!.x + photo!.width);
    } else {
      await expect(quick).toHaveCount(0);
    }
  }
});

test("desktop: removing an applied filter chip keeps the scroll position", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto("/cctv-camera/ip-camera");
  await page
    .getByRole("form", { name: "Filters" })
    .getByRole("checkbox", { name: /^Dahua/ })
    .check();
  await expect(page).toHaveURL(/brand=/);
  await page.evaluate(() => window.scrollTo(0, 400));
  const before = await page.evaluate(() => window.scrollY);
  await page
    .getByRole("link", { name: /^Remove/ })
    .first()
    .click();
  await expect(page).not.toHaveURL(/brand=/);
  await expect(page.getByTestId("listing-results")).toHaveAttribute("aria-busy", "false");
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThanOrEqual(50);
});
