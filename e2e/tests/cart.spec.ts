import { expect, test } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Cart (#198-#202) on the mock Store API (E2E_MOCK=1). Products: i=2 Hikvision IPC2102-4MP in
// stock at ৳3,200; i=1 Uniview IPC2101-3MP low stock (2 left) at ৳2,350.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

test("add opens the drawer; cart page changes quantity, removes and shows the empty state", async ({
  page,
  isMobile,
}) => {
  const drawer = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Your cart (1)" })).toBeVisible();
  await expect(drawer.getByText("Hikvision IPC2102-4MP IP Camera")).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Checkout · ৳3,200" })).toHaveAttribute(
    "href",
    "/checkout",
  );
  await drawer.getByRole("link", { name: "View Cart" }).click();

  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const line = page.getByTestId("cart-line");
  await expect(line).toHaveCount(1);
  await line.getByRole("button", { name: "Increase quantity" }).click();
  await expect(page.getByText("Subtotal (2 items)")).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: /Quantity of/ })).toHaveAttribute(
    "aria-valuenow",
    "2",
  );
  // Reload keeps the cart (cookie).
  await page.reload();
  await expect(page.getByText("Subtotal (2 items)")).toBeVisible();

  await line.getByRole("button", { name: /^Remove / }).click();
  await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
});

// Issue 763: the drawer's lines are the cart page's controls.
test("drawer: Added line, linked title, stepper, remove, Continue shopping", async ({
  page,
  isMobile,
}) => {
  const drawer = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await expect(drawer.getByRole("status").first()).toHaveText("Added to your cart");
  await expect(
    drawer.getByRole("link", { name: "Hikvision IPC2102-4MP IP Camera" }),
  ).toHaveAttribute("href", "/hikvision-ipc2102-4mp");

  await drawer.getByRole("button", { name: "Increase quantity" }).click();
  // While the change is saving, Checkout cannot be followed (#758): no href, so no link role.
  await expect(
    drawer.locator("a[aria-disabled=true]", { hasText: "Checkout" }),
  ).not.toHaveAttribute("href");
  await expect(drawer.getByRole("heading", { name: "Your cart (2)" })).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Checkout · ৳6,400" })).toHaveAttribute(
    "href",
    "/checkout",
  );
  // Free-delivery strip unlocks at >= ৳5,000 from mock storefront.delivery.free_over (#910),
  // and no extra "Continue Shopping" button appears in the non-empty footer.
  await expect(drawer.getByTestId("free-delivery-strip")).toContainText(
    "You've unlocked FREE delivery!",
  );
  await expect(drawer.getByRole("button", { name: "Continue Shopping" })).toHaveCount(0);
  await expect(drawer.getByText("Added to your cart")).toHaveCount(0);

  await drawer.getByRole("button", { name: /^Remove / }).click();
  await expect(drawer.getByText("Your cart is empty")).toBeVisible();
  await expect(drawer.getByRole("link", { name: /^Checkout/ })).toHaveCount(0);
  await drawer.getByRole("button", { name: "Continue Shopping" }).click();
  await expect(drawer).toBeHidden();
  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
});

test("drawer: more than the stock is refused with a message", async ({ page, isMobile }) => {
  const drawer = await addFromProductPage(page, "/uniview-ipc2101-3mp", isMobile);
  await drawer.getByRole("button", { name: "Increase quantity" }).click();
  await expect(drawer.getByRole("heading", { name: "Your cart (2)" })).toBeVisible();
  await drawer.getByRole("button", { name: "Increase quantity" }).click();
  await expect(drawer.getByText(/Not enough stock/)).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Your cart (2)" })).toBeVisible();
});

test("more than the stock is refused with a message", async ({ page, isMobile }) => {
  const drawer = await addFromProductPage(page, "/uniview-ipc2101-3mp", isMobile);
  await expect(drawer).toBeVisible();
  await page.goto("/cart");
  const line = page.getByTestId("cart-line");
  await line.getByRole("button", { name: "Increase quantity" }).click();
  await expect(page.getByText("Subtotal (2 items)")).toBeVisible();
  await line.getByRole("button", { name: "Increase quantity" }).click();
  await expect(line.getByRole("status")).toHaveText(/Not enough stock/);
  await expect(page.getByText("Subtotal (2 items)")).toBeVisible();
});

