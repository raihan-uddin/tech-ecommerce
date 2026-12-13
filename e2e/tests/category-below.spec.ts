import { expect, test } from "@playwright/test";
import { hasFilterPage } from "./helpers.ts";

// Below the category grid (issue 889): SEO text, price table and FAQ. Mock Store API.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const COPY = {
  "": {
    bottom: "About this category",
    sample: "Sample category text for the mock store",
    more: "Read more",
    less: "Show less",
    price: "CCTV Camera prices in Bangladesh",
    viewAll: "Full price list",
    faq: "CCTV Camera questions",
    question: "What does this category list?",
    answer: "The products shown on this page",
    pagination: "Pagination",
    landingPrice: "Dahua CCTV Camera prices in Bangladesh",
    ipPrice: "IP Camera prices in Bangladesh",
    h1: "CCTV Camera Price in Bangladesh",
  },
  "/bn": {
    bottom: "এই ক্যাটাগরি সম্পর্কে",
    sample: "নমুনা ক্যাটাগরি লেখা",
    more: "আরও পড়ুন",
    less: "কম দেখুন",
    price: "সিসিটিভি ক্যামেরা-এর দামের তালিকা",
    viewAll: "সম্পূর্ণ দামের তালিকা",
    faq: "সিসিটিভি ক্যামেরা নিয়ে প্রশ্ন",
    question: "এই ক্যাটাগরিতে কী থাকে?",
    answer: "এই পাতায় যে পণ্যগুলো আছে",
    pagination: "পেজ নেভিগেশন",
    landingPrice: "Dahua সিসিটিভি ক্যামেরা-এর দামের তালিকা",
    ipPrice: "IP Camera-এর দামের তালিকা",
    h1: "বাংলাদেশে সিসিটিভি ক্যামেরা-এর দাম",
  },
} as const;

