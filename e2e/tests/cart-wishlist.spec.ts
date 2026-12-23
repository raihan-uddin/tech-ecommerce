import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage, newCustomer, signIn } from "./helpers.ts";

// Issue 912: "Move to wishlist" on a cart line and the "View Wishlist (n)" link. A guest's wishlist
// is the browser's own list (issue 196), so the move works signed out. Desktop and mobile.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const IN_STOCK = "/uniview-ipc2101-3mp";

/** The guest's saved variant ids, as the wishlist store keeps them in the browser. */
async function savedIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (/wishlist/i.test(key)) return JSON.parse(localStorage.getItem(key) ?? "[]") as string[];
    }
    return [];
  });
}

test("a line moves to the wishlist: saved, gone from the cart, counted in View Wishlist", async ({
  page,
  isMobile,
}) => {
  await addFromProductPage(page, IN_STOCK, isMobile);
  await page.goto("/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
  // Nothing saved yet: no link.
  await expect(page.getByTestId("view-wishlist")).toHaveCount(0);

  const move = page.getByTestId("move-to-wishlist");
  await expect(move).toHaveText("Move to wishlist");
  // A double click acts once (PendingSubmit blocks the second).
  await move.dblclick();

  await expect(page.getByTestId("cart-line")).toHaveCount(0);
  expect(await savedIds(page)).toHaveLength(1);
  const link = page.getByTestId("view-wishlist");
  await expect(link).toHaveText("View Wishlist (1)");
  await expect(link).toHaveAttribute("href", "/account/wishlist");
});

// T-06 198:6760: under the product's name, "Move to wishlist" comes above "Remove" (issue 1547).
test("desktop: Move to wishlist sits above the Remove link", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no inline Remove link");
  await addFromProductPage(page, IN_STOCK, isMobile);
  await page.goto("/cart");
  const line = page.getByTestId("cart-line");
  const move = await line.getByTestId("move-to-wishlist").boundingBox();
  const remove = await line.getByRole("button", { name: /^Remove$/ }).boundingBox();
  expect(move && remove && move.y < remove.y).toBe(true);
  // Same text column as the title (T-06: the thumbnail's 80 px and a 12 px gap).
  const image = await line.locator("img").first().boundingBox();
  expect(move!.x - (image!.x + image!.width)).toBeLessThan(20);
});

test("a product that is already saved stays saved when its line moves", async ({
  page,
  isMobile,
}) => {
  await page.goto(IN_STOCK);
  await page.getByRole("button", { name: "Add to Wishlist" }).click();
  await expect(page.getByRole("button", { name: "Add to Wishlist" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await addFromProductPage(page, IN_STOCK, isMobile);
  await page.goto("/cart");
  await page.getByTestId("move-to-wishlist").click();
  await expect(page.getByTestId("cart-line")).toHaveCount(0);
  expect(await savedIds(page)).toHaveLength(1);
});

test("/bn: the action and the link are in Bangla", async ({ page, isMobile }) => {
  await addFromProductPage(page, IN_STOCK, isMobile);
  await page.goto("/bn/cart");
  const move = page.getByTestId("move-to-wishlist");
  await expect(move).toHaveText("উইশলিস্টে নিন");
  await move.click();
  await expect(page.getByTestId("cart-line")).toHaveCount(0);
  await expect(page.getByTestId("view-wishlist")).toHaveText("উইশলিস্ট দেখুন (1)");
});

test("a full wishlist keeps the line in the cart and says why", async ({ page, isMobile }) => {
  await addFromProductPage(page, IN_STOCK, isMobile);
  await page.evaluate(() =>
    localStorage.setItem(
      "tn_wishlist",
      JSON.stringify(Array.from({ length: 100 }, (_, i) => `variant_fill_${i}`)),
    ),
  );
  await page.goto("/cart");
  await page.getByTestId("move-to-wishlist").click();
  await expect(page.getByRole("status").filter({ hasText: "wishlist is full" })).toBeVisible();
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
});

test("signed in: the move saves on the account and the line leaves the cart", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  await newCustomer(request, phone);
  await signIn(page, phone, "/account");
  await addFromProductPage(page, IN_STOCK, isMobile);
  await page.goto("/cart");
  await page.getByTestId("move-to-wishlist").click();
  await expect(page.getByTestId("cart-line")).toHaveCount(0);
  await expect(page.getByTestId("view-wishlist")).toHaveText("View Wishlist (1)");
  // The account's list has it.
  await page.goto("/account/wishlist");
  await expect(page.getByTestId("wishlist-summary")).toContainText("1 saved item");
});
