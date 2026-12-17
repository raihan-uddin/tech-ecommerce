import { expect, test, type Page } from "@playwright/test";

// Tablet, 834 px (issue 729): what was fixed against the tablet frames. The header (TT-01
// 255:32790) has the wishlist heart before the cart, as on desktop; phones keep their own header
// (M frames) and desktop its one heart. Every fixed page stays inside 834 px, EN and বাংলা.

const WISHLIST = { en: "Wishlist", bn: "উইশলিস্ট" } as const;

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );

/** The header's wishlist links a shopper can see (count and label vary: match the start). */
const hearts = (page: Page, locale: "en" | "bn") =>
  page.getByRole("banner").getByRole("link", { name: new RegExp(`^${WISHLIST[locale]}`) });

for (const locale of ["en", "bn"] as const) {
  const home = locale === "bn" ? "/bn" : "/";

  test(`834 px ${locale}: the header has the wishlist heart and nothing scrolls sideways`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 834, height: 1194 });
    await page.goto(home);
    await expect(hearts(page, locale)).toHaveCount(1);
    await expect(hearts(page, locale)).toBeVisible();
    await noSidewaysScroll(page);
  });

  test(`${locale}: phones and desktop keep their header (one heart on desktop, none on phones)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(home);
    await expect(hearts(page, locale)).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(home);
    await expect(hearts(page, locale)).toHaveCount(0);
  });
}
