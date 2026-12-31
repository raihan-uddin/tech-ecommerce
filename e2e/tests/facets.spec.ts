import { expect, test } from "@playwright/test";

// Facet filters (#156-#159) on the mock Meilisearch endpoint: start the storefront with
// MEILISEARCH_HOST=<mock url> MEILISEARCH_SEARCH_KEY=<any> and run with E2E_MEILI=1. Without
// Meilisearch the listings use the Store API fallback (no facets), covered by category.spec.ts.
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !process.env.E2E_MEILI,
  "needs E2E_BASE_URL, E2E_MOCK=1 and E2E_MEILI=1",
);

const IP = "/cctv-camera/ip-camera";

test("desktop sidebar: brand filter, chip, noindex, Clear all", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto(IP);
  const filters = page.getByRole("form", { name: "Filters" });
  await expect(filters.getByRole("group", { name: "Brand" })).toBeVisible();
  await expect(filters.getByRole("group", { name: "Resolution" })).toBeVisible();
  await filters.getByRole("checkbox", { name: /^Dahua \(\d+\)$/ }).check();
  await expect(page).toHaveURL(/brand=dahua/);
  // Disjunctive counts: the other brands stay selectable after one is checked.
  await expect(
    page
      .getByRole("form", { name: "Filters" })
      .getByRole("checkbox", { name: /^Uniview \(\d+\)$/ }),
  ).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const titles = await page.getByTestId("product-grid").getByRole("heading").allTextContents();
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.every((t) => t.startsWith("Dahua"))).toBe(true);
  const applied = page.getByRole("navigation", { name: "Active filters" });
  await expect(applied.getByRole("link", { name: "Remove filter: Dahua" })).toBeVisible();
  await applied.getByRole("link", { name: "Clear all" }).click();
  await expect(page).not.toHaveURL(/brand=/);
});

