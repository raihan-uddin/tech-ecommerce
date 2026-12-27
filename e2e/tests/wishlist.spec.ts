import { expect, test, type APIRequestContext } from "@playwright/test";
import { axeViolations, newCustomer, sendAddsTwice, signIn } from "./helpers.ts";

// Wishlist (issue 196) on the mock Store API (E2E_MOCK=1): a guest's hearts are kept in the
// browser and merged into the account at sign-in (no duplicates); /account/wishlist lists the
// saved products with Add to Cart, a heart to remove and "Price ↓ N%" after a price drop; the
// desktop header shows the count. Desktop and mobile (playwright projects).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const IN_STOCK = "/uniview-ipc2101-3mp";
/** Out of stock in the mock (see account-extras.spec.ts): Add All to Cart leaves it out. */
const SOLD_OUT = "/dahua-ipc2100-2mp";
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
    // One link at this width; two for a moment would fail toBeVisible as "two elements".
    await expect(page.getByRole("link", { name: "Wishlist, 1 item" })).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Wishlist, 1 item" })).toBeVisible();
  }

  await signIn(page, phone, "/account/wishlist");
  // The merge runs after the first page load; the list then shows the one product once.
  await page.reload();
  // F-29: the count, then (the mock shop offers price alerts, none switched on yet) how to get them.
  await expect(page.getByTestId("wishlist-summary")).toHaveText(
    "1 saved item · turn on price-drop alerts per item",
  );
  if (!isMobile) {
    // The header counts the account's list now (merged, so still one).
    // One link at this width; two for a moment would fail toBeVisible as "two elements".
    await expect(page.getByRole("link", { name: "Wishlist, 1 item" })).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Wishlist, 1 item" })).toBeVisible();
  }
  const card = page.getByTestId("product-grid").locator(":scope > li");
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("heading", { name: product.title })).toBeVisible();
  await expect(card.getByRole("button", { name: /Add to Cart/ })).toBeVisible();
  // Cleared once the merge is done (the header count, on desktop, does not wait for that).
  await expect.poll(() => page.evaluate(() => localStorage.getItem("tn_wishlist"))).toBeNull();
  expect(await axeViolations(page)).toEqual([]);

  // The price-drop switch: on, and still on after a reload (kept in the account).
  const alertSwitch = card.getByRole("switch", { name: "Alert me if the price drops" });
  await expect(alertSwitch).not.toBeChecked();
  await alertSwitch.check();
  await expect(alertSwitch).toBeEnabled();
  await page.reload();
  await expect(alertSwitch).toBeChecked();
  // A switch is on: now the promise holds.
  await expect(page.getByTestId("wishlist-summary")).toHaveText(
    "1 saved item · we’ll alert you on price drops",
  );

  // Saved at a higher price than today's: "↓ ৳X since added" (M21), X = the fall in taka.
  await request.post(
    `${MOCK}/__mock/wishlist/${product.variantId}?added_amount=${product.price * 2}`,
  );
  await page.reload();
  await expect(card.getByTestId("price-drop")).toHaveText(
    `↓ ৳${product.price.toLocaleString("en-IN")} since added`,
  );

  // The heart removes it, and the page shows the empty state.
  await card.getByRole("button", { name: `Save ${product.title} to wishlist` }).click();
  await expect(page.getByText("Your wishlist is empty")).toBeVisible();
});

// A tap does what the shopper saw, also before the account's list has arrived, and the late (older)
// list never undoes it.
test("a heart tapped while the account's list is still loading removes or saves, and stays so", async ({
  page,
  request,
  isMobile,
}) => {
  const saved = await productOf(request, IN_STOCK);
  const other = await productOf(request, SOLD_OUT);
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  const headers = { authorization: `Bearer ${token}` };
  await request.post(`${MOCK}/store/customers/me/wishlist`, {
    headers,
    data: { variant_ids: [saved.variantId] },
  });
  await signIn(page, phone, "/account/wishlist");

  /** Opens `path`; the list as it was then arrives only after `tap`. */
  const tapFirst = async (path: string, tap: () => Promise<void>) => {
    let arrive!: () => void;
    const tapped = new Promise<void>((resolve) => (arrive = resolve));
    await page.route("**/api/wishlist", async (route) => {
      const response = await route.fetch();
      await tapped;
      await route.fulfill({ response });
    });
    const asked = page.waitForRequest("**/api/wishlist");
    const late = page.waitForResponse("**/api/wishlist");
    await page.goto(path);
    await asked;
    await tap();
    arrive();
    await (await late).finished();
    await page.unroute("**/api/wishlist");
  };
  const onAccount = async () => {
    const res = await request.get(`${MOCK}/store/customers/me/wishlist`, { headers });
    const { items } = (await res.json()) as { items: { variant_id: string }[] };
    return items.map((i) => i.variant_id);
  };

  // The wishlist page: the heart shows "saved" at once, and one tap removes the product.
  await tapFirst("/account/wishlist", async () => {
    const heart = page.getByRole("button", { name: `Save ${saved.title} to wishlist` });
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    await heart.click();
    await expect(page.getByText("Your wishlist is empty")).toBeVisible();
  });
  expect(await onAccount()).toEqual([]);

  // A product page: saved, and the older, empty list does not switch the heart off again.
  const heart = page.getByRole("button", { name: "Add to Wishlist" });
  await tapFirst(SOLD_OUT, async () => {
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", "true");
  });
  if (!isMobile) {
    // One link at this width; two for a moment would fail toBeVisible as "two elements".
    await expect(page.getByRole("link", { name: "Wishlist, 1 item" })).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Wishlist, 1 item" })).toBeVisible();
  }
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  expect(await onAccount()).toEqual([other.variantId]);
});

