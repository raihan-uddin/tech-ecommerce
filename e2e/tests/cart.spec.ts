import { expect, test, type Page } from "@playwright/test";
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

// Issue 1098: the drawer is a script of its own, fetched when a button is first hovered, tapped or focused.
test("the drawer's script waits for the shopper, and a slow one loses no add", async ({
  page,
  isMobile,
}) => {
  const withDrawer: string[] = [];
  page.on("response", async (res) => {
    if (res.request().resourceType() !== "script") return;
    if ((await res.text().catch(() => "")).includes("drawer-line")) withDrawer.push(res.url());
  });
  await page.goto("/hikvision-ipc2102-4mp", { waitUntil: "networkidle" });
  expect(withDrawer).toEqual([]);
  await page.route(/\/_next\/static\/.+\.js/, async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  const add = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? add.last() : add.first()).click();
  // The header counts the item at once; the drawer follows with its script.
  await expect(page.getByTestId("cart-count").first()).toHaveAttribute("data-count", "1");
  const drawer = page.getByRole("dialog");
  await expect(drawer).toHaveCount(0);
  await expect(drawer.getByRole("heading", { name: "Your cart (1)" })).toBeVisible();
  expect(withDrawer).toHaveLength(1);
});

/** The message that stands in for a drawer that is late or never comes, and its way to the cart. */
const drawerToast = (page: Page) =>
  page.getByTestId("toast").filter({ hasText: "Added to your cart" });

test("a drawer that takes too long: one message, and nothing opens later", async ({
  page,
  isMobile,
}) => {
  await page.goto("/hikvision-ipc2102-4mp", { waitUntil: "networkidle" });
  let arrived = 0;
  await page.route(/\/_next\/static\/.+\.js/, async (route) => {
    await new Promise((r) => setTimeout(r, 4000));
    await route.continue();
    arrived++;
  });
  const add = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? add.last() : add.first()).click();
  await expect(drawerToast(page)).toBeInViewport();
  expect(arrived).toBe(0);
  await expect.poll(() => arrived, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("toast")).toHaveCount(1);
  // The script is there now: the next add opens the drawer, and the message goes.
  await (isMobile ? add.last() : add.first()).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(drawerToast(page)).toHaveCount(0);
});