for (const prefix of ["", "/bn"] as const) {
  const copy = COPY[prefix];

  test(`seo text, price table and faq (${prefix || "en"})`, async ({ page, isMobile }) => {
    await page.goto(`${prefix}/cctv-camera`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(copy.h1);

    const bottom = page.getByTestId("category-bottom");
    await expect(bottom.getByRole("heading", { level: 2 })).toHaveText(copy.bottom);
    const body = bottom.getByTestId("category-bottom-text");
    await expect(body).toContainText(copy.sample);
    const clamped = (await body.boundingBox())!.height;
    // Two lines of body text (198:2083 is 40 px). Bangla leading is taller.
    expect(clamped).toBe(prefix ? 44 : 40);
    await bottom.getByRole("button", { name: copy.more }).click();
    expect((await body.boundingBox())!.height).toBeGreaterThan(clamped);
    await expect(bottom.getByRole("button", { name: copy.less })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    const prices = page.getByTestId("category-prices");
    await expect(prices.getByRole("heading", { level: 2 })).toHaveText(copy.price);
    await expect(prices).not.toContainText("December");
    await expect(prices).not.toContainText("Updated");
    await expect(prices).not.toContainText("Popular");
    await expect(prices.getByRole("listitem")).toHaveCount(10);
    const first = prices.getByRole("link").first();
    await expect(first).toContainText("Dahua IPC2100-2MP IP Camera");
    await expect(first).toContainText("৳1,500");
    await expect(first).toHaveAttribute("href", `${prefix}/dahua-ipc2100-2mp`);
    const viewAll = prices.getByRole("link", { name: copy.viewAll });
    await expect(viewAll).toHaveAttribute("href", `${prefix}/price-list/cctv-camera`);

    const faq = page.getByTestId("category-faq");
    await expect(faq.getByRole("heading", { level: 2 })).toHaveText(copy.faq);
    const details = faq.locator("details");
    await expect(details).toHaveCount(1);
    await expect(details).not.toHaveAttribute("open");
    await expect(faq.getByText(copy.question)).toBeVisible();
    await expect(details.locator("p")).toContainText(copy.answer);

    // Load more (with "Showing X of Y") is the visible end of the grid; the page links are hidden.
    const pagination = page.getByTestId("load-more-showing");
    const [pageBox, bottomBox, priceBox, faqBox] = await Promise.all([
      pagination.boundingBox(),
      bottom.boundingBox(),
      prices.boundingBox(),
      faq.boundingBox(),
    ]);
    expect(bottomBox!.y).toBeGreaterThan(pageBox!.y + pageBox!.height - 1);
    expect(Math.round(priceBox!.y - (bottomBox!.y + bottomBox!.height))).toBe(16);
    expect(Math.round(faqBox!.y - (priceBox!.y + priceBox!.height))).toBe(16);

    if (!isMobile) {
      expect(
        Math.round((await prices.getByRole("heading", { level: 2 }).boundingBox())!.height),
      ).toBe(prefix ? 60 : 58);
      expect((await first.boundingBox())!.height).toBe(48);
      expect((await viewAll.boundingBox())!.height).toBe(44);
      expect((await faq.locator("summary").boundingBox())!.height).toBeGreaterThanOrEqual(56);
    } else {
      expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect((await viewAll.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect((await faq.locator("summary").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });

  test(`a category without copy still lists prices (${prefix || "en"})`, async ({ page }) => {
    await page.goto(`${prefix}/cctv-camera/ip-camera`);
    await expect(page.getByTestId("category-bottom")).toHaveCount(0);
    await expect(page.getByTestId("category-faq")).toHaveCount(0);
    const prices = page.getByTestId("category-prices");
    await expect(prices.getByRole("heading", { level: 2 })).toHaveText(copy.ipPrice);
    await expect(prices.getByRole("listitem")).toHaveCount(10);
    await expect(prices.getByRole("link", { name: copy.viewAll })).toHaveAttribute(
      "href",
      `${prefix}/price-list/ip-camera`,
    );
  });

  test(`filters do not change the price table (${prefix || "en"})`, async ({ page }) => {
    await page.goto(`${prefix}/cctv-camera?in_stock=1`);
    const first = page.getByTestId("category-prices").getByRole("link").first();
    await expect(first).toContainText("Dahua IPC2100-2MP IP Camera");
    await expect(first).toContainText("৳1,500");
  });

  test(`a brand landing scopes the price table (${prefix || "en"})`, async ({ page }) => {
    test.skip(
      !hasFilterPage("cctv-camera", "dahua"),
      "the shop has no landing page for this brand (GET /store/filter-pages)",
    );
    await page.goto(`${prefix}/cctv-camera/dahua`);
    await expect(page.getByTestId("category-bottom")).toHaveCount(0);
    await expect(page.getByTestId("category-faq")).toHaveCount(0);
    const prices = page.getByTestId("category-prices");
    await expect(prices.getByRole("heading", { level: 2 })).toHaveText(copy.landingPrice);
    await expect(prices.getByRole("listitem")).toHaveCount(6);
    // The full list opens with this page's brand applied.
    await expect(prices.getByRole("link", { name: copy.viewAll })).toHaveAttribute(
      "href",
      `${prefix}/price-list/cctv-camera?brand=dahua`,
    );
    await expect(prices.getByRole("link").first()).toContainText("Dahua IPC2100-2MP IP Camera");
  });
}

test("a cable sold by the metre shows its price per metre in the price table", async ({ page }) => {
  for (const [path, unit] of [
    ["/accessories/cable-connectors", "per metre"],
    ["/bn/accessories/cable-connectors", "প্রতি মিটার"],
  ] as const) {
    await page.goto(path);
    const row = page.getByTestId("category-prices").getByRole("link").first();
    await expect(row).toContainText("Cable");
    await expect(row).toContainText("৳45");
    await expect(row).toContainText(unit);
  }
});

test("an empty category has no seo text, price table or faq", async ({ page }) => {
  for (const path of ["/display-media/monitor", "/bn/display-media/monitor"]) {
    await page.goto(path);
    await expect(page.getByTestId("category-bottom")).toHaveCount(0);
    await expect(page.getByTestId("category-prices")).toHaveCount(0);
    await expect(page.getByTestId("category-faq")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
});
