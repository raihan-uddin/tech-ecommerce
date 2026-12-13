import { expect, test, type APIRequestContext } from "@playwright/test";
import { axeViolations, newCustomer, signIn } from "./helpers.ts";

// Wishlist (issue 196) on the mock Store API (E2E_MOCK=1): a guest's hearts are kept in the
// browser and merged into the account at sign-in (no duplicates); /account/wishlist lists the
// saved products with Add to Cart, a heart to remove and "Price ↓ N%" after a price drop; the
// desktop header shows the count. Desktop and mobile (playwright projects).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const IN_STOCK = "/uniview-ipc2101-3mp";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

async function productOf(request: APIRequestContext, path: string) {
  const res = await request.get(`${MOCK}/store/products?handle=${path.slice(1)}`);
  const { products } = (await res.json()) as {
    products: {
      title: string;
      variants: { id: string; calculated_price: { calculated_amount: number } }[];
    }[];
  };
  const [variant] = products[0]!.variants;
  return {
    title: products[0]!.title,
    variantId: variant!.id,
    price: variant!.calculated_price.calculated_amount,
  };
}

test("guest hearts are merged at sign-in; the account page lists, badges and removes", async ({
  page,
  request,
  isMobile,
}) => {
  const product = await productOf(request, IN_STOCK);
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  // Already saved on the account: the merge must not add it twice.
  await request.post(`${MOCK}/store/customers/me/wishlist`, {
    headers: { authorization: `Bearer ${token}` },
    data: { variant_ids: [product.variantId] },
  });

  await page.goto(IN_STOCK);
  const heart = page.getByRole("button", { name: "Add to Wishlist" });
  await expect(heart).toHaveAttribute("aria-pressed", "false");
  await heart.click();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  if (!isMobile) {
    await expect(page.getByRole("link", { name: "Wishlist, 1 item" })).toBeVisible();
  }

  await signIn(page, phone, "/account/wishlist");
  // The merge runs after the first page load; the list then shows the one product once.
  await page.reload();
  await expect(page.getByTestId("wishlist-summary")).toHaveText("1 saved item");
  if (!isMobile) {
    // The header counts the account's list now (merged, so still one).
    await expect(page.getByRole("link", { name: "Wishlist, 1 item" })).toBeVisible();
  }
  const card = page.getByTestId("product-grid").locator(":scope > li");
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("heading", { name: product.title })).toBeVisible();
  await expect(card.getByRole("button", { name: /Add to Cart/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tn_wishlist"))).toBeNull();
  expect(await axeViolations(page)).toEqual([]);

  // The price-drop switch: on, and still on after a reload (kept in the account).
  const alertSwitch = card.getByRole("switch", { name: "Alert me if the price drops" });
  await expect(alertSwitch).not.toBeChecked();
  await alertSwitch.check();
  await expect(alertSwitch).toBeEnabled();
  await page.reload();
  await expect(alertSwitch).toBeChecked();

  // Saved at a higher price than today's: "Price ↓ N%".
  await request.post(
    `${MOCK}/__mock/wishlist/${product.variantId}?added_amount=${product.price * 2}`,
  );
  await page.reload();
  await expect(card.getByTestId("price-drop")).toHaveText("Price ↓ 50%");

  // The heart removes it, and the page shows the empty state.
  await card.getByRole("button", { name: `Save ${product.title} to wishlist` }).click();
  await expect(page.getByText("Your wishlist is empty")).toBeVisible();
});

test("signed out: /account/wishlist asks to sign in and comes back (EN and বাংলা)", async ({
  page,
}) => {
  for (const prefix of ["", "/bn"]) {
    await page.goto(`${prefix}/account/wishlist`);
    expect(new URL(page.url()).pathname).toBe(`${prefix}/account/login`);
    expect(new URL(page.url()).searchParams.get("next")).toBe(`${prefix}/account/wishlist`);
  }
});