// Issue 887 (T-02 198:1929, F-02b 252:43209).
test("desktop sidebar: a card per group, collapse, brand search, chips, 3-column grid", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto(IP);
  const filters = page.getByRole("form", { name: "Filters" });
  const cards = filters.locator(":scope > details");
  expect(await cards.locator("summary").allTextContents()).toEqual([
    "Price Range",
    "Availability",
    "Brand",
    "Resolution",
    "Lens",
    "Audio",
  ]);
  const boxes = await cards.evaluateAll((els) =>
    els.map((e) => {
      const b = e.getBoundingClientRect();
      return { w: b.width, top: b.top, bottom: b.bottom, padding: getComputedStyle(e).padding };
    }),
  );
  for (const [i, b] of boxes.entries()) {
    expect(b.w).toBe(280);
    expect(b.padding).toBe("18px");
    if (i) expect(b.top - boxes[i - 1]!.bottom).toBe(12);
  }
  // Checkbox rows are 12 px apart.
  const rows = await filters
    .getByRole("group", { name: "Brand" })
    .locator("label:has(input[type=checkbox])")
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((b) => [b.top, b.bottom]));
  expect(rows.length).toBeGreaterThan(1);
  expect(rows[1]![0]! - rows[0]![1]!).toBe(12);
  // The grid beside the sidebar: 3 columns, 896 wide at 1440.
  const grid = await page.getByTestId("product-grid").evaluate((e) => ({
    w: e.getBoundingClientRect().width,
    cols: getComputedStyle(e).gridTemplateColumns.split(" ").length,
  }));
  expect(grid).toEqual({ w: 896, cols: 3 });

  // Collapse and open again with the minus / plus toggle.
  const brand = filters.getByRole("group", { name: "Brand" });
  await cards.nth(2).locator("summary").click();
  await expect(brand).toBeHidden();
  await cards.nth(2).locator("summary").click();
  await expect(brand).toBeVisible();

  // The brand search narrows the list and never submits the form.
  const search = brand.getByRole("searchbox", { name: "Search brand" });
  await search.fill("uni");
  await expect(brand.getByRole("checkbox", { name: /^Uniview/ })).toBeVisible();
  await expect(brand.getByRole("checkbox", { name: /^Dahua/ })).toBeHidden();
  await expect(brand.getByText(/^1 of 5 match “uni”$/)).toBeVisible();
  await search.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${IP}$`));

  // A facet whose definition asks for chips is a row of pills; ticking one filters.
  await filters.getByRole("group", { name: "Lens" }).getByText("2.8 mm", { exact: true }).click();
  await expect(page).toHaveURL(/attr_lens=2\.8(?:\+|%20)mm/);
  await expect(
    page.getByRole("form", { name: "Filters" }).locator("details", { hasText: "Lens" }),
  ).toContainText("1 selected");
});

test("desktop sidebar: availability and price range are filters with chips", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto(`${IP}?sort=price_asc`);
  const filters = page.getByRole("form", { name: "Filters" });
  await filters.getByRole("checkbox", { name: /^In Stock \(\d+\)$/ }).check();
  await expect(page).toHaveURL(/in_stock=1/);
  await expect(page).toHaveURL(/sort=price_asc/);
  const applied = page.getByRole("navigation", { name: "Active filters" });
  await expect(applied.getByRole("link", { name: "Remove filter: In Stock" })).toBeVisible();

  // The slider's ends are the listing's lowest and highest price; a changed end is the filter.
  const price = page.getByRole("form", { name: "Filters" }).getByRole("group", {
    name: "Price Range",
  });
  const max = price.getByRole("textbox", { name: "Maximum price" });
  // In stock: ৳2,350 to ৳24,450 in the mock, widened to whole steps of 100.
  await expect(price.getByRole("textbox", { name: "Minimum price" })).toHaveValue("2,300");
  // The page has just reloaded: the field is interactive once it has hydrated.
  await page.waitForLoadState("networkidle");
  await max.fill("5000");
  await max.press("Enter");
  await expect(page).toHaveURL(/price_max=5000/);
  await expect(page).not.toHaveURL(/price_min/);
  await expect(page).toHaveURL(/in_stock=1/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const prices = await page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((els) =>
      els.map((e) => Number(/৳([\d,]+)/.exec(e.textContent ?? "")?.[1]?.replace(/,/g, ""))),
    );
  expect(prices.length).toBeGreaterThan(0);
  expect(prices.every((p) => p <= 5000)).toBe(true);
  // The ends stay the whole listing's, so the range can be widened again.
  await expect(
    page.getByRole("form", { name: "Filters" }).getByRole("slider", { name: "Maximum price" }),
  ).toHaveAttribute("max", "24500");
  // The row sits under the toolbar: label, chips, then a red Clear all that removes everything.
  const row = page.getByRole("navigation", { name: "Active filters" });
  await expect(row).toContainText("Active filters:");
  await expect(row.getByRole("link", { name: "Remove filter: Up to ৳5,000" })).toBeVisible();
  const toolbarBottom = await page
    .locator("#listing-heading")
    .evaluate((e) => e.parentElement!.getBoundingClientRect().bottom);
  expect(Math.round((await row.boundingBox())!.y - toolbarBottom)).toBe(16);
  await row.getByRole("link", { name: "Remove filter: Up to ৳5,000" }).click();
  await expect(page).not.toHaveURL(/price_max/);
  await expect(page).toHaveURL(/in_stock=1/);
  await page
    .getByRole("navigation", { name: "Active filters" })
    .getByRole("link", { name: "Clear all" })
    .click();
  await expect(page).not.toHaveURL(/in_stock|price_m/);
  await expect(page).toHaveURL(/sort=price_asc/);
});

// Issue 1983: the boxes kept their own state when the list changed without them.
test("the filter boxes follow the list: Back, Forward, a removed chip, Clear all", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop sidebar");
  await page.goto(IP);
  const filters = page.getByRole("form", { name: "Filters" });
  const stock = filters.getByRole("checkbox", { name: /^In Stock/ });
  const dahua = filters.getByRole("checkbox", { name: /^Dahua/ });
  const lens = filters.getByRole("checkbox", { name: /^2\.8 mm/ });
  const chip = (name: string) =>
    page.getByRole("navigation", { name: "Active filters" }).getByRole("link", { name });

  await stock.click();
  await expect(chip("Remove filter: In Stock")).toBeVisible();
  await expect(stock).toBeChecked();
  await expect(stock).toBeFocused();
  await dahua.click();
  await expect(chip("Remove filter: Dahua")).toBeVisible();
  await expect(dahua).toBeFocused();

  await page.goBack();
  await expect(chip("Remove filter: Dahua")).toHaveCount(0);
  await expect(dahua).not.toBeChecked();
  await expect(stock).toBeChecked();
  await page.goBack();
  await expect(chip("Remove filter: In Stock")).toHaveCount(0);
  await expect(stock).not.toBeChecked();
  await page.goForward();
  await expect(chip("Remove filter: In Stock")).toBeVisible();
  await expect(stock).toBeChecked();

  await chip("Remove filter: In Stock").click();
  await expect(chip("Remove filter: In Stock")).toHaveCount(0);
  await expect(stock).not.toBeChecked();

  // A chip of the other kind; the next choice sends only what is ticked.
  await lens.focus();
  await page.keyboard.press("Space");
  await expect(chip("Remove filter: 2.8 mm")).toBeVisible();
  await expect(lens).toBeFocused();
  await expect(page).not.toHaveURL(/in_stock|brand/);
  await chip("Clear all").click();
  await expect(page).not.toHaveURL(/attr_lens/);
  await expect(lens).not.toBeChecked();
});

test("the sort select follows the list after Back and Forward", async ({ page }) => {
  await page.goto(IP);
  await page.waitForLoadState("networkidle");
  const sort = page.getByLabel("Sort by");
  const first = await sort.inputValue();
  await sort.selectOption("price_asc");
  await expect(page).toHaveURL(/sort=price_asc/);
  await page.goBack();
  await expect(page).not.toHaveURL(/sort=/);
  await expect(sort).toHaveValue(first);
  await page.goForward();
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(sort).toHaveValue("price_asc");
});

test("spec facet: resolution with unit label; sort and in-stock keep the filter", async ({
  page,
}) => {
  await page.goto(`${IP}?attr_resolution_mp=3&sort=price_asc&in_stock=1`);
  const grid = page.getByTestId("product-grid");
  const titles = await grid.getByRole("heading").allTextContents();
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.every((t) => t.includes("-3MP"))).toBe(true);
  await expect(grid.locator('li[data-stock="out_of_stock"]')).toHaveCount(0);
  await expect(
    page
      .getByRole("navigation", { name: "Active filters" })
      .getByRole("link", { name: "Remove filter: 3 MP" }),
  ).toBeVisible();
  // The toolbar form carries the filter, so changing sort keeps it.
  await expect(page.locator('input[type="hidden"][name="attr_resolution_mp"]').first()).toHaveValue(
    "3",
  );
});

test("unknown attribute keys and junk brands are ignored", async ({ page }) => {
  const res = await page.goto(`${IP}?attr_cost=1&brand=Bad%20Brand`);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("navigation", { name: "Active filters" })).toHaveCount(0);
});

test("mobile: Filters button opens the sheet; Show results applies", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile sheet");
  await page.goto(IP);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await expect(sheet.getByRole("button", { name: "Show 30 results" })).toBeVisible();
  // Each facet group is a row of chips (M04 27:15259); the price slider is there too.
  await expect(sheet.getByRole("slider", { name: "Maximum price" })).toBeVisible();
  const uniview = sheet.getByRole("group", { name: "Brand" }).getByText("Uniview", { exact: true });
  expect((await uniview.boundingBox())!.height).toBe(30);
  await uniview.click();
  await expect(sheet.getByRole("checkbox", { name: /^Uniview \(\d+\)$/ })).toBeChecked();
  await sheet.getByRole("checkbox", { name: "In stock only" }).check();
  await sheet.getByRole("button", { name: "Show results", exact: true }).click();
  await expect(page).toHaveURL(/brand=uniview/);
  await expect(page).toHaveURL(/in_stock=1/);
  // Brand + availability; Clear all in the sheet removes both (issue 762).
  await page.getByRole("button", { name: "Filters (2)" }).click();
  await page
    .getByRole("dialog", { name: "Filters" })
    .getByRole("link", { name: "Clear all" })
    .click();
  await expect(page).not.toHaveURL(/brand=|in_stock/);
});

// Issue 891 (T-04 198:4927).
test("search page: title, category tabs with counts, 260 px sidebar, one sort, list rows", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop search");
  await page.goto("/search?q=camera");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Search results for “camera”");
  // Tabs: All, then each sub-category with results (issue 979); the counts add up.
  const tabs = main.getByRole("navigation", { name: "Category" });
  await expect(tabs.getByRole("link", { name: /^All \(\d+\)$/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  const labels = await tabs.getByRole("link").allTextContents();
  expect(labels.length).toBeGreaterThan(1);
  const n = (label: string) => Number(/\((\d+)\)$/.exec(label)![1]);
  expect(labels.slice(1).reduce((sum, l) => sum + n(l), 0)).toBe(n(labels[0]!));
  const tabBox = (await tabs.getByRole("link").first().boundingBox())!;
  expect(tabBox.height).toBe(36);

  // Sidebar 260 wide, starting with a Category card of the same links.
  const filters = page.getByRole("form", { name: "Filters" });
  expect((await filters.boundingBox())!.width).toBe(260);
  expect(await filters.locator(":scope > details > summary").allTextContents()).toEqual([
    "Category",
    "Price Range",
    "Availability",
    "Brand",
  ]);

  // Toolbar: one row 64 high, one select (sort), no page-size select.
  const toolbar = main.locator("section > div").first();
  expect((await toolbar.boundingBox())!.height).toBe(64);
  await expect(toolbar.locator("select")).toHaveCount(1);
  await expect(toolbar.getByLabel("Sort by")).toHaveValue("recommended");

  // Results are rows: 916 wide, photo 150x120 left, price 24 px in the right column.
  const rows = await page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((els) =>
      els.slice(0, 4).map((li) => {
        const img = li.querySelector("article > div")!.getBoundingClientRect();
        const price = li.querySelector("article .tabular-nums");
        return {
          width: li.getBoundingClientRect().width,
          photo: [img.width, img.height],
          price: price ? getComputedStyle(price).fontSize : null,
        };
      }),
    );
  for (const r of rows) {
    expect(r.width).toBe(916);
    expect(r.photo).toEqual([140, 140]);
    if (r.price) expect(r.price).toBe("24px");
  }

  // A tab limits the results. The header's category select offers top-level categories only
  // (issue 979): it shows "All" for a sub-category, and the category itself for a top-level one.
  await tabs.getByRole("link").nth(1).click();
  await expect(page).toHaveURL(/category=ip-camera/);
  await expect(page).toHaveURL(/q=camera/);
  await expect(
    page.getByRole("navigation", { name: "Category" }).getByRole("link", { name: /^All \(\d+\)$/ }),
  ).not.toHaveAttribute("aria-current", "true");
  const select = page
    .getByRole("banner")
    .getByRole("combobox", { name: /categor/i })
    .first();
  await expect(select.locator("option:checked")).toHaveText("All");
  await page.goto("/search?q=camera&category=cctv-camera");
  await expect(select.locator("option:checked")).toHaveText("CCTV Camera");
});

test("search: brand facet on results; Bangla labels on /bn", async ({ page }) => {
  await page.goto("/search?q=camera&brand=imou");
  const titles = await page.getByTestId("product-grid").getByRole("heading").allTextContents();
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.every((t) => t.startsWith("Imou"))).toBe(true);
  await page.goto(`/bn${IP}?attr_audio=true`);
  await expect(
    page.getByRole("navigation", { name: "যেসব ফিল্টার দেওয়া আছে" }).getByText("হ্যাঁ"),
  ).toBeVisible();
});