// Issue 800: the stock changed while the product was in the cart (the checkout then sends the
// shopper back here). One product per project: the mock's stock override is shared.
test("a line that can no longer be ordered says why and blocks Checkout", async ({
  page,
  isMobile,
}) => {
  const [id, path] = isMobile
    ? ["prod_14", "/imou-ipc2114-4mp"]
    : ["prod_22", "/hikvision-ipc2122-3mp"];
  const mock = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
  const stock = (query = "") => page.request.post(`${mock}/__mock/stock?product=${id}${query}`);
  const blocked = page.locator("a[aria-disabled=true]", { hasText: "Checkout" });
  const notice = page.getByText("Some items are no longer available.");
  await addFromProductPage(page, path, isMobile);
  try {
    await page.goto("/cart");
    const line = page.getByTestId("cart-line");
    await line.getByRole("button", { name: "Increase quantity" }).click();
    await expect(page.getByText("Subtotal (2 items)")).toBeVisible();
    await expect(line.getByTestId("line-stock")).toHaveCount(0);
    await expect(blocked).toHaveCount(0);

    await stock("&state=low&left=1");
    await page.reload();
    await expect(line.getByTestId("line-stock")).toHaveText(
      "Only 1 left. Lower the quantity to continue.",
    );
    await expect(notice).toBeVisible();
    await expect(blocked).toHaveCount(2);
    await line.getByRole("button", { name: "Decrease quantity" }).click();
    await expect(page.getByText("Subtotal (1 item)")).toBeVisible();
    await expect(line.getByTestId("line-stock")).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    await expect(blocked).toHaveCount(0);

    await stock("&state=out");
    await page.reload();
    await expect(line.getByTestId("line-stock")).toHaveText(
      "Out of stock now. Remove it to continue.",
    );
    await expect(blocked).toHaveCount(2);
  } finally {
    await stock();
  }
});

test("two products, then the checkout link; no horizontal scroll", async ({ page, isMobile }) => {
  await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await addFromProductPage(page, "/uniview-ipc2101-3mp", isMobile);
  await page.goto("/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(2);
  await expect(page.getByText("Subtotal (2 items)")).toBeVisible();
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
  const checkout = page.getByRole("link", {
    name: isMobile ? "Checkout" : "Proceed to Checkout",
    exact: true,
  });
  await expect(checkout).toHaveAttribute("href", "/checkout");
  // One checkout button per layout: the summary's on desktop, the sticky bar's on phones.
  await expect(
    page.getByRole("link", { name: isMobile ? "Proceed to Checkout" : "Checkout", exact: true }),
  ).toBeHidden();
});

test("/bn cart: Bangla UI, Latin-digit prices", async ({ page, isMobile }) => {
  const drawer = await addFromProductPage(
    page,
    "/bn/hikvision-ipc2102-4mp",
    isMobile,
    "কার্টে যোগ করুন",
  );
  await expect(drawer.getByText("কার্টে যোগ হয়েছে")).toBeVisible();
  await expect(drawer.getByRole("button", { name: "পরিমাণ বাড়ান" })).toBeVisible();
  await expect(drawer.getByRole("link", { name: /^চেকআউট/ })).toHaveAttribute(
    "href",
    "/bn/checkout",
  );
  await page.goto("/bn/cart");
  await expect(page.getByText("সাবটোটাল (1টি পণ্য)")).toBeVisible();
  await expect(
    page.getByTestId("cart-line").getByText("৳3,200").filter({ visible: true }).first(),
  ).toBeVisible();
});

test("empty cart for a new visitor", async ({ page }) => {
  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your cart is empty" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start Shopping" })).toHaveAttribute("href", "/");
  // No wishlist button (wishlist does not exist yet) and no Recently Viewed before viewing products.
  await expect(page.getByRole("link", { name: /Wishlist/i })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Recently Viewed" })).toHaveCount(0);
});

test("empty cart shows Recently Viewed products after visiting product pages (#909)", async ({
  page,
}) => {
  await page.goto("/hikvision-ipc2102-4mp");
  await page.goto("/uniview-ipc2101-3mp");
  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recently Viewed", level: 2 })).toBeVisible();
  const grid = page.getByTestId("product-grid");
  await expect(grid.locator("> li")).toHaveCount(2);
  await expect(grid.getByText("Uniview IPC2101-3MP IP Camera")).toBeVisible();
  await expect(grid.getByText("Hikvision IPC2102-4MP IP Camera")).toBeVisible();
});

test("a shop with 0 % VAT says nothing about VAT on the product page or in the cart (issue 627)", async ({
  page,
  isMobile,
}) => {
  const drawer = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await expect(drawer).toBeVisible();
  // <main> only: the footer may name the shop's BIN, which is a registration number, not a price.
  const main = page.getByRole("main");
  await expect(main.getByText(/VAT|ভ্যাট/)).toHaveCount(0);
  await page.goto("/cart");
  await expect(main.getByText("Subtotal (1 item)")).toBeVisible();
  await expect(main.getByText(/VAT|ভ্যাট/)).toHaveCount(0);
});

