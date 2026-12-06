import { expect, test, type Page } from "@playwright/test";

// Store locator and showroom detail (issue 932) on the mock Store API. The mock publishes one
// showroom from business settings: Sample Store, Dhaka, hotline 01700-000000, map link, and
// Sat–Thu 10:00–20:00 with Friday closed.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const BANNED = ["Book a site survey", "Google review", "cart items", "Reserve online", "Flagship"];

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

for (const c of [
  {
    prefix: "",
    heading: "Find a store near you",
    name: "Sample Store",
    address: "Shop 1, 1st floor, Sample Tower, Dhaka",
    hours: "Sat–Thu",
    friday: "Fri",
    closed: "Closed",
    open: /^Open now · till \d{2}:\d{2}$/,
    directions: "Get directions",
    view: "View store",
    header: "Store Locator",
    footer: "Store Locator",
    emptySearch: "No showroom matches that search.",
    tagline: "CCTV & security solutions",
    email: "support@example.com",
    sales: "01700-000001",
  },
  {
    prefix: "/bn",
    heading: "কাছাকাছি শোরুম খুঁজুন",
    name: "স্যাম্পল স্টোর",
    address: "দোকান ১, ১ম তলা, স্যাম্পল টাওয়ার, ঢাকা",
    hours: "শনি–বৃহস্পতি",
    friday: "শুক্র",
    closed: "বন্ধ",
    open: /^এখন খোলা · \d{2}:\d{2} পর্যন্ত$/,
    directions: "ম্যাপে দেখুন",
    view: "শোরুম দেখুন",
    header: "শোরুম",
    footer: "শোরুম",
    emptySearch: "এই খোঁজে কোনো শোরুম মেলেনি।",
    tagline: "সিসিটিভি ও নিরাপত্তা সমাধান",
    email: "support@example.com",
    sales: "01700-000001",
  },
]) {
  test(`${c.prefix || "/en"}: locator lists the showroom and links to the detail`, async ({
    page,
  }) => {
    await page.goto(`${c.prefix}/stores`);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(c.heading);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(main.getByTestId("store-list").getByTestId("store-card")).toHaveCount(1);
    await expect(main.getByRole("heading", { level: 2 })).toHaveText(c.name);
    await expect(main).toContainText(c.address);
    await expect(main).toContainText(c.hours);
    await expect(main).toContainText("10:00–20:00");
    await expect(main).toContainText(c.friday);
    await expect(main).toContainText(c.closed);
    await expect(main.getByTestId("store-status")).toHaveText(
      new RegExp(`${c.open.source}|^${c.closed}$`),
    );
    await expect(main.getByRole("link", { name: "01700-000000" })).toHaveAttribute(
      "href",
      "tel:01700000000",
    );
    await expect(main.getByRole("link", { name: c.directions, exact: true })).toHaveAttribute(
      "href",
      "https://maps.example.com/sample",
    );
    await expect(main.locator("iframe")).toHaveCount(0);
    await expect(main.getByRole("searchbox")).toHaveCount(0);
    for (const banned of BANNED) await expect(main).not.toContainText(banned);

    const view = main.getByRole("link", { name: c.view, exact: true });
    await view.focus();
    await expect(view).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${c.prefix}/stores/dhaka`);
  });

  test(`${c.prefix || "/en"}: detail shows the published settings`, async ({ page }) => {
    await page.goto(`${c.prefix}/stores/dhaka`);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(c.name);
    await expect(main).toContainText(c.address);
    await expect(main).toContainText(c.tagline);
    await expect(main.getByTestId("store-hours")).toContainText(c.hours);
    await expect(main.getByTestId("store-hours")).toContainText("10:00–20:00");
    await expect(main.getByTestId("store-hours")).toContainText(c.closed);
    await expect(main.getByRole("link", { name: "01700-000000" })).toHaveAttribute(
      "href",
      "tel:01700000000",
    );
    await expect(main.getByRole("link", { name: c.sales })).toHaveAttribute(
      "href",
      "tel:01700000001",
    );
    await expect(main.getByRole("link", { name: c.email })).toHaveAttribute(
      "href",
      `mailto:${c.email}`,
    );
    await expect(main.getByRole("link", { name: "WhatsApp" })).toHaveAttribute(
      "href",
      "https://wa.me/8801700000000",
    );
    const directions = main.getByRole("link", { name: c.directions, exact: true });
    await expect(directions).toHaveAttribute("href", "https://maps.example.com/sample");
    await directions.focus();
    await expect(directions).toBeFocused();
    await expect(main.locator("iframe")).toHaveCount(0);
    await expect(main).not.toContainText("Other showrooms");
    await expect(main).not.toContainText("অন্য শোরুম");
    for (const banned of BANNED) await expect(main).not.toContainText(banned);

    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
    const json = blocks.map((text) => JSON.parse(text) as { [key: string]: unknown });
    const store = json.find((block) => block["@type"] === "ElectronicsStore");
    expect(store).toMatchObject({
      name: "Sample Store",
      telephone: "01700-000000",
      email: "support@example.com",
      hasMap: "https://maps.example.com/sample",
    });
    expect(store).not.toHaveProperty("aggregateRating");
    expect(JSON.stringify(store)).not.toMatch(/review/i);
    expect(json.some((block) => block["@type"] === "BreadcrumbList")).toBe(true);
    await expect(page).toHaveTitle(new RegExp(c.name));
  });

  test(`${c.prefix || "/en"}: header and footer link to the locator`, async ({
    page,
    isMobile,
  }) => {
    await page.goto(`${c.prefix || "/"}`);
    const footer = page.locator("footer").getByRole("link", { name: c.footer, exact: true });
    await expect(footer).toHaveAttribute("href", `${c.prefix}/stores`);
    if (!isMobile) {
      const header = page.locator("header").getByRole("link", { name: c.header, exact: true });
      await expect(header).toHaveAttribute("href", `${c.prefix}/stores`);
      await header.click();
      await expect(page).toHaveURL(`${c.prefix}/stores`);
      await page.goto(`${c.prefix || "/"}`);
    }
    await footer.click();
    await expect(page).toHaveURL(`${c.prefix}/stores`);
  });

  test(`${c.prefix || "/en"}: a search with no match is noindex and links back`, async ({
    page,
  }) => {
    await page.goto(`${c.prefix}/stores?q=zzzz`);
    const main = page.locator("main");
    await expect(main).toContainText(c.emptySearch);
    await expect(main.getByTestId("store-card")).toHaveCount(0);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      new RegExp(`${c.prefix}/stores$`),
    );
    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
  });
}

test("no horizontal overflow at 1440, 834 and 390", async ({ page, isMobile }) => {
  test.skip(isMobile, "one pass covers the three widths");
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/stores", "/stores/dhaka", "/bn/stores", "/bn/stores/dhaka"]) {
      await page.goto(path);
      await noOverflow(page);
    }
  }
});

test("phone and directions are 44px targets at 390", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/stores/dhaka");
  const main = page.locator("main");
  // The phone link's accessible name is "Call {number}", so match the tel href.
  const targets = [
    main.locator('a[href="tel:01700000000"]'),
    main.getByRole("link", { name: "Get directions", exact: true }),
  ];
  for (const link of targets) {
    const box = await link.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  }
});

test("an unknown showroom is a 404", async ({ page }) => {
  const response = await page.goto("/stores/no-such-shop");
  expect(response?.status()).toBe(404);
});
