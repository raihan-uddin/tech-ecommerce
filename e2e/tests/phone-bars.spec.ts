import { expect, test, type Locator, type Page } from "@playwright/test";
import { addFromProductPage, newCustomer, signIn } from "./helpers.ts";

// The bars fixed at the bottom of a phone page never hide what gets the focus (issue 2507).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");
test.beforeEach(({ isMobile }) => test.skip(!isMobile, "these bars are on phones and tablets"));

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PK = { "x-publishable-api-key": process.env.MEDUSA_PUBLISHABLE_KEY ?? "pk_mock" };
const PRODUCT = "/hikvision-ipc2102-4mp";
const OUT_OF_STOCK = "/dahua-ipc2100-2mp";
const LANGUAGES = [
  ["EN", "", "Add to Cart"],
  ["BN", "/bn", "কার্টে যোগ করুন"],
] as const;
/** 844: the phone. 440: the keyboard is open and the page is the part above it. */
const HEIGHTS = [844, 440];

const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const named = (page: Page, name: string) => page.locator(`[name="${name}"]`);

/** Puts the field behind the bar: at the bottom edge of the screen. */
const behindBar = (field: Locator) =>
  field.evaluate((el) =>
    window.scrollBy({
      top: el.getBoundingClientRect().bottom - window.innerHeight + 8,
      behavior: "instant",
    }),
  );

/** The focused field, its label and its message are on screen, above the bar. */
async function shownAbove(field: Locator, bar: Locator) {
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(async () => {
    const top = (await bar.boundingBox())!.y;
    const { label, message } = await field.evaluate((el) => {
      const input = el as HTMLInputElement;
      const id = input.getAttribute("aria-describedby")!.split(" ").at(-1)!;
      return {
        label: input.labels![0]!.getBoundingClientRect().top,
        message: document.getElementById(id)!.getBoundingClientRect().bottom,
      };
    });
    expect(label).toBeGreaterThanOrEqual(0);
    expect(message).toBeLessThanOrEqual(top);
  }).toPass({ timeout: 3000 });
}

const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

for (const [language, prefix, addToCart] of LANGUAGES) {
  test(`checkout (${language}): a field with an error shows above the order bar`, async ({
    page,
  }) => {
    await addFromProductPage(page, `${prefix}${PRODUCT}`, true, addToCart);
    await page.goto(`${prefix}/checkout`);
    const bar = page.locator("[data-checkout-sticky]");
    await named(page, "phone").fill("01712345678");
    await named(page, "terms").check();
    const fails = async (name: string) => {
      for (const height of HEIGHTS) {
        await page.setViewportSize({ width: 390, height });
        await page.evaluate(() => (document.activeElement as HTMLElement).blur());
        await behindBar(named(page, name));
        await bar.getByRole("button").click();
        await shownAbove(named(page, name), bar);
      }
    };
    await fails("name");
    await named(page, "name").fill("রহিমা বেগম");
    await fails("address.division");
    await named(page, "address.division").selectOption("dhaka");
    await named(page, "address.district").selectOption("gazipur");
    await fails("address.area");
    await named(page, "address.area").fill("Tongi");
    await page.getByRole("option").last().click();
    await fails("address.line");
  });

  test(`address book (${language}): the same above the menu, and the name is tidied`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    await newCustomer(request, phone);
    await signIn(page, phone, "/account");
    await page.goto(`${prefix}/account/addresses?add=1`);
    const form = page.locator("main form").filter({ has: named(page, "address.line") });
    const menu = page.locator("[data-bottom-nav]");
    await behindBar(named(page, "address.division"));
    // Enter in a field sends the form from where the page is.
    await named(page, "name").evaluate((el: HTMLInputElement) => el.form!.requestSubmit());
    await shownAbove(named(page, "address.division"), menu);

    await named(page, "address.division").selectOption("dhaka");
    await named(page, "address.district").selectOption("gazipur");
    await named(page, "address.area").fill("Tongi");
    await page.getByRole("option").last().click();
    await named(page, "address.line").fill("House 1");
    await named(page, "name").fill("  রহিমা    বেগম ");
    await form.locator('button[type="submit"]').click();
    await page.waitForURL((u) => u.pathname === `${prefix}/account/addresses` && !u.search);
    const edit = page.getByTestId("address-card").getByRole("link").first();
    await edit.click();
    await expect(named(page, "name")).toHaveValue("রহিমা বেগম");
  });

  test(`checkout (${language}): a long word breaks in the "Deliver to" card`, async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    const long = "বাড়ি১২".repeat(12);
    await request.post(`${MOCK}/store/customers/me/addresses`, {
      headers: { ...PK, authorization: `Bearer ${token}` },
      data: {
        address_name: "home",
        first_name: "R".repeat(60),
        phone,
        address_1: long,
        address_2: "W".repeat(80),
        city: "Dhaka",
        province: "Dhaka",
        country_code: "bd",
        is_default_shipping: true,
      },
    });
    await signIn(page, phone, "/account");
    await addFromProductPage(page, `${prefix}${PRODUCT}`, true, addToCart);
    await page.goto(`${prefix}/checkout`);
    const card = page.getByTestId("deliver-to-card");
    await expect(card).toContainText(long);
    await noSideScroll(page);
    await expect(card.getByRole("button")).toBeInViewport({ ratio: 1 });
    await named(page, "terms").click();
    await expect(named(page, "terms")).toBeChecked();
  });

  test(`the room kept for a bar is the bar's height (${language})`, async ({ page }) => {
    /** Not less than the bar, and no more than a line of text over it. */
    const roomFor = async (bar: Locator) => {
      await expect(bar).toBeVisible();
      const { y } = (await bar.boundingBox())!;
      const height = page.viewportSize()!.height - y;
      const room = await page.evaluate(() =>
        parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
      );
      expect(room).toBeGreaterThanOrEqual(Math.floor(height));
      expect(room).toBeLessThanOrEqual(height + 12);
    };
    const size = (width: number) => page.setViewportSize({ width, height: 844 });
    await addFromProductPage(page, `${prefix}${PRODUCT}`, true, addToCart);
    await page.goto(`${prefix}${PRODUCT}`);
    await roomFor(page.locator("[data-sticky-cta]"));
    // A link behind the bar that gets the focus comes out above it.
    const link = page.locator("footer a:visible").first();
    await behindBar(link);
    await link.focus();
    const bar = (await page.locator("[data-sticky-cta]").boundingBox())!;
    const box = (await link.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
    await size(834);
    await page
      .locator("footer")
      .evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 900));
    await roomFor(page.locator("[data-sticky-buy]"));
    await page.goto(`${prefix}${OUT_OF_STOCK}`);
    await roomFor(page.locator("[data-sticky-oos]"));
    await size(390);
    await roomFor(page.locator("[data-sticky-cta]"));
    await page.goto(`${prefix}/cart`);
    await roomFor(page.locator("[data-cart-sticky]"));
    await size(834);
    await roomFor(page.locator("[data-cart-sticky]"));
    await size(390);
    await page.goto(`${prefix}/checkout`);
    await roomFor(page.locator("[data-checkout-sticky]"));
    await page.goto(`${prefix}/contact`);
    await roomFor(page.locator("[data-bottom-nav]"));
  });
}
