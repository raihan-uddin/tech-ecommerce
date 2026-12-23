import { expect, test, type Page } from "@playwright/test";
import { axeViolations, pricesUpdated } from "./helpers.ts";

// Price list /price-list/{category} (issue 167; technical-seo-spec §2-§4, §6) on the mock Store
// API. The spec-facet chips need the mock index as well (E2E_MEILI=1); everything else runs on
// the Store API fallback too. EN and /bn.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const month = (locale: string) =>
  new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  }).format(new Date());

const canonical = (page: Page) => page.locator('link[rel="canonical"]');
const robots = (page: Page) => page.locator('meta[name="robots"]');
const rows = (page: Page) => page.getByTestId("price-list-table").locator("tbody tr");

const COPY = {
  "": {
    h1: `CCTV Camera Price List in Bangladesh (${month("en-GB")})`,
    updated: pricesUpdated(0),
    answer:
      "range from ৳2,350 to ৳24,450. A typical price is ৳13,400: the middle price of the 19 products in stock.",
    all: "All 30",
    low: "Low stock",
    inStock: "In stock",
    out: "Out of stock",
    call: "Call for price",
    view: "View Uniview IPC2101-3MP IP Camera",
    chips: "Filter the price list",
    pagination: "Pagination",
    cheapest: "Lowest price in stock",
    faq: "CCTV Camera price FAQ",
    question: "What does this category list?",
    crumb: "CCTV Camera Price List",
    fullList: "Full price list",
  },
  "/bn": {
    h1: `বাংলাদেশে সিসিটিভি ক্যামেরা-এর দামের তালিকা (${month("bn-BD-u-nu-latn")})`,
    updated: pricesUpdated(0, "bn"),
    answer:
      "সিসিটিভি ক্যামেরা-এর দাম ৳2,350 থেকে ৳24,450 পর্যন্ত। সাধারণ দাম ৳13,400: স্টকে থাকা 19টি পণ্যের মাঝামাঝি দাম।",
    all: "সব 30",
    low: "স্টক সীমিত",
    inStock: "স্টকে আছে",
    out: "স্টকে নেই",
    call: "দাম জানতে কল করুন",
    view: "Uniview IPC2101-3MP IP Camera দেখুন",
    chips: "দামের তালিকা ফিল্টার করুন",
    pagination: "পেজ নেভিগেশন",
    cheapest: "স্টকে থাকা সর্বনিম্ন দাম",
    faq: "সিসিটিভি ক্যামেরা-এর দাম নিয়ে প্রশ্ন",
    question: "এই ক্যাটাগরিতে কী থাকে?",
    crumb: "সিসিটিভি ক্যামেরা-এর দামের তালিকা",
    fullList: "সম্পূর্ণ দামের তালিকা",
  },
} as const;