// F-29 (issue 196): Add All to Cart adds what can be bought now and names the rest; Share List
// shares the names and links as text (copied where the browser has no share sheet).
test("Add All to Cart names what it skipped; Share List copies the list; বাংলা labels", async ({
  page,
  context,
  request,
}) => {
  const inStock = await productOf(request, IN_STOCK);
  const soldOut = await productOf(request, SOLD_OUT);
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  await request.post(`${MOCK}/store/customers/me/wishlist`, {
    headers: { authorization: `Bearer ${token}` },
    data: { variant_ids: [soldOut.variantId, inStock.variantId] },
  });
  // No share sheet here, so the list is copied.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(page, phone, "/account/wishlist");
  await expect(page.getByTestId("product-grid").locator(":scope > li")).toHaveCount(2);

  // The network repeats the press (issue 2083): added once, and the repeat names the rest too.
  const presses = await sendAddsTwice(page);
  await page.getByRole("button", { name: "Add All to Cart" }).click();
  await expect(page.getByTestId("wishlist-actions-status")).toHaveText(
    `1 item added to your cart. Not added (out of stock or call for price): ${soldOut.title}.`,
  );
  // The cart has the in-stock product, not the sold-out one.
  await page.goto("/cart");
  const lines = page.getByTestId("cart-line");
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText(inStock.title);
  await expect(page.getByText("Subtotal (1 item)").first()).toBeVisible();
  expect(presses()).toBe(1);
  await page.goto("/account/wishlist");

  await page.getByRole("button", { name: "Share List" }).click();
  await expect(page.getByTestId("wishlist-actions-status")).toHaveText(
    "List copied. Paste it into a message to share it.",
  );
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("My wishlist");
  expect(copied).toContain(`${inStock.title}: `);
  expect(copied).toContain(IN_STOCK);
  expect(copied).toContain(SOLD_OUT);

  await page.goto("/bn/account/wishlist");
  // No price-drop switch on yet: how to turn them on, not a promise.
  await expect(page.getByTestId("wishlist-summary")).toHaveText(
    "2টি সংরক্ষিত পণ্য · প্রতিটি পণ্যে দাম কমার সতর্কতা চালু করুন",
  );
  await expect(page.getByRole("button", { name: "সব কার্টে যোগ করুন" })).toBeVisible();
  await expect(page.getByRole("button", { name: "তালিকা শেয়ার করুন" })).toBeVisible();
  // Every button of a card stays inside it, the heart beside a long Bangla label too (issue 2141).
  const outside = await page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((cards) =>
      cards.flatMap((card) => {
        const edge = card.getBoundingClientRect().right + 0.5;
        return [...card.querySelectorAll("a, button")]
          .filter((el) => el.getBoundingClientRect().width > 0)
          .filter((el) => el.getBoundingClientRect().right > edge)
          .map((el) => el.getAttribute("aria-label") ?? el.textContent);
      }),
    );
  expect(outside).toEqual([]);
  expect(await axeViolations(page)).toEqual([]);
});

// Issue 1555: a guest's wishlist page shows the list kept in the browser, with a prompt to sign
// in to keep it, instead of the sign-in wall.
test("signed out: /account/wishlist shows the browser's list and a sign-in prompt (EN and বাংলা)", async ({
  page,
  request,
}) => {
  const product = await productOf(request, IN_STOCK);

  // The heart on the product page saves to this browser.
  await page.goto(IN_STOCK);
  const heart = page.getByRole("button", { name: "Add to Wishlist" });
  await heart.click();
  await expect(heart).toHaveAttribute("aria-pressed", "true");

  await page.goto("/account/wishlist");
  expect(new URL(page.url()).pathname).toBe("/account/wishlist");
  const card = page.getByTestId("product-grid").locator(":scope > li");
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("heading", { name: product.title })).toBeVisible();
  await expect(page.getByTestId("wishlist-summary")).toHaveText("1 saved item");
  // No price alert for a guest: it needs the account.
  await expect(card.getByRole("switch")).toHaveCount(0);
  const prompt = page.getByTestId("wishlist-guest-prompt");
  await expect(prompt).toContainText("Sign in to keep it");
  const signIn = prompt.getByRole("link", { name: "Sign in" });
  await signIn.focus();
  await expect(signIn).toBeFocused();
  expect(new URL(page.url()).searchParams.get("v")).toBe(product.variantId);
  const link = new URL((await signIn.getAttribute("href"))!, page.url());
  expect(link.pathname).toBe("/account/login");
  expect(link.searchParams.get("next")).toBe("/account/wishlist");
  // Nothing wider than the screen (390 px on the phone project).
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(await axeViolations(page)).toEqual([]);

  // The heart on the card removes it; the page shows the empty state and the list is gone.
  await card.getByRole("button", { name: `Save ${product.title} to wishlist` }).click();
  await expect(page.getByText("Your wishlist is empty")).toBeVisible();
  await expect(prompt).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get("v")).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("tn_wishlist"))).toBeNull();

  // বাংলা: the same list from the same browser, with the translated prompt.
  await page.evaluate(
    (id) => localStorage.setItem("tn_wishlist", JSON.stringify([id])),
    product.variantId,
  );
  await page.goto("/bn/account/wishlist");
  await expect(page.getByTestId("product-grid").locator(":scope > li")).toHaveCount(1);
  const promptBn = page.getByTestId("wishlist-guest-prompt");
  await expect(promptBn).toContainText("তালিকাটি রেখে দিতে লগইন করুন");
  const linkBn = new URL(
    (await promptBn.getByRole("link", { name: "লগইন" }).getAttribute("href"))!,
    page.url(),
  );
  expect(linkBn.pathname).toBe("/bn/account/login");
  expect(linkBn.searchParams.get("next")).toBe("/bn/account/wishlist");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
