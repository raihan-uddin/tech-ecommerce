import { expect, test } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Search results page (#163) on the mock Store API (E2E_MOCK=1): core `q` matches titles.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

// Issue 1275: the suggestions are the same for everyone, so the edge may keep them; the query is
// the only thing that varies, whatever its spacing or case.
test("search suggest: edge-cacheable headers, no cookie, one answer per normalised query", async ({
  request,
}) => {
  const a = await request.get("/api/search/suggest?q=dahua&locale=en");
  expect(a.status()).toBe(200);
  expect(a.headers()["cache-control"]).toBe("public, max-age=60, stale-while-revalidate=600");
  // Issue 162: how long the origin took, and the search part of it.
  expect(a.headers()["server-timing"]).toMatch(/^total;dur=[\d.]+(, (search;dur=[\d.]+|memo))?$/);
  expect(a.headers()["set-cookie"]).toBeUndefined();
  expect(a.headers()["vary"] ?? "").not.toMatch(/cookie|authorization/i);
  const b = await request.get("/api/search/suggest?q=%20%20DAHUA%20&locale=en", {
    headers: { cookie: "medusa_cart_id=cart_x; tn_consent=granted" },
  });
  expect(await b.json()).toEqual(await a.json());
});

test("header search lands on results: noindex, count, in stock first", async ({ page }) => {
  await page.goto("/");
  // Desktop and mobile headers each have a search box; use the one on screen.
  const box = page.locator('input[name="q"]:visible').first();
  await box.fill("dahua");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=dahua$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Search results for “dahua”");
  await expect(page.locator("main header").getByText("8 products", { exact: true })).toBeVisible();
  const states = await page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-stock")));
  expect(states).toHaveLength(8);
  expect(states.slice(states.indexOf("out_of_stock")).every((s) => s === "out_of_stock")).toBe(
    true,
  );
});

test("sort and availability keep the query", async ({ page }) => {
  await page.goto("/search?q=dahua&in_stock=1&sort=price_asc");
  const grid = page.getByTestId("product-grid");
  await expect(grid.locator('li[data-stock="out_of_stock"]')).toHaveCount(0);
  // Every listing form (toolbar, and the filter sidebar with Meilisearch) keeps q.
  const kept = page.locator('input[type="hidden"][name="q"]');
  expect(await kept.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual(
    expect.arrayContaining(["dahua"]),
  );
  expect(await kept.count()).toBeGreaterThan(0);
});

test("zero results: message and Request this product with the query", async ({ page }) => {
  await page.goto("/search?q=zzqx-unknown");
  await expect(
    page.getByRole("heading", { name: "No products found for “zzqx-unknown”" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Request this product" }).click();
  const dialog = page.getByRole("dialog", { name: "Request this product" });
  await expect(dialog.getByLabel("Product name or model")).toHaveValue("zzqx-unknown");
});

test("empty query: prompt, no results list; bad page is 404", async ({ page, request }) => {
  await page.goto("/search");
  await expect(page.getByText("Type a product name, brand or model number")).toBeVisible();
  await expect(page.getByTestId("product-grid")).toHaveCount(0);
  expect((await request.get("/search?q=dahua&page=99")).status()).toBe(404);
});

test("/bn search page in Bangla", async ({ page }) => {
  await page.goto("/bn/search?q=dahua");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("“dahua”-এর খোঁজের ফলাফল");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("header category select: only that category's results; an unknown category means All", async ({
  page,
  isMobile,
}) => {
  // 8 products match "dahua": 6 IP cameras and 2 recorders.
  if (!isMobile) {
    await page.goto("/");
    const form = page.locator('form[role="search"]:visible').first();
    await form.getByRole("combobox", { name: "Search in category" }).selectOption("recorder");
    await form.locator('input[name="q"]').fill("dahua");
    await form.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/search\?category=recorder&q=dahua$/);
  } else {
    await page.goto("/search?category=recorder&q=dahua");
  }
  const titles = page.getByTestId("product-grid").locator(":scope > li h2");
  await expect(page.locator("main header").getByText("2 products", { exact: true })).toBeVisible();
  await expect(titles).toHaveCount(2);
  for (const title of await titles.allInnerTexts())
    expect(title).toContain("Network Video Recorder");
  // Sort and page links keep the category.
  await expect(page.locator('main form input[name="category"]').first()).toHaveValue("recorder");

  // The header's select shows the category the results are limited to (issue 891); choosing
  // "All" again sends no category at all.
  if (!isMobile) {
    const form = page.locator('form[role="search"]:visible').first();
    const select = form.getByRole("combobox", { name: "Search in category" });
    await expect(select).toHaveValue("recorder");
    await select.selectOption("");
    await form.locator('input[name="q"]').fill("dahua");
    await form.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/search\?q=dahua$/);
    await expect(
      page.locator("main header").getByText("8 products", { exact: true }),
    ).toBeVisible();
  }

  await page.goto("/search?q=dahua&category=bogus");
  await expect(page.locator("main header").getByText("8 products", { exact: true })).toBeVisible();
  await expect(page.locator('main form input[name="category"]')).toHaveCount(0);
});

// Issue 876 (T-04 198:5037, M05 27:15325): the header's suggestions panel.
test("search suggestions: products, see all, keyboard, recent searches", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop panel");
  await page.goto("/");
  const field = page.locator('form[role="search"]:visible input[name="q"]').first();
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await field.click();
  await field.pressSequentially("dahua");
  const panel = page.getByRole("listbox", { name: "Search suggestions" });
  await expect(panel).toBeVisible();
  await expect(field).toHaveAttribute("aria-expanded", "true");
  // The full-screen overlay and its back arrow are for phones only (issue 981).
  await expect(page.getByRole("button", { name: "Close search" })).toHaveCount(0);
  await expect(page.locator('form[role="search"][data-overlay]')).toHaveCount(0);
  // The first four products with their prices, then "See all" with the real total.
  const products = panel.getByRole("option").filter({ hasText: /^Dahua / });
  await expect(products).toHaveCount(4);
  await expect(products.first()).toContainText("৳");
  expect((await products.first().boundingBox())!.height).toBe(60);
  const all = panel.getByRole("option", { name: "See all 8 results for “dahua”" });
  await expect(all).toHaveAttribute("href", "/search?q=dahua");
  // Screen readers hear that results arrived (live region outside the listbox).
  const status = page.locator('form[role="search"]:visible [role="status"]').first();
  await expect(status).toHaveText("See all 8 results for “dahua”");
  // Under the search bar, inside the page.
  const [box, form] = await Promise.all([
    panel.boundingBox(),
    page.locator('form[role="search"]:visible').first().boundingBox(),
  ]);
  expect(box!.y).toBeGreaterThanOrEqual(form!.y + form!.height);
  expect(box!.y - (form!.y + form!.height)).toBeLessThanOrEqual(8);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1440);
  // The panel takes the search bar's own left and right edges, at 1440 and at 1024.
  const edges = async () => {
    const [p, f] = await Promise.all([
      panel.boundingBox(),
      page.locator('form[role="search"]:visible').first().boundingBox(),
    ]);
    return { panel: [p!.x, p!.x + p!.width], bar: [f!.x, f!.x + f!.width] };
  };
  const wide = await edges();
  expect(wide.panel).toEqual(wide.bar);
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect.poll(async () => (await edges()).bar[0]).not.toBe(wide.bar[0]);
  const narrow = await edges();
  expect(narrow.panel).toEqual(narrow.bar);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(async () => (await edges()).panel).toEqual(wide.bar);
  expect(await axeViolations(page)).toEqual([]);

  // Arrow keys move through the rows; Enter opens the chosen one.
  await field.press("ArrowDown");
  const first = panel.getByRole("option").first();
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(field).toHaveAttribute("aria-activedescendant", (await first.getAttribute("id"))!);
  await field.press("ArrowUp");
  await expect(all).toHaveAttribute("aria-selected", "true");
  await field.press("Escape");
  await expect(panel).toBeHidden();
  // No match: the status says so.
  await field.fill("zzqx-unknown");
  await expect(status).toHaveText("No products found.");
  await field.fill("dahua");
  await expect(status).toHaveText("See all 8 results for “dahua”");
  // The first row is a category with the search index, a product without it.
  const target = (await first.getAttribute("href"))!;
  await field.press("Escape");
  await field.press("ArrowDown");
  await field.press("Enter");
  await expect(page).toHaveURL(new URL(target, page.url()).href);

  // A search that was run comes back as a recent search, and can be removed.
  await page.goto("/");
  await field.fill("uniview");
  await field.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=uniview$/);
  await page.goto("/");
  await field.click();
  const recent = page
    .getByRole("listbox", { name: "Search suggestions" })
    .getByRole("option", { name: "uniview" });
  await expect(recent).toHaveAttribute("href", "/search?q=uniview");
  await field.press("ArrowDown");
  await field.press("Delete");
  await expect(recent).toHaveCount(0);
});

// Owner report (13 Dec): a product without a photo had an empty white box, similar models were
// cut to the same one line, a cable's per-metre price had no unit, and the left column was empty.
test("search suggestions: photo placeholder, two-line titles, per-metre unit, popular before typing", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop panel");
  await page.goto("/");
  const field = page.locator('form[role="search"]:visible input[name="q"]').first();
  const panel = page.getByRole("listbox", { name: "Search suggestions" });

  // Before typing: the shop's biggest categories.
  await field.click();
  await expect(panel.getByText("Popular categories")).toBeVisible();
  await expect(panel.getByRole("option").first()).toHaveAttribute("href", /^\/[a-z0-9/-]+$/);

  // No photo yet: the camera placeholder, as on the product cards.
  await field.pressSequentially("ezviz");
  const noPhoto = panel
    .getByRole("option")
    .filter({ hasText: /^EZVIZ / })
    .first();
  await expect(noPhoto).toBeVisible();
  await expect(noPhoto.locator('svg[data-icon="camera"]')).toHaveCount(1);
  await expect(noPhoto.locator("img")).toHaveCount(0);
  // Titles may take two lines (the model number stays readable).
  await expect(noPhoto.locator("span.line-clamp-2")).toHaveCount(1);

  // A cable sold by the metre says so.
  await field.fill("cat6");
  const perMetre = panel.getByRole("option").filter({ hasText: "Uniview CAT6 Cable" });
  await expect(perMetre).toContainText("/ m");
  expect(await axeViolations(page)).toEqual([]);
});

// Issue 981 (M05 27:15325): on phones the search is a full-screen overlay with a back arrow.
for (const { home, panelName, closeName } of [
  { home: "/", panelName: "Search suggestions", closeName: "Close search" },
  { home: "/bn", panelName: "সার্চ সাজেশন", closeName: "সার্চ বন্ধ করুন" },
]) {
  test(`search overlay on a phone (${home}): full screen; back arrow, Esc and Back close it`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "phone overlay");
    await page.goto(home);
    const form = page.locator('form[role="search"]:visible').first();
    const field = form.getByRole("combobox");
    const back = page.getByRole("button", { name: closeName });
    const pageInert = () => page.locator("main").evaluate((el) => el.closest("[inert]") !== null);
    await expect(back).toHaveCount(0);

    // A tap on the field opens the overlay: a 44 px back arrow, the field beside it at the top.
    await field.click();
    await expect(back).toBeVisible();
    const viewport = page.viewportSize()!;
    const [arrow, bar] = [(await back.boundingBox())!, (await form.boundingBox())!];
    expect([arrow.width, arrow.height]).toEqual([44, 44]);
    expect(bar.y).toBeLessThan(arrow.height);
    expect(bar.x).toBeGreaterThanOrEqual(arrow.x + arrow.width - 4);
    expect(bar.x + bar.width).toBeLessThanOrEqual(viewport.width);
    expect(await pageInert()).toBe(true);

    await field.pressSequentially("dahua");
    const panel = page.getByRole("listbox", { name: panelName });
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    expect([box.x, box.y, box.width, Math.round(box.height)]).toEqual([
      0,
      0,
      viewport.width,
      viewport.height,
    ]);
    const rows = panel.getByRole("option");
    await expect(rows.filter({ hasText: /^Dahua / })).toHaveCount(4);
    // Every row is at least 44 px tall.
    for (const h of await rows.evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect().height),
    ))
      expect(h).toBeGreaterThanOrEqual(44);
    await expect(rows.last()).toHaveAttribute("href", /\/search\?q=dahua$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    expect(await axeViolations(page)).toEqual([]);

    // Tab never leaves the field's form and the panel.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      expect(
        await page.evaluate(() => {
          const el = document.activeElement;
          return el === document.body || !!el?.closest('form[role="search"], [role="listbox"]');
        }),
      ).toBe(true);
    }

    // Esc closes it; focus is in the field and the text is kept.
    await field.focus();
    await page.keyboard.press("Escape");
    await expect(back).toHaveCount(0);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("dahua");
    expect(await pageInert()).toBe(false);

    // A tap opens it again; the back arrow closes it.
    await field.click();
    await back.click();
    await expect(back).toHaveCount(0);
    await expect(field).toBeFocused();

    // The browser's Back closes it and stays on the page.
    await field.click();
    await expect(back).toBeVisible();
    await page.goBack();
    await expect(back).toHaveCount(0);
    await expect(field).toBeFocused();
    expect(new URL(page.url()).pathname).toBe(home);

    // A search run from the overlay leaves no extra history entry behind.
    await field.click();
    await expect(back).toBeVisible();
    await field.press("Enter");
    await expect(page).toHaveURL(/\/search\?q=dahua$/);
    await page.goBack();
    await expect(page).toHaveURL((url) => url.pathname === home);
    await expect(back).toHaveCount(0);
  });
}
