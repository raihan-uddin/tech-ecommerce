import { expect, test } from "@playwright/test";

// Category listing smoke (#146-#150). Needs the mock Store API (E2E_MOCK=1): 30 IP cameras +
// 6 NVRs with mixed stock, call-for-price and no-photo products.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

test("sub-category page: H1, breadcrumb, JSON-LD, in-stock first, self-canonical", async ({
  page,
}) => {
  const res = await page.goto("/cctv-camera/ip-camera");
  expect(res?.status()).toBe(200);
  // No "(Month Year)" until a real "prices updated" stamp exists.
  await expect(page).toHaveTitle(/^IP Camera Price in Bangladesh \| /);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("IP Camera Price in Bangladesh");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link")).toHaveCount(
    2,
  );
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
    h.querySelector("h1 + p")!.getBoundingClientRect().top,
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
  const popular = header.getByRole("navigation", { name: "Popular" });
  await expect(popular).toContainText("Popular:");
  await expect(popular.getByRole("link", { name: /^Dahua/ })).toHaveAttribute(
    "href",
    "/cctv-camera/dahua",
  );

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

  // Pagination: on the left edge of the results column, 16 px arrows.
  const pagination = main.getByRole("navigation", { name: "Pagination" });
  expect((await pagination.boundingBox())!.x).toBe((await toolbar.boundingBox())!.x);
  expect(
    await pagination
      .locator("svg")
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width)),
  ).toEqual([16, 16]);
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
  for (const r of rows) expect(r.photo).toEqual([150, 120]);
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
  for (const width of [1728, 1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/cctv-camera/ip-camera");
    const tops = await page
      .getByRole("navigation", { name: "Product categories" })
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
      const items = [...list.querySelectorAll(":scope > li")].map((e) => e.getBoundingClientRect());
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

// Issue 887: the sidebar is there without the search index too (availability only), so the
// in-stock filter never disappears and the grid keeps its 3 columns (T-02 198:2013).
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

test("mobile filter sheet: result count, sort and availability, Clear all", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "mobile sheet");
  await page.goto("/cctv-camera/ip-camera");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  // The count of the current results, until a choice changes.
  await expect(sheet.getByRole("button", { name: "Show 30 results" })).toBeVisible();
  await sheet.getByLabel("Sort by").selectOption("price_asc");
  await sheet.getByRole("checkbox", { name: "In stock only" }).check();
  await sheet.getByRole("button", { name: "Show results", exact: true }).click();
  await expect(page).toHaveURL(/in_stock=1/);
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(
    page.getByTestId("product-grid").locator('li[data-stock="out_of_stock"]'),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Filters (1)" }).click();
  await page
    .getByRole("dialog", { name: "Filters" })
    .getByRole("link", { name: "Clear all" })
    .click();
  await expect(page).not.toHaveURL(/in_stock/);
  await expect(page).toHaveURL(/sort=price_asc/);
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
