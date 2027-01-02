import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addFromProductPage, newCustomer, publishTheme, signIn } from "./helpers.ts";

// The browser's text size at 200 % on a phone, 360 and 390 px wide (issue 2514): no page scrolls
// sideways, every word and control is on the screen, and the bars at the bottom keep their room.
// Walks over the customer pages with the package builder switched on, so it runs alone.
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !process.env.REVALIDATE_SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
// Chrome's own setting (Settings, Appearance, Font size): 32 px instead of 16.
test.use({ launchOptions: { args: ["--blink-settings=defaultFontSize=32"] } });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const WIDTHS = [360, 390];
const PRODUCT = "/hikvision-ipc2102-4mp";
const OUT_OF_STOCK = "/dahua-ipc2100-2mp";
const LISTING = "/cctv-camera/ip-camera";
const CONTENT = [
  ..."about contact stores help faq delivery warranty how-to-buy terms privacy returns".split(" "),
  ..."refund payment-terms deals offers brands track-order compare".split(" "),
  ...["brand/hikvision", "price-list/cctv-camera", "account/login", "account/register"],
  "account/forgot-password",
].map((p) => `/${p}`);
const TAGS = ["theme", "settings", "builder"];

const builder = (step: number) => {
  const state = { answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step };
  return `/package-builder/cctv?p=${Buffer.from(JSON.stringify(state)).toString("base64url")}`;
};

test.beforeAll(({ request }) => publishTheme(request, { flags: { package_builder: true } }, TAGS));
test.afterAll(({ request }) => publishTheme(request, null, TAGS));

/** What is off the screen or cut off, each with where it is; empty when the page fits. */
function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > width) {
      out.push(`the page is ${document.documentElement.scrollWidth} px wide`);
    }
    const root = document.querySelector("dialog[open], [role=dialog]") ?? document.body;
    const seen = (el: Element) =>
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      // Words for screen readers only, and the one menu whose names keep their size.
      !el.closest("[aria-hidden=true], [data-bottom-nav]") &&
      !(getComputedStyle(el).position === "absolute" && el.getBoundingClientRect().width <= 1);
    /** The box that cuts `el` off, or null when it can be scrolled to or nothing cuts it. */
    const cutBy = (el: Element): DOMRect | null => {
      for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) {
        const style = getComputedStyle(p);
        if (/auto|scroll/.test(style.overflowX + style.overflowY)) return null;
        if (style.position === "absolute" && p.getBoundingClientRect().width <= 1) return null;
        if (/hidden|clip/.test(style.overflowX)) return p.getBoundingClientRect();
      }
      return new DOMRect(0, -1e6, width, 2e6);
    };
    const check = (name: string, el: Element, box: DOMRect) => {
      const cut = cutBy(el);
      // A line box is higher than its letters: a few pixels up and down cut nothing.
      if (
        cut &&
        (box.left < cut.left - 1 ||
          box.right > cut.right + 1 ||
          box.top < cut.top - 6 ||
          box.bottom > cut.bottom + 6)
      ) {
        out.push(`${name} at ${Math.round(box.left)}–${Math.round(box.right)} px`);
      }
    };
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode;
      const el = text.parentElement!;
      if (!text.textContent!.trim() || !seen(el)) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const box = range.getBoundingClientRect();
      if (box.width) check(`"${text.textContent!.trim().slice(0, 40)}"`, el, box);
    }
    for (const el of root.querySelectorAll("a[href], button, input, select, textarea")) {
      const box = el.getBoundingClientRect();
      if (box.width > 1 && seen(el)) {
        check(`<${el.localName}> ${el.getAttribute("aria-label") ?? el.textContent}`, el, box);
      }
    }
    // The room kept for a bar at the bottom is its height or more (issue 2507).
    const room = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
    for (const bar of document.querySelectorAll(
      "[data-bottom-nav], [data-cart-sticky], [data-checkout-sticky], [data-sticky-cta], [data-order-actions], [data-builder-phone-bar]",
    )) {
      const { top, height } = bar.getBoundingClientRect();
      if (height && innerHeight - top > room + 1) {
        out.push(`a bar needs ${Math.round(innerHeight - top)} px, ${room} px are kept`);
      }
    }
    return out;
  });
}

async function fits(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await expect.soft
      .poll(() => problems(page), { message: `${name}, ${width} px`, timeout: 3000 })
      .toEqual([]);
  }
}

/** An order of that customer, placed on the mock API. */
async function placeOrder(request: APIRequestContext, token: string): Promise<string> {
  const post = async (path: string, data: object = {}) =>
    (
      await request.post(`${MOCK}/store/${path}`, {
        data,
        headers: { authorization: `Bearer ${token}` },
      })
    ).json();
  const { cart } = await post("carts");
  await post(`carts/${cart.id}/line-items`, { variant_id: "variant_2", quantity: 1 });
  await post(`carts/${cart.id}/customer`);
  await post(`carts/${cart.id}`, {
    shipping_address: {
      first_name: "Karim Ahmed",
      phone: "01700000000",
      address_1: "House 12, Road 4",
      address_2: "Mirpur",
      city: "Dhaka",
      province: "Dhaka",
      country_code: "bd",
    },
  });
  await post(`carts/${cart.id}/shipping-methods`, { option_id: "so_dhaka" });
  const { payment_collection: payment } = await post("payment-collections", { cart_id: cart.id });
  await post(`payment-collections/${payment.id}/payment-sessions`, {
    provider_id: "pp_system_default",
  });
  return (await post(`carts/${cart.id}/complete`)).order.id;
}