// Issue 724: the header's cart count and subtotal are read in the browser; cached pages stay the
// same for everyone.
test("header cart: count after add, quantity change, remove and reload; subtotal on desktop", async ({
  page,
  isMobile,
}) => {
  await page.goto("/hikvision-ipc2102-4mp");
  const named = (name: string | RegExp) =>
    page.getByRole("link", { name, exact: typeof name === "string" });
  await expect(named("Cart").first()).toBeVisible();
  await expect(page.getByTestId("cart-count")).toHaveCount(0);

  const drawer = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await expect(named(/^Cart\b.* 1 item/).first()).toBeVisible();
  if (!isMobile) {
    await expect(page.getByTestId("cart-total")).toHaveText("৳3,200");
    await expect(page.getByTestId("cart-items")).toHaveText("1 item");
  }

  await drawer.getByRole("button", { name: "Increase quantity" }).click();
  await expect(named(/^Cart\b.* 2 items/).first()).toBeVisible();
  await expect(page.getByTestId("cart-count").first()).toHaveAttribute("data-count", "2");
  if (!isMobile) {
    await expect(page.getByTestId("cart-total")).toHaveText("৳6,400");
    await expect(page.getByTestId("cart-items")).toHaveText("2 items");
  }

  // A fresh page load reads the cart from the cookie.
  await page.goto("/bn/hikvision-ipc2102-4mp");
  await expect(named(/^কার্ট.* 2টি পণ্য/).first()).toBeVisible();

  await page.goto("/cart");
  await page
    .getByTestId("cart-line")
    .getByRole("button", { name: /^Remove / })
    .click();
  await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
  await expect(page.getByTestId("cart-count")).toHaveCount(0);
  await expect(named("Cart").first()).toBeVisible();
});

test("cart page shows desktop steps / mobile M07 bar, Request Quotation link, and Clear Cart (#908, #911)", async ({
  page,
  isMobile,
}) => {
  await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await page.goto("/cart");
  if (isMobile) {
    await expect(page.getByRole("heading", { name: "My Cart (1)", level: 1 })).toBeVisible();
    await expect(page.locator("[data-bottom-nav]")).toBeHidden();
    const sticky = page.locator("[data-cart-sticky]");
    await expect(sticky).toBeVisible();
    const stickyBox = await sticky.boundingBox();
    expect(Math.round(stickyBox?.height ?? 0)).toBe(84);
    await expect(page.getByTestId("free-delivery-strip")).toContainText(
      "Add ৳1,800 more for FREE delivery",
    );
  } else {
    const steps = page.getByRole("navigation", { name: "Checkout steps" }).getByRole("listitem");
    await expect(steps).toHaveCount(4);
  }
  // Below storefront.delivery.free_over (৳5,000 in mock): "Calculated at checkout".
  await expect(page.getByText("Calculated at checkout")).toBeVisible();
  await expect(page.getByText(/Move to wishlist|Delivery by/)).toHaveCount(0);
  // Above storefront.delivery.free_over: "FREE".
  await addFromProductPage(page, "/uniview-ipc2101-3mp", isMobile);
  await page.goto("/cart");
  await expect(page.getByText("FREE", { exact: true })).toBeVisible();
  if (isMobile) {
    await expect(page.getByTestId("free-delivery-strip")).toContainText(
      "You've unlocked FREE delivery!",
    );
  }
  await expect(page.getByRole("link", { name: "Request Quotation (B2B)" })).toHaveAttribute(
    "href",
    "/contact",
  );
  await page.getByRole("button", { name: "Clear Cart" }).click();
  await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
});

// Issue 873: every card that can be bought has its own Add to Cart; no hover or Quick view needed.
test("listing card: Add to Cart opens the drawer with that product; none on unbuyable cards", async ({
  page,
  isMobile,
}) => {
  await page.goto("/cctv-camera/ip-camera?limit=60");
  const grid = page.getByTestId("product-grid");
  const card = grid.locator("li", { hasText: "Uniview IPC2101-3MP IP Camera" });
  const add = card.getByRole("button", { name: "Add to Cart: Uniview IPC2101-3MP IP Camera" });
  await expect(add.getByText(isMobile ? "Add" : "Add to Cart", { exact: true })).toBeVisible();
  await add.click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("link", { name: "Uniview IPC2101-3MP IP Camera" })).toBeVisible();
  await expect(page.getByTestId("cart-count").first()).toHaveAttribute("data-count", "1");
  // Out of stock and call for price: the backend would refuse them, so no button.
  await expect(grid.locator('li[data-stock="out_of_stock"]').first()).toBeVisible();
  await expect(
    grid.locator('li[data-stock="out_of_stock"]').getByRole("button", { name: /^Add/ }),
  ).toHaveCount(0);
  await expect(
    grid.locator("li", { hasText: "Call for price" }).getByRole("button", { name: /^Add/ }),
  ).toHaveCount(0);
});

test("added-to-cart dark toast shows bottom-left with working Undo (#901)", async ({
  page,
  isMobile,
}) => {
  const drawer = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await expect(drawer).toBeVisible();
  const toast = page.getByTestId("toast").first();
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("Added to cart: Hikvision IPC2102-4MP IP Camera");
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(toast).toHaveCount(0);
  await expect(drawer).toBeHidden();
  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
});
