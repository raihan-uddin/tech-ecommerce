import { expect, test } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Cart cross-sell row (issue 912) on the mock Store API. The cart line is an IP camera
// (i = 2). The first in-stock, priced, indexable cameras in that category are i = 1, 5 and 6;
// i = 3 is in stock but noindex (no photo), so it is not offered.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const CARDS = [
  "Uniview IPC2101-3MP IP Camera",
  "Dahua IPC2105-4MP IP Camera",
  "Uniview IPC2106-2MP IP Camera",
];

test("the row lists three other in-stock products and adds through the one drawer", async ({
  page,
  isMobile,
}) => {
  await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await page.goto("/cart");
  const row = page.getByTestId("cross-sell");
  await expect(row.getByRole("heading", { name: "Goes well with your cart" })).toBeVisible();
  await expect(row.locator("[data-testid=product-grid] > li")).toHaveCount(3);
  for (const title of CARDS) {
    await expect(row.getByRole("link", { name: title })).toBeVisible();
  }
  await expect(row.getByRole("link", { name: "Hikvision IPC2102-4MP IP Camera" })).toHaveCount(0);
  await expect(row.getByRole("link", { name: /IPC2103/ })).toHaveCount(0);
  await expect(page.getByText(/frequently bought/i)).toHaveCount(0);

  const add = row.getByRole("button", { name: `Add to Cart: ${CARDS[0]}` });
  await add.focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog");
  await expect(drawer).toHaveCount(1);
  await expect(drawer).toHaveAccessibleName("Your cart (2)");
  await expect(drawer.getByText(CARDS[0]!)).toBeVisible();
});

test("/bn: the heading is Bangla and the cards stay in English", async ({ page, isMobile }) => {
  await addFromProductPage(page, "/bn/hikvision-ipc2102-4mp", isMobile, "কার্টে যোগ করুন");
  await page.goto("/bn/cart");
  const row = page.getByTestId("cross-sell");
  await expect(row.getByRole("heading", { name: "আপনার কার্টের সাথে মানানসই" })).toBeVisible();
  await expect(row.getByRole("link", { name: CARDS[0]! })).toBeVisible();
  await expect(row.getByRole("button", { name: `কার্টে যোগ করুন: ${CARDS[0]}` })).toBeVisible();
});

test("a category with nothing else in stock renders no row", async ({ page, isMobile }) => {
  await addFromProductPage(page, "/uniview-cat6", isMobile);
  await page.goto("/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
  await expect(page.getByTestId("cross-sell")).toHaveCount(0);
});

test("no horizontal overflow at 1440, 834 and 390", async ({ page, isMobile }) => {
  test.skip(isMobile, "the desktop project sets each width");
  await addFromProductPage(page, "/hikvision-ipc2102-4mp", false);
  await page.goto("/cart");
  await expect(page.getByTestId("cross-sell")).toBeVisible();
  for (const width of [1440, 834, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `width ${width}`).toBe(0);
  }
});