test("the drawer does not take the focus from a shopper who is typing", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the search field is in the header on desktop");
  await page.goto("/hikvision-ipc2102-4mp", { waitUntil: "networkidle" });
  await page.route(/\/_next\/static\/.+\.js/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.getByRole("button", { name: "Add to Cart", exact: true }).first().click();
  const search = page.locator("header input").first();
  await search.focus();
  await expect(drawerToast(page)).toBeVisible();
  await expect(search).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

for (const width of [390, 834]) {
  test(`${width} px: without the drawer's script every place that adds says so`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "sets its own width");
    await page.setViewportSize({ width, height: 844 });
    for (const [path, button] of [
      ["/cctv-camera", "form:has(input[name=variant_id]) button"],
      ["/hikvision-ipc2102-4mp", "[data-sticky-cta] button[type=submit]:not([name=intent])"],
    ] as const) {
      // The page has the sticky button on phones only.
      if (width > 390 && path !== "/cctv-camera") continue;
      await page.unrouteAll();
      await page.goto(path, { waitUntil: "networkidle" });
      await page.route(/\/_next\/static\/.+\.js/, (r) => r.fulfill({ status: 404, body: "" }));
      await page.locator(button).last().click();
      await expect(drawerToast(page)).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    // Only the drawer's script is missing in this story, not the cart page's.
    await page.unrouteAll();
    await drawerToast(page).getByRole("link", { name: "View Cart" }).click();
    await expect(page).toHaveURL(/\/cart$/);
    await expect(page.getByTestId("cart-line").first()).toBeVisible();
    await expect(drawerToast(page)).toHaveCount(0);
  });
}

for (const [path, spoken] of [
  ["/cctv-camera", "Added to your cart"],
  ["/bn/cctv-camera", "কার্টে যোগ হয়েছে"],
] as const) {
  test(`${path}: without the drawer's script a card's add is still counted, and spoken once`, async ({
    page,
  }) => {
    await page.goto(path, { waitUntil: "networkidle" });
    let refused = 0;
    await page.route(/\/_next\/static\/.+\.js/, (route) => {
      refused++;
      return route.fulfill({ status: 404, body: "" });
    });
    const card = page.locator("form:has(input[name=variant_id])").first();
    await card.getByRole("button").click();
    await expect(page.locator("[aria-live=polite]").getByText(spoken)).toHaveCount(1);
    await expect(page.getByText(spoken)).toHaveCount(1);
    await expect(page.getByTestId("cart-count").first()).toHaveAttribute("data-count", "1");
    expect(refused).toBeGreaterThan(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // A second add counts too.
    await card.getByRole("button").click();
    await expect(page.getByTestId("cart-count").first()).toHaveAttribute("data-count", "2");
    await expect(page.getByTestId("toast")).toHaveCount(1);
  });
}

test("a refused add takes the message of the add before away", async ({ page }) => {
  await page.goto("/cctv-camera", { waitUntil: "networkidle" });
  await page.route(/\/_next\/static\/.+\.js/, (r) => r.fulfill({ status: 404, body: "" }));
  // Two in stock (mock).
  const card = page
    .locator("form:has(input[name=variant_id])")
    .filter({ has: page.getByRole("button", { name: /Uniview IPC2101-3MP/ }) });
  for (const n of ["1", "2"]) {
    await card.getByRole("button").click();
    await expect(page.getByTestId("cart-count").first()).toHaveAttribute("data-count", n);
    await expect(drawerToast(page)).toHaveCount(1);
  }
  await card.getByRole("button").click();
  await expect(card.getByRole("alert")).not.toBeEmpty();
  await expect(drawerToast(page)).toHaveCount(0);
});

test("a refused add also drops the message that still waits for the drawer's script", async ({
  page,
}) => {
  await page.goto("/cctv-camera", { waitUntil: "networkidle" });
  let arrived = 0;
  await page.route(/\/_next\/static\/.+\.js/, async (route) => {
    await new Promise((r) => setTimeout(r, 4000));
    await route.continue().catch(() => {});
    arrived++;
  });
  // Two in stock (mock).
  const card = page
    .locator("form:has(input[name=variant_id])")
    .filter({ has: page.getByRole("button", { name: /Uniview IPC2101-3MP/ }) });
  for (const n of ["1", "2"]) {
    await card.getByRole("button").click();
    await expect(page.getByTestId("cart-count").first()).toHaveAttribute("data-count", n);
  }
  await card.getByRole("button").click();
  await expect(card.getByRole("alert")).not.toBeEmpty();
  await expect.poll(() => arrived, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  await expect(drawerToast(page)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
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
  // Free-delivery strip (issue 1028) is unlocked at ৳6,400 (>= ৳5,000), and no extra "Continue
  // Shopping" button in the non-empty footer (#910).
  await expect(drawer.getByTestId("free-delivery-strip")).toContainText(
    "You've unlocked FREE delivery!",
  );
  await expect(drawer.getByRole("button", { name: "Continue Shopping" })).toHaveCount(0);
  await expect(drawer.getByText("Added to your cart")).toHaveCount(0);

  await drawer.getByRole("button", { name: /^Remove / }).click();
  await expect(drawer.getByText("Your cart is empty")).toBeVisible();
  await expect(drawer.getByTestId("free-delivery-strip")).toHaveCount(0);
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

for (const [prefix, words] of [
  ["", "Not enough stock for that quantity. Lower it or call us."],
  ["/bn", "এই পরিমাণে স্টক নেই। পরিমাণ কমান অথবা আমাদের কল করুন।"],
] as const) {
  test(`${prefix || "/en"} product page: says when the cart already has all there is`, async ({
    page,
    isMobile,
  }) => {
    await addFromProductPage(page, "/uniview-ipc2101-3mp", isMobile);
    await page.goto("/cart");
    await page.getByRole("button", { name: "Increase quantity" }).click();
    await expect(page.getByText("Subtotal (2 items)")).toBeVisible();
    await page.goto(`${prefix}/uniview-ipc2101-3mp`);
    const add = page.getByRole("button", {
      name: prefix ? "কার্টে যোগ করুন" : "Add to Cart",
      exact: true,
    });
    await add.filter({ visible: true }).first().click();
    await expect(page.getByText(words)).toBeVisible();
  });
}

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
    for (const n of [2, 3, 4]) {
      await line.getByRole("button", { name: "Increase quantity" }).click();
      await expect(page.getByText(`Subtotal (${n} items)`)).toBeVisible();
    }
    await expect(line.getByTestId("line-stock")).toHaveCount(0);
    await expect(blocked).toHaveCount(0);

    await stock("&state=low&left=1");
    await page.reload();
    await expect(line.getByTestId("line-stock")).toHaveText(
      "Only 1 left. Lower the quantity to continue.",
    );
    await expect(notice).toBeVisible();
    await expect(blocked).toHaveCount(2);
    // One press goes from 4 to the 1 that is left: 3 and 2 would be refused (issue 1775).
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
  // No wishlist button in the empty cart (only the header's link) and no Recently Viewed before
  // viewing products.
  await expect(page.getByRole("main").getByRole("link", { name: /Wishlist/i })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Recently Viewed" })).toHaveCount(0);
});

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
/** The visitor's cookie choice (the suite's default is "denied"), set before the first page loads. */
const consent = (page: Page, choice: "granted" | "denied") =>
  page.addInitScript((c) => window.localStorage.setItem("tn_consent", c), choice);
const recentCookie = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === "tn_recent");

for (const c of [
  { prefix: "", title: "Your cart is empty", recent: "Recently Viewed" },
  { prefix: "/bn", title: "আপনার কার্ট খালি", recent: "সম্প্রতি দেখা পণ্য" },
]) {
  test(`${c.prefix}/cart: Recently Viewed after two product views, with cookies accepted (#909)`, async ({
    page,
  }) => {
    await consent(page, "granted");
    await page.goto(`${c.prefix}/hikvision-ipc2102-4mp`);
    await expect.poll(async () => (await recentCookie(page))?.value).toBeTruthy();
    await page.goto(`${c.prefix}/uniview-ipc2101-3mp`);
    await expect.poll(async () => (await recentCookie(page))?.value).toContain("%2C");
    await page.goto(`${c.prefix}/cart`);
    await expect(page.getByRole("heading", { name: c.title, level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: c.recent, level: 2 })).toBeVisible();
    const grid = page.getByTestId("product-grid");
    await expect(grid.locator("> li")).toHaveCount(2);
    // Newest first.
    await expect(grid.locator("> li").nth(0)).toContainText("Uniview IPC2101-3MP");
    await expect(grid.locator("> li").nth(1)).toContainText("Hikvision IPC2102-4MP");
    // "See all" opens the recently viewed page (issue 1070).
    await expect(page.getByTestId("recent-see-all")).toHaveAttribute(
      "href",
      `${c.prefix}/recently-viewed`,
    );
  });
}

test("no tn_recent cookie and no Recently Viewed row without cookie consent (#909)", async ({
  page,
}) => {
  // An older cookie from before the visitor declined is removed on the next product view.
  await page.context().addCookies([{ name: "tn_recent", value: "prod_old", url: BASE }]);
  await consent(page, "denied");
  await page.goto("/hikvision-ipc2102-4mp");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect.poll(() => recentCookie(page)).toBeUndefined();
  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recently Viewed" })).toHaveCount(0);
});

test("a tn_recent cookie with an unknown product still renders the empty cart (#909)", async ({
  page,
}) => {
  await page.context().addCookies([{ name: "tn_recent", value: "prod_does_not_exist", url: BASE }]);
  const response = await page.goto("/cart");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recently Viewed" })).toHaveCount(0);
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
    // Phone cart M07 shows the free-delivery progress strip (issue 1028), below ৳5,000 here.
    await expect(page.getByTestId("free-delivery-strip")).toContainText(
      "Just ৳1,800 more and delivery is FREE",
    );
    // "Order Summary" stays a heading for screen readers.
    await expect(page.getByRole("heading", { name: "Order Summary", level: 2 })).toHaveCount(1);
  } else {
    const steps = page.getByRole("navigation", { name: "Checkout steps" }).getByRole("listitem");
    await expect(steps).toHaveCount(4);
    await expect(page.getByTestId("free-delivery-strip")).toBeHidden();
  }
  // Below storefront.delivery.free_over (৳5,000 in mock): "Calculated at checkout".
  await expect(page.getByText("Calculated at checkout")).toBeVisible();
  await expect(page.getByText(/Delivery by/)).toHaveCount(0);
  await expect(page.getByText("FREE", { exact: true })).toHaveCount(0);
  // At or above it: checkout waives the fee (#964), so the row says FREE.
  await addFromProductPage(page, "/uniview-ipc2101-3mp", isMobile);
  await page.goto("/cart");
  if (isMobile) {
    await expect(page.getByTestId("free-delivery-strip")).toContainText(
      "You've unlocked FREE delivery!",
    );
  }
  await expect(page.getByText("FREE", { exact: true })).toBeVisible();
  await expect(page.getByText("Calculated at checkout")).toHaveCount(0);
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
  await expect(toast).toContainText("Added to cart: Hikvision IPC2102-4MP IP Camera");
  // Phones draw the toast once the full-screen drawer is closed.
  if (isMobile) {
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  }
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(toast).toHaveCount(0);
  await expect(drawer).toBeHidden();
  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
});

test("Undo after adding more of a line already in the cart goes back to the old quantity (#901)", async ({
  page,
  isMobile,
}) => {
  const first = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await page.keyboard.press("Escape");
  await expect(first).toBeHidden();
  await page.getByTestId("toast").first().getByRole("button", { name: "Dismiss" }).click();
  // Second add of the same product: the line goes 1 → 2, and Undo takes it back to 1.
  const drawer = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  const toast = page.getByTestId("toast").first();
  await expect(toast).toHaveClass(/bg-surface-dark/);
  if (isMobile) await page.keyboard.press("Escape");
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(toast).toHaveCount(0);
  // Desktop: the drawer stays open beside the toast, showing the old quantity.
  if (!isMobile) await expect(drawer).toBeVisible();
  await page.goto("/cart");
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
  await expect(page.getByRole("spinbutton").first()).toHaveAttribute("aria-valuenow", "1");
});

test("phones: the toast never covers the drawer's Checkout or the sticky buy bar (#901)", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phone layout");
  const overlap = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number },
  ) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const drawer = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  const toast = page.getByTestId("toast").first();
  // Drawer open: the toast is announced but not drawn, so it covers nothing in the drawer.
  await expect(toast).toBeAttached();
  const region = await page.locator("[data-toast-region]").boundingBox();
  expect(region?.width ?? 0).toBeLessThanOrEqual(1);
  // Nothing sits on the drawer's Close or Checkout: each is the element at its own centre.
  for (const target of [
    drawer.getByRole("button", { name: "Close" }),
    drawer.getByRole("link", { name: /^Checkout/ }),
  ]) {
    expect(
      await target.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }),
    ).toBe(true);
  }
  // Drawer closed: the toast sits above the product page's sticky buy bar.
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  const bar = page.locator("[data-sticky-cta]").last();
  await expect(bar).toBeVisible();
  await expect
    .poll(async () => overlap((await toast.boundingBox())!, (await bar.boundingBox())!))
    .toBe(false);
});

