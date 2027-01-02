import { expect, test, type APIRequestContext, type CDPSession, type Page } from "@playwright/test";
import { addFromProductPage, newCustomer, publishTheme, signIn } from "./helpers.ts";

// The browser's text size at 125, 150 and 200 % on a phone, 320 to 390 px wide (issues 2514 and
// 2530): no page scrolls sideways, every word and control is on the screen, no text is squeezed
// into a few letters a line, and the bars at the bottom keep their room.
// Walks over the customer pages with the package builder switched on, so it runs alone.
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !process.env.REVALIDATE_SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const WIDTHS = [320, 360, 390];
const SIZES = [200, 150, 125];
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

test.beforeAll(async ({ request }) => {
  await publishTheme(request, { flags: { package_builder: true } }, TAGS);
  // The first request after a theme publish still gets the old theme (lib/revalidate.ts).
  await expect.poll(async () => (await request.get("/package-builder")).status()).toBe(200);
});
test.afterAll(({ request }) => publishTheme(request, null, TAGS));

/** The tab's connection to Chrome: the text size holds as long as it is open. */
const chrome = new WeakMap<Page, CDPSession>();

/** Chrome's own setting (Settings, Appearance, Font size) for the pages of this tab, in percent. */
async function textSize(page: Page, percent: number) {
  const session = chrome.get(page) ?? (await page.context().newCDPSession(page));
  chrome.set(page, session);
  await session.send("Page.setFontSizes", { fontSizes: { standard: (16 * percent) / 100 } });
}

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
      if (!box.width) continue;
      const words = text.textContent!.trim();
      check(`"${words.slice(0, 40)}"`, el, box);
      // A column of a few letters a line, as beside a button that did not wrap.
      const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      if (lines >= 3 && words.length / lines < 5) {
        out.push(`"${words.slice(0, 40)}" stands on ${lines} lines`);
      }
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
  for (const size of SIZES) {
    await textSize(page, size);
    await expect(page.locator("html")).toHaveCSS("font-size", `${(16 * size) / 100}px`);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await expect.soft
        .poll(() => problems(page), {
          message: `${name}, ${size} % text, ${width} px`,
          timeout: 3000,
        })
        .toEqual([]);
    }
  }
  await textSize(page, 200);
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

  test(`large text (${language}): shop, product, menus and filters`, async ({ page }) => {
    test.setTimeout(240_000);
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
    // Reached with the keyboard, a control stands above the buttons that stay in view.
    await page.setViewportSize({ width: 360, height: 640 });
    const inStock = page.getByRole("dialog").locator('[name="in_stock"]');
    await inStock.focus();
    const apply = page.getByRole("dialog").locator('button[type="submit"]');
    const [box, row] = [(await inStock.boundingBox())!, (await apply.boundingBox())!];
    expect.soft(box.y + box.height, "In stock only").toBeLessThanOrEqual(row.y - 12);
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
    test(`large text (${language}): the cookie banner can be answered`, async ({ page }) => {
      await open(page, "/");
      const banner = page.locator("[data-consent-banner]");
      await expect(banner).toBeVisible();
      await fits(page, "home with the cookie banner");
      await banner.getByRole("button").last().click();
      await expect(banner).toBeHidden();
    });
  });

  test(`large text (${language}): cart, checkout and its errors`, async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, "/cart");
    await fits(page, "empty cart");
    await addFromProductPage(page, `${prefix}${PRODUCT}`, true, addToCart);
    await fits(page, "cart drawer");
    // On a short screen, and on its side, the whole drawer scrolls: both buttons can be reached.
    for (const [size, width, height] of [
      [200, 360, 560],
      [200, 320, 568],
      [150, 667, 375],
    ] as const) {
      await textSize(page, size);
      await page.setViewportSize({ width, height });
      for (const path of ["/checkout", "/cart"]) {
        const link = page.getByRole("dialog").locator(`a[href="${prefix}${path}"]`);
        await link.scrollIntoViewIfNeeded();
        await expect.soft(link, `${path}, ${width} x ${height}`).toBeInViewport({ ratio: 0.99 });
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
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

  test(`large text (${language}): account, orders and addresses`, async ({ page, request }) => {
    test.setTimeout(180_000);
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

  test(`large text (${language}): package builder and content pages`, async ({ page }) => {
    test.setTimeout(300_000);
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