for (const [language, prefix, addToCart] of [
  ["EN", "", "Add to Cart"],
  ["BN", "/bn", "কার্টে যোগ করুন"],
] as const) {
  const open = (page: Page, path: string) => page.goto(`${prefix}${path}`);

  test(`200 % text (${language}): shop, product, menus and filters`, async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, "/");
    await fits(page, "home");
    await page.locator("[data-bottom-nav] button").click();
    await fits(page, "menu");
    for (const path of ["/cctv-camera", LISTING, "/search?q=camera", "/search?q=zzzzqq"]) {
      await open(page, path);
      await fits(page, path);
    }
    await open(page, LISTING);
    await page.evaluate(() => localStorage.setItem("tn_compare", '["prod_1","prod_2","prod_31"]'));
    await open(page, LISTING);
    await expect(page.getByTestId("compare-tray")).toBeVisible();
    await fits(page, "compare tray");
    await page.getByRole("button", { name: /Filters|ফিল্টার/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await fits(page, "filters");
    for (const path of [PRODUCT, OUT_OF_STOCK]) {
      await open(page, path);
      await fits(page, path);
    }
    for (const button of [0, 1]) {
      await open(page, OUT_OF_STOCK);
      await page.locator("[data-sticky-cta] button").nth(button).click();
      await fits(page, `out of stock, button ${button + 1}`);
    }
  });

  test.describe("first visit", () => {
    test.use({ storageState: { cookies: [], origins: [] } });
    test(`200 % text (${language}): the cookie banner can be answered`, async ({ page }) => {
      await open(page, "/");
      const banner = page.locator("[data-consent-banner]");
      await expect(banner).toBeVisible();
      await fits(page, "home with the cookie banner");
      await banner.getByRole("button").last().click();
      await expect(banner).toBeHidden();
    });
  });

  test(`200 % text (${language}): cart, checkout and its errors`, async ({ page }) => {
    test.setTimeout(90_000);
    await open(page, "/cart");
    await fits(page, "empty cart");
    await addFromProductPage(page, `${prefix}${PRODUCT}`, true, addToCart);
    await fits(page, "cart drawer");
    // The "Added" message shows when the drawer closes: above the page's bar, not over it.
    await page.keyboard.press("Escape");
    const message = page.getByTestId("toast");
    await expect(message).toBeInViewport();
    await fits(page, "added to the cart");
    const [note, bar] = [
      (await message.boundingBox())!,
      (await page.locator("[data-sticky-cta]").boundingBox())!,
    ];
    expect(note.y + note.height).toBeLessThanOrEqual(bar.y);
    await open(page, "/cart");
    await fits(page, "cart");
    await open(page, "/checkout");
    await fits(page, "checkout");
    await page.locator("[data-checkout-sticky] button").click();
    await expect(page.locator('[name="name"]')).toBeFocused();
    await fits(page, "checkout with errors");
    await page.locator('[name="address.division"]').selectOption("dhaka");
    await page.locator('[name="address.district"]').selectOption("gazipur");
    await page.locator('[name="address.area"]').fill("Tongi");
    await expect(page.getByRole("option").last()).toBeVisible();
    await fits(page, "checkout, areas open");
    await page.getByRole("option").last().click();
    await page.getByRole("radio", { name: /Store Pickup|পিকআপ/ }).check();
    await fits(page, "checkout, store pickup");
  });

  test(`200 % text (${language}): account, orders and addresses`, async ({ page, request }) => {
    test.setTimeout(90_000);
    const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    const order = await placeOrder(request, await newCustomer(request, phone));
    await signIn(page, phone, "/account");
    const pages = "orders addresses profile wishlist alerts packages quotations warranty";
    for (const path of ["", `/orders/${order}`, ...pages.split(" ").map((p) => `/${p}`)]) {
      await open(page, `/account${path}`);
      await fits(page, `/account${path}`);
    }
    await open(page, "/account/addresses?add=1");
    await page
      .locator('[name="address.line"]')
      .evaluate((el: HTMLInputElement) => el.form!.requestSubmit());
    await expect(page.locator('main [aria-invalid="true"]').first()).toBeVisible();
    await fits(page, "address with errors");
  });

  test(`200 % text (${language}): package builder and content pages`, async ({ page }) => {
    test.setTimeout(150_000);
    for (const path of ["/package-builder", "/package-builder/quick-quote"]) {
      await open(page, path);
      await fits(page, path);
    }
    for (const step of [1, 2, 3, 4, 5, 6, 7]) {
      await open(page, builder(step));
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      await fits(page, `builder, step ${step}`);
    }
    await page.locator("[data-builder-phone-bar] button").first().click();
    await fits(page, "builder, the package");
    // A page this client does not have is the "not found" page: it has to fit too.
    for (const path of CONTENT) {
      await open(page, path);
      await fits(page, path);
    }
  });
}