for (const prefix of ["", "/bn"] as const) {
  const copy = COPY[prefix];
  const name = prefix || "en";

  test(`heading, stamp, quick answer, table, picks, faq and schema (${name})`, async ({
    page,
    isMobile,
  }) => {
    const res = await page.goto(`${prefix}/price-list/cctv-camera`);
    expect(res?.status()).toBe(200);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(copy.h1);
    await expect(page).toHaveTitle(new RegExp(`^${copy.h1.replace(/[()]/g, "\\$&")}`));
    await expect(main).not.toContainText(/[০-৯]/);
    await expect(canonical(page)).toHaveAttribute(
      "href",
      new RegExp(`${prefix}/price-list/cctv-camera$`),
    );
    await expect(robots(page)).toHaveCount(0);
    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(3);

    // The real stamp of the category page; no reviewer line and no time of day.
    await expect(main.getByTestId("prices-updated-pill")).toHaveText(copy.updated);
    await expect(main).not.toContainText("Checked by");
    await expect(main.getByTestId("price-list-answer").locator("p")).toContainText(copy.answer);

    // 20 rows a page, cheapest in stock first; call for price shows no price; out of stock last.
    await expect(rows(page)).toHaveCount(20);
    const first = rows(page).first();
    await expect(first.getByRole("rowheader").getByRole("link")).toHaveAttribute(
      "href",
      `${prefix}/uniview-ipc2101-3mp`,
    );
    await expect(first).toContainText("Uniview IPC2101-3MP IP Camera");
    await expect(first).toContainText("Resolution: 3MP · Lens: 2.8 mm");
    await expect(first).toContainText("৳2,350");
    await expect(first.getByText(copy.low).filter({ visible: true })).toHaveCount(1);
    const last = rows(page).last();
    await expect(last).toContainText(copy.call);
    await expect(last).not.toContainText("৳");
    await expect(rows(page).nth(1).getByText(copy.inStock).filter({ visible: true })).toHaveCount(
      1,
    );
    if (!isMobile) {
      await expect(first.getByRole("link", { name: copy.view })).toHaveAttribute(
        "href",
        `${prefix}/uniview-ipc2101-3mp`,
      );
      await expect(
        main
          .locator("nav")
          .first()
          .getByRole("link", { name: /CCTV|সিসিটিভি/ }),
      ).toHaveAttribute("href", `${prefix}/cctv-camera`);
      await expect(main.locator("nav").first()).toContainText(copy.crumb);
    }

    // Picks: facts only. The cheapest in stock first, then the cheapest of a brand.
    // M28 has no picks block, so phones hide it. T-09 and T48 show it.
    const picks = main.getByTestId("price-list-pick");
    if (isMobile) {
      await expect(picks.first()).toBeHidden();
      await expect(main.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "20px");
    } else {
      await expect(picks.first()).toContainText(copy.cheapest);
      await expect(picks.first()).toContainText("Uniview IPC2101-3MP IP Camera");
      await expect(picks.first()).toContainText("৳2,350");
      expect(await picks.count()).toBeGreaterThan(1);
      await expect(main.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "36px");
    }
    await expect(main).not.toContainText(/Best (for|budget|value)/);

    const faq = main.getByTestId("price-list-faq");
    await expect(faq.getByRole("heading", { level: 2 })).toHaveText(copy.faq);
    await expect(faq.locator("details")).toHaveCount(1);
    await expect(faq.getByText(copy.question)).toBeVisible();

    const blocks = (
      await page.locator('main script[type="application/ld+json"]').allTextContents()
    ).map(
      (b) =>
        JSON.parse(b) as {
          "@type": string;
          numberOfItems?: number;
          itemListElement: { position: number; url?: string; name: string }[];
        },
    );
    expect(blocks.map((b) => b["@type"])).toEqual(["BreadcrumbList", "ItemList"]);
    expect(blocks[0]!.itemListElement.at(-1)!.name).toBe(copy.crumb);
    // The count is of the rows listed here (page 1 of 30 rows at 20 a page), as the positions are.
    expect(blocks[1]!.numberOfItems).toBe(20);
    expect(blocks[1]!.itemListElement).toHaveLength(20);
    expect(blocks[1]!.itemListElement[0]).toMatchObject({
      position: 1,
      name: "Uniview IPC2101-3MP IP Camera",
    });
    expect(blocks[1]!.itemListElement[0]!.url).toMatch(
      new RegExp(`${prefix}/uniview-ipc2101-3mp$`),
    );

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
    expect(await axeViolations(page)).toEqual([]);
  });

  test(`brand chips filter the table through the URL (${name})`, async ({ page }) => {
    await page.goto(`${prefix}/price-list/cctv-camera`);
    const chips = page.getByRole("navigation", { name: copy.chips });
    const all = chips.getByRole("link", { name: copy.all });
    await expect(all).toHaveAttribute("aria-current", "true");
    // Only brands with products here: the mock has five, each a plain link.
    for (const brand of ["Dahua", "EZVIZ", "Hikvision", "Imou", "Uniview"]) {
      await expect(chips.getByRole("link", { name: brand, exact: true })).toHaveAttribute(
        "href",
        `${prefix}/price-list/cctv-camera?brand=${brand.toLowerCase()}`,
      );
    }
    await chips.getByRole("link", { name: "Dahua", exact: true }).click();
    await expect(page).toHaveURL(/\/price-list\/cctv-camera\?brand=dahua$/);
    await expect(rows(page)).toHaveCount(6);
    for (const title of await rows(page).getByRole("rowheader").getByRole("link").allTextContents())
      expect(title).toMatch(/^Dahua /);
    // A filtered list is noindex,follow (§5); the chip links back to the whole list.
    await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
    const active = chips.getByRole("link", { name: "Dahua", exact: true });
    await expect(active).toHaveAttribute("aria-current", "true");
    await expect(active).toHaveAttribute("href", `${prefix}/price-list/cctv-camera`);
    await expect(all).not.toHaveAttribute("aria-current");
    // The quick answer stays the whole category's.
    await expect(page.getByTestId("price-list-answer").locator("p")).toContainText(copy.answer);
  });

  test(`page 2 is self-canonical and keeps numbering (${name})`, async ({ page }) => {
    await page.goto(`${prefix}/price-list/cctv-camera`);
    const pagination = page.getByRole("navigation", { name: copy.pagination });
    await pagination.getByRole("link", { name: /2$/ }).click();
    await expect(page).toHaveURL(/\/price-list\/cctv-camera\?page=2$/);
    await expect(canonical(page)).toHaveAttribute(
      "href",
      new RegExp(`${prefix}/price-list/cctv-camera\\?page=2$`),
    );
    await expect(robots(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(10);
    // Out of stock comes last, with its price.
    await expect(rows(page).last().getByText(copy.out).filter({ visible: true })).toHaveCount(1);
    const list = JSON.parse(
      (await page.locator('main script[type="application/ld+json"]').allTextContents())[1]!,
    ) as { itemListElement: { position: number }[] };
    expect(list.itemListElement[0]!.position).toBe(21);
  });

  test(`the category page links to its price list (${name})`, async ({ page, isMobile }) => {
    await page.goto(`${prefix}/cctv-camera`);
    const target = `${prefix}/price-list/cctv-camera`;
    const full = page.getByTestId("category-prices").getByRole("link", { name: copy.fullList });
    await expect(full).toHaveAttribute("href", target);
    if (!isMobile) {
      await expect(page.locator("main header").getByTestId("price-list-link")).toHaveAttribute(
        "href",
        target,
      );
    }
    await full.click();
    await expect(page).toHaveURL(new RegExp(`${target}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(copy.h1);
  });
}

test("tablet rows stack the model, the specs and the view link", async ({ page, isMobile }) => {
  test.skip(isMobile, "tablet layout, run in the desktop project");
  await page.setViewportSize({ width: 834, height: 1200 });
  await page.goto("/price-list/cctv-camera");
  const row = rows(page).first();
  const model = row.getByRole("rowheader").getByRole("link");
  const view = row.getByRole("link", { name: "View Uniview IPC2101-3MP IP Camera" });
  const modelBox = (await model.boundingBox())!;
  const viewBox = (await view.boundingBox())!;
  expect(viewBox.y).toBeGreaterThan(modelBox.y + modelBox.height - 1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "36px");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

test("a sub-category has its own price list under its handle", async ({ page }) => {
  await page.goto("/price-list/ip-camera");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    `IP Camera Price List in Bangladesh (${month("en-GB")})`,
  );
  await expect(rows(page)).toHaveCount(20);
  // No FAQ written for it: no FAQ block.
  await expect(page.getByTestId("price-list-faq")).toHaveCount(0);
});

test("the shop's own quick answer wins, per language", async ({ page }) => {
  await page.goto("/price-list/recorder");
  await expect(page.getByTestId("price-list-answer").locator("p")).toHaveText(
    "Sample quick answer written by the shop for the mock store.",
  );
  // No Bangla text written: the generated answer, never the English override.
  await page.goto("/bn/price-list/recorder");
  const answer = page.getByTestId("price-list-answer").locator("p");
  await expect(answer).toContainText("৳");
  await expect(answer).not.toContainText("Sample quick answer");
  // Updated 3 days ago in the mock: the same stamp as the category page.
  await expect(page.getByTestId("prices-updated-pill")).toHaveText(pricesUpdated(3, "bn"));
});

test("a per-metre price says so, and an old price date shows no stamp", async ({ page }) => {
  await page.goto("/price-list/cable-connectors");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("৳45 per metre");
  await expect(page.getByTestId("price-list-answer")).toContainText("৳45 per metre");
  await expect(page.getByTestId("prices-updated-pill")).toHaveCount(0);
  await page.goto("/bn/price-list/cable-connectors");
  await expect(rows(page).first()).toContainText("৳45 প্রতি মিটার");
});

test("unknown category, empty category and out-of-range page answer 404", async ({ request }) => {
  for (const path of [
    "/price-list/no-such-category",
    "/bn/price-list/no-such-category",
    // Categories without a product in the mock.
    "/price-list/monitor",
    "/price-list/storage",
    "/bn/price-list/storage",
    "/price-list/cctv-camera?page=3",
    "/price-list/cctv-camera?page=x",
  ]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
});

test("keyboard: chips, model links and paging are reachable with a visible focus", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "keyboard journey");
  await page.goto("/price-list/cctv-camera");
  const all = page
    .getByRole("navigation", { name: "Filter the price list" })
    .getByRole("link", { name: "All 30" });
  await all.focus();
  await page.keyboard.press("Tab");
  const chip = page.getByRole("link", { name: "Dahua", exact: true });
  await expect(chip).toBeFocused();
  expect(await chip.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
  const model = rows(page).first().getByRole("rowheader").getByRole("link");
  await model.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/uniview-ipc2101-3mp$/);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the table, chips and paging are in the server's HTML", async ({ page }) => {
    const res = await page.goto("/price-list/cctv-camera");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("CCTV Camera Price List");
    await expect(rows(page)).toHaveCount(20);
    await expect(rows(page).first()).toContainText("৳2,350");
    await page.getByRole("link", { name: "Dahua", exact: true }).click();
    await expect(rows(page)).toHaveCount(6);
    await page.goto("/price-list/cctv-camera?page=2");
    await expect(rows(page)).toHaveCount(10);
  });
});

test.describe("with the search index", () => {
  test.skip(!process.env.E2E_MEILI, "needs E2E_MEILI=1");

  test("spec chips come from the category's facets and filter the table", async ({ page }) => {
    await page.goto("/price-list/ip-camera");
    const chips = page.getByRole("navigation", { name: "Filter the price list" });
    // Mock facets: resolution (number + unit), lens (text) and audio (yes/no).
    await expect(chips.getByRole("link", { name: "3 MP", exact: true })).toBeVisible();
    await expect(chips.getByRole("link", { name: "Audio", exact: true })).toHaveAttribute(
      "href",
      "/price-list/ip-camera?attr_audio=true",
    );
    const lens = chips.getByRole("link", { name: "Lens: 3.6 mm", exact: true });
    await expect(lens).toHaveAttribute("href", "/price-list/ip-camera?attr_lens=3.6+mm");
    await lens.click();
    await expect(page).toHaveURL(/attr_lens=3\.6\+mm$/);
    await expect(rows(page)).toHaveCount(5);
    await expect(robots(page)).toHaveAttribute("content", "noindex, follow");
    await expect(chips.getByRole("link", { name: "Lens: 3.6 mm", exact: true })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });
});

test.describe("without the search index", () => {
  test.skip(!!process.env.E2E_MEILI, "Store API fallback only");

  test("no spec chip is shown, and a spec filter in the URL is not a filter", async ({ page }) => {
    await page.goto("/price-list/ip-camera?attr_lens=3.6+mm");
    const chips = page.getByRole("navigation", { name: "Filter the price list" });
    await expect(chips.getByRole("link", { name: "Dahua", exact: true })).toBeVisible();
    await expect(chips.getByRole("link", { name: /Lens|MP|Audio/ })).toHaveCount(0);
    await expect(rows(page)).toHaveCount(20);
    await expect(robots(page)).toHaveCount(0);
  });
});