test("/bn: the added-to-cart toast is in Bangla (#901)", async ({ page, isMobile }) => {
  await addFromProductPage(page, "/bn/hikvision-ipc2102-4mp", isMobile, "কার্টে যোগ করুন");
  if (isMobile) await page.keyboard.press("Escape");
  const toast = page.getByTestId("toast").first();
  await expect(toast).toContainText("কার্টে যোগ হয়েছে:");
  await expect(toast.getByRole("button", { name: "পূর্বাবস্থায় ফিরুন" })).toBeVisible();
});

test("pages with product cards carry the drawer's cart texts only, not the cart page's (issue 1098)", async ({
  request,
}) => {
  // The one cart drawer is in the layout, with the texts it reads. The cards take their labels as
  // props, so a grid sends no texts of its own: the whole "cart" group was 4 KB of every page with
  // product cards (7 KB in Bangla).
  for (const path of ["/", "/cctv-camera/ip-camera", "/search?q=camera", "/bn"]) {
    const html = await (await request.get(path)).text();
    expect(html, path).toContain("drawerTitle");
    expect(html, path).not.toContain("stepPayment");
  }
});

test("several quick adds: one drawer with the whole cart, Close works, one Added toast", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  const grid = page.getByRole("region", { name: "Featured Products" });
  const adds = grid.getByRole("button", { name: /^Add to Cart: / });
  await expect(adds.nth(2)).toBeAttached();
  // Three different products, clicked in one go before any answer arrives (owner's report, 5 Dec).
  await adds.evaluateAll((buttons) => {
    for (const i of [0, 1, 2]) (buttons[i] as HTMLButtonElement).click();
  });
  const drawer = page.getByRole("dialog");
  await expect(drawer).toHaveCount(1);
  await expect(drawer).toHaveAccessibleName("Your cart (3)");
  await expect(page.getByTestId("toast")).toHaveCount(1);
  // + in the drawer changes the one cart, and Close really closes.
  await drawer.getByRole("button", { name: "Increase quantity" }).first().click();
  await expect(drawer).toHaveAccessibleName("Your cart (4)");
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  if (!isMobile) await expect(page.getByTestId("toast")).toHaveCount(1);
});

for (const c of [
  {
    prefix: "",
    addLabel: "Add to Cart",
    incLabel: "Increase quantity",
    decLabel: "Decrease quantity",
    below: "Just ৳1,800 more and delivery is FREE",
    unlocked: "You've unlocked FREE delivery!",
    progressLabel: "Free delivery progress",
  },
  {
    prefix: "/bn",
    addLabel: "কার্টে যোগ করুন",
    incLabel: "পরিমাণ বাড়ান",
    decLabel: "পরিমাণ কমান",
    below: "আর মাত্র ৳1,800 কিনলেই ডেলিভারি ফ্রি",
    unlocked: "আপনি ফ্রি ডেলিভারি পেয়ে গেছেন!",
    progressLabel: "ফ্রি ডেলিভারির অগ্রগতি",
  },
]) {
  test(`${c.prefix || "/"} free-delivery strip: below, live quantity change to unlocked and back, phone cart (issue 1028)`, async ({
    page,
    isMobile,
  }) => {
    const drawer = await addFromProductPage(
      page,
      `${c.prefix}/hikvision-ipc2102-4mp`,
      isMobile,
      c.addLabel,
    );
    const strip = drawer.getByTestId("free-delivery-strip");
    await expect(strip).toBeVisible();
    await expect(strip).toContainText(c.below);
    const bar = strip.getByRole("progressbar", { name: c.progressLabel });
    await expect(bar).toHaveAttribute("aria-valuenow", "3200");
    await expect(bar).toHaveAttribute("aria-valuemax", "5000");

    // Live update on + in drawer: 2 × ৳3,200 = ৳6,400 >= ৳5,000 -> unlocked.
    await drawer.getByRole("button", { name: c.incLabel }).click();
    await expect(strip).toContainText(c.unlocked);
    await expect(bar).toHaveAttribute("aria-valuenow", "5000");

    // Live update on - in drawer: back to ৳3,200 -> below threshold.
    await drawer.getByRole("button", { name: c.decLabel }).click();
    await expect(strip).toContainText(c.below);
    await expect(bar).toHaveAttribute("aria-valuenow", "3200");

    // Cart page: phone cart shows the strip and updates on quantity change; desktop hides it.
    await page.goto(`${c.prefix}/cart`);
    const cartStrip = page.getByTestId("free-delivery-strip");
    if (isMobile) {
      await expect(cartStrip).toBeVisible();
      await expect(cartStrip).toContainText(c.below);
      const cartBar = cartStrip.getByRole("progressbar", { name: c.progressLabel });
      await expect(cartBar).toHaveAttribute("aria-valuenow", "3200");
      await page.getByTestId("cart-line").getByRole("button", { name: c.incLabel }).click();
      await expect(cartStrip).toContainText(c.unlocked);
      await expect(cartBar).toHaveAttribute("aria-valuenow", "5000");
    } else {
      await expect(cartStrip).toBeHidden();
    }
  });
}
