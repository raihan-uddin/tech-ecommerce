import { expect, test, type Page } from "@playwright/test";

// Product page smoke (#168-#180 launch parts). Needs the mock Store API (E2E_MOCK=1); products:
// i=1 low stock + typed specs, i=7 call for price, i=3 no photo (noindex), i=0 out of stock with a
// card price, i=36 a cable sold per metre.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const ldTypes = (page: Page) =>
  page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((els) => els.map((e) => JSON.parse(e.textContent ?? "{}")));

test("in-stock product: title, breadcrumb, price, Product + Offer JSON-LD, canonical, hreflang", async ({
  page,
}) => {
  const res = await page.goto("/uniview-ipc2101-3mp");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveTitle(/^Uniview IPC2101-3MP Price in Bangladesh \| /);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Uniview IPC2101-3MP IP Camera");
  await expect(page.getByText("Only 2 left — order soon").first()).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/uniview-ipc2101-3mp$/,
  );
  // /bn product pages are noindex until translated, so no hreflang set (#258).
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  const ld = await ldTypes(page);
  expect(ld.map((x) => x["@type"])).toEqual(["BreadcrumbList", "Product"]);
  // Category trail from the Store API (#735: Medusa drops `categories.id`, only `*categories` works).
  expect((ld[0].itemListElement as { name: string }[]).map((x) => x.name).slice(1, -1)).toEqual([
    "CCTV Camera",
    "IP Camera",
  ]);
  await expect(
    page.getByRole("navigation", { name: /breadcrumb/i }).getByRole("link", { name: "IP Camera" }),
  ).toBeVisible();
  expect(ld[1].offers).toMatchObject({
    priceCurrency: "BDT",
    price: 2350,
    availability: "https://schema.org/InStock",
  });
  // Typed specs with unit, then key specs.
  await expect(page.getByRole("row", { name: /Resolution 3 MP/ })).toBeVisible();
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
  // Delivery fees come from the storefront settings.
  await expect(
    page.getByTestId("delivery-card").filter({ visible: true }).getByTestId("zone-fee"),
  ).toHaveText("Inside Dhaka · ৳60");
});

test("add to cart posts to the server action and confirms", async ({ page, isMobile }) => {
  await page.goto("/uniview-ipc2101-3mp");
  // Phones use the sticky bar; desktop the buy box button. Both submit the same form.
  const buttons = page.getByRole("button", { name: "Add to Cart", exact: true });
  await (isMobile ? buttons.last() : buttons.first()).click();
  await expect(page.getByRole("status").getByText("Added to cart.")).toBeVisible();
});

test("no stock_state (unknown): no 'Out of stock', no stock badge, Add to cart shown", async ({
  page,
}) => {
  await page.goto("/dahua-ipc2110-3mp");
  const main = page.locator("main").locator("section").first();
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("main").getByText("Out of stock")).toHaveCount(0);
  await expect(main.locator("[data-stock]")).toHaveCount(0);
  await expect(
    main.getByRole("button", { name: "Add to Cart", exact: true }).first(),
  ).toBeVisible();
  // The listing card shows no stock line for it either.
  await page.goto("/cctv-camera/ip-camera?limit=60");
  const card = page.getByRole("article").filter({ hasText: "Dahua IPC2110-3MP" });
  await expect(card.locator("[data-stock]")).toHaveCount(0);
  await expect(card.getByText("Out of stock")).toHaveCount(0);
});

test("stock_state in, no inventory_quantity in the payload: Add to cart is shown", async ({
  page,
  request,
}) => {
  // The mock sends the backend's shape: computed stock_state, never a unit count.
  const api = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
  const res = await request.get(`${api}/store/products?handle=uniview-ipc2106-2mp`);
  const [product] = (await res.json()).products;
  expect(product.stock_state).toBe("in");
  expect(JSON.stringify(product)).not.toContain("inventory_quantity");
  await page.goto("/uniview-ipc2106-2mp");
  await expect(
    page.getByRole("button", { name: "Add to Cart", exact: true }).first(),
  ).toBeVisible();
});

test("call for price: no price, no Add to cart, hotline CTA, no Product JSON-LD", async ({
  page,
}) => {
  await page.goto("/hikvision-ipc2107-3mp");
  await expect(page.getByText("Call for price").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to Cart", exact: true })).toHaveCount(0);
  // "Call {hotline}" in the price box; the help card further down has its own "Call us".
  await expect(page.locator("main").getByRole("link", { name: /^Call 0/ })).toHaveAttribute(
    "href",
    /^tel:/,
  );
  // No Offer means no valid Product (Rich Results error): breadcrumb only.
  expect((await ldTypes(page)).map((x) => x["@type"])).toEqual(["BreadcrumbList"]);
});

test("no photo: placeholder and noindex", async ({ page }) => {
  await page.goto("/ezviz-ipc2103-2mp");
  await expect(page.getByText("Photo coming soon").first()).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("out of stock: stays 200, OutOfStock schema, no Add to cart, no former price", async ({
  page,
}) => {
  const res = await page.goto("/dahua-ipc2100-2mp");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("button", { name: "Add to Cart", exact: true })).toHaveCount(0);
  const ld = await ldTypes(page);
  expect(ld[1].offers.availability).toBe("https://schema.org/OutOfStock");
  // Similar products never include out-of-stock ones (phones show them as a row of small cards).
  const similar = page
    .locator('[data-testid="product-grid"], [data-testid="similar-row"]')
    .filter({ visible: true })
    .locator(":scope > li");
  await expect(similar.first()).toBeVisible();
  expect(await similar.evaluateAll((els) => els.map((e) => e.dataset.stock))).not.toContain(
    "out_of_stock",
  );
});

test("per metre: price and quantity in metres", async ({ page, isMobile }) => {
  await page.goto("/uniview-cat6");
  await expect(page.getByText("per metre").filter({ visible: true }).first()).toBeVisible();
  // Phones have no inline quantity (TM-03): the bar adds one metre and the cart changes it.
  if (!isMobile) {
    await expect(page.getByRole("spinbutton", { name: "Quantity in metres" })).toBeVisible();
  }
});

test("per metre: listing cards and quick view show the unit, EN and BN (issue 839)", async ({
  page,
  isMobile,
}) => {
  const title = "Uniview CAT6 Cable";
  for (const [path, unit] of [
    ["/search?q=uniview", "per metre"],
    ["/bn/search?q=uniview", "প্রতি মিটার"],
  ] as const) {
    await page.goto(path);
    const cards = page.getByTestId("product-grid").getByRole("article");
    expect(await cards.count()).toBeGreaterThan(1);
    // Only the product sold by the metre carries the unit.
    await expect(cards.filter({ hasText: unit })).toHaveCount(1);
    await expect(cards.filter({ hasText: title }).getByText(unit)).toBeVisible();
  }
  if (isMobile) return; // Quick view is for desktop pointers
  // Search results are rows (no Quick view there); the category's card grid has it.
  await page.goto("/accessories/cable-connectors");
  const card = page.getByRole("article").filter({ hasText: title });
  await card.hover();
  await card.getByRole("button", { name: /^Quick view/ }).click();
  await expect(page.getByRole("dialog").getByText("per metre")).toBeVisible();
});

test("/bn product: Bangla UI, English product text with notice, noindex", async ({ page }) => {
  await page.goto("/bn/uniview-ipc2101-3mp");
  await expect(page.getByText("এই পণ্যের কিছু তথ্য আপাতত ইংরেজিতে দেখানো হচ্ছে।")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Uniview IPC2101-3MP IP Camera");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(
    page.locator("main").getByText("৳2,350").filter({ visible: true }).first(),
  ).toBeVisible();
  // Spec labels are UI: Bangla from the attribute or the glossary; values stay English (issue 763).
  await expect(page.getByRole("row", { name: /রেজোলিউশন 3 MP/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /লেন্স 2\.8 mm/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /অডিও/ })).toBeVisible();
});

test("gallery lightbox opens and closes with Esc", async ({ page }) => {
  await page.goto("/uniview-ipc2101-3mp");
  await page.getByRole("button", { name: /Click to zoom/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

// Issue 1035: on phones the viewer is the whole screen, not a bottom sheet.
// Issue 1038: from md up the photo fits the dialog, and Left and Right work from any control.
for (const [path, zoom, close, previous, next, name, count] of [
  [
    "",
    /Click to zoom/,
    "Close",
    "Previous photo",
    "Next photo",
    (n: number) => `photo ${n} of 2`,
    "of 2",
  ],
  [
    "/bn",
    /বড় করে দেখতে ক্লিক করুন/,
    "বন্ধ করুন",
    "আগের ছবি",
    "পরের ছবি",
    (n: number) => `ছবি ${n}/2`,
    "/2",
  ],
] as const) {
  test(`photo viewer${path}: full screen on phones, arrows and swipe, focus returns`, async ({
    page,
    isMobile,
  }) => {
    await page.goto(`${path}/uniview-ipc2106-2mp`);
    const stage = page.getByRole("button", { name: zoom });
    const onPage = (await stage.locator("img").boundingBox())!;
    await stage.click();
    const dialog = page.getByRole("dialog");
    const shows = (n: number) =>
      expect(page.getByRole("dialog", { name: new RegExp(`${name(n)}$`) })).toBeVisible();
    await shows(1);
    const box = (await dialog.boundingBox())!;
    const photo = (await dialog.locator("img").boundingBox())!;
    const arrow = (await dialog.getByRole("button", { name: next }).boundingBox())!;
    const counter = dialog.getByText(`1${count.startsWith("/") ? "" : " "}${count}`, {
      exact: true,
    });
    const closeBtn = dialog.getByRole("button", { name: close });
    if (isMobile) {
      expect(box).toEqual({ x: 0, y: 0, ...page.viewportSize()! });
      expect(photo.width).toBe(box.width);
      expect(photo.width).toBeGreaterThanOrEqual(onPage.width);
      // The arrows lie over the photo's sides.
      expect(arrow.x + arrow.width).toBeLessThanOrEqual(photo.x + photo.width);
      expect(arrow.x).toBeGreaterThan(photo.x);
      await expect(counter).toBeVisible();
      // Opened by tap: the close button has no focus ring.
      await expect(closeBtn).not.toBeFocused();
      expect(await closeBtn.evaluate((e) => e.matches(":focus-visible"))).toBe(false);
    } else {
      // md and up: the centred card with the arrows beside the photo, as before.
      expect(box.width).toBeLessThan(page.viewportSize()!.width);
      expect(box.height).toBeLessThan(page.viewportSize()!.height);
      expect(arrow.x).toBeGreaterThanOrEqual(photo.x + photo.width);
      await expect(counter).toBeHidden();
      // Nothing scrolls: the whole photo box and both arrows are inside the dialog and the screen.
      for (const [width, height] of [
        [1280, 720],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width, height });
        const card = (await dialog.boundingBox())!;
        expect(
          await dialog.evaluate((d) => d.scrollHeight - d.clientHeight),
          `${width} x ${height}`,
        ).toBeLessThanOrEqual(0);
        expect(card.y).toBeGreaterThanOrEqual(0);
        expect(card.y + card.height).toBeLessThanOrEqual(height);
        for (const part of [
          dialog.locator("img"),
          dialog.getByRole("button", { name: previous }),
          dialog.getByRole("button", { name: next }),
          closeBtn,
        ]) {
          const b = (await part.boundingBox())!;
          expect(b.x).toBeGreaterThanOrEqual(card.x);
          expect(b.y).toBeGreaterThanOrEqual(card.y);
          expect(b.x + b.width).toBeLessThanOrEqual(card.x + card.width);
          expect(b.y + b.height).toBeLessThanOrEqual(card.y + card.height);
        }
        await expect(dialog.locator("img")).toHaveCSS("object-fit", "contain");
      }
    }
    await dialog.getByRole("button", { name: next }).click();
    await shows(2);
    // A touch swipe to the right shows the previous photo, one to the left the next.
    const swipe = async (dx: number) => {
      const area = dialog.locator("img").locator("xpath=..");
      const at = { pointerType: "touch", isPrimary: true, pointerId: 7, clientY: 400 };
      await area.dispatchEvent("pointerdown", { ...at, clientX: 200 });
      await area.dispatchEvent("pointerup", { ...at, clientX: 200 + dx });
    };
    // Arrow keys work from inside the photo area.
    await page.keyboard.press("ArrowLeft");
    await shows(1);
    await swipe(-120);
    await shows(2);
    await swipe(30);
    await shows(2);
    await swipe(120);
    await shows(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(stage).toBeFocused();
    // Opened from the keyboard: focus starts on the close button, which closes and hands it back.
    await page.keyboard.press("Enter");
    await shows(1);
    await expect(closeBtn).toBeFocused();
    // Left and Right change the photo from the close button too, and focus stays on it.
    await page.keyboard.press("ArrowRight");
    await shows(2);
    await page.keyboard.press("ArrowLeft");
    await shows(1);
    await expect(closeBtn).toBeFocused();
    await closeBtn.click();
    await expect(dialog).toHaveCount(0);
    await expect(stage).toBeFocused();
  });
}

test("desktop columns follow Figma T-03: gallery 596 with a 500 x 420 photo, side column 300", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop frame");
  await page.goto("/uniview-ipc2101-3mp");
  const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
  const card = await box("main > section");
  const gallery = await box("main > section > section");
  const photo = await box("main > section > section > button");
  const info = await box("main > section > section + div");
  const thumb = await box("main > section > section li button");
  const side = await box("main > section + div > aside");
  expect([card.x, card.width]).toEqual([120, 1200]);
  expect(gallery.width).toBe(596);
  expect([photo.width, photo.height]).toEqual([500, 420]);
  expect([info.x, info.width]).toEqual([785, 506]);
  expect([thumb.width, thumb.height]).toEqual([91, 80]);
  expect(side.width).toBe(300);
  // Breadcrumb 198:3336: the 14 px home icon alone is the home link; no "Home" text shows.
  const home = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link").first();
  await expect(home).toHaveAccessibleName("Home");
  await expect(home).toHaveAttribute("href", "/");
  expect((await home.locator("svg").boundingBox())!.width).toBe(14);
  expect((await home.boundingBox())!.width).toBe(14);

  // Narrower desktops: the card stays inside the content width and nothing scrolls sideways.
  for (const width of [1280, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    const narrow = await box("main > section");
    const infoBox = await box("main > section > section + div");
    expect(narrow.x).toBeGreaterThanOrEqual(0);
    expect(narrow.x + narrow.width).toBeLessThanOrEqual(width);
    expect(infoBox.x + infoBox.width).toBeLessThanOrEqual(narrow.x + narrow.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
});

test("hover magnifies the photo; with reduced motion it does not, and the chip says click", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "needs a mouse");
  await page.goto("/uniview-ipc2101-3mp");
  const photo = page.getByRole("button", { name: /Click to zoom/ });
  const scale = () => photo.locator("img").evaluate((img) => getComputedStyle(img).scale);
  await expect(photo.getByText("Hover to zoom")).toBeVisible();
  await photo.hover();
  await expect.poll(scale).toBe("2");

  await page.mouse.move(0, 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(photo.getByText("Hover to zoom")).toBeHidden();
  await expect(photo.getByText("Click to zoom").first()).toBeVisible();
  await photo.hover();
  expect(["none", "1"]).toContain(await scale());
  expect(await photo.locator("img").evaluate((img) => getComputedStyle(img).transform)).toBe(
    "none",
  );
});

// Issue 896 (T-03 198:3362, 198:3405, 198:3441, 198:3461).
test("buy box follows Figma: chips, three price boxes, stepper, Buy Now before Add to Cart", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop frame");
  // In stock, with a card price.
  await page.goto("/uniview-ipc2106-2mp");
  const info = page.locator("main > section > section + div");
  const size = async (l: import("@playwright/test").Locator) => {
    const b = (await l.boundingBox())!;
    return [b.width, b.height];
  };

  // Chips: brand, the product's category, then the filled stock chip with a 12 px check.
  const chips = info.locator("> div").first();
  await expect(chips.getByRole("link", { name: "Uniview" })).toBeVisible();
  await expect(chips.getByRole("link", { name: "IP Camera" })).toHaveAttribute(
    "href",
    "/cctv-camera/ip-camera",
  );
  const stock = chips.locator("[data-stock=in_stock]");
  await expect(stock).toHaveText("In Stock");
  expect((await size(stock))[1]).toBe(22);
  expect(await size(stock.locator("svg"))).toEqual([12, 12]);
  expect(await stock.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
  expect(await size(info.locator("ul li svg").first())).toEqual([14, 14]);

  // Price boxes: 162 x 98 each, 10 apart.
  const cash = info.locator("dl > div").filter({ hasText: "Cash / Online Price" });
  const regular = info.locator("dl > div").filter({ hasText: "Regular Price" });
  const bulk = info.getByRole("button", { name: /Bulk price/ });
  await expect(cash).toContainText("৳6,600");
  await expect(regular).toContainText("৳6,740");
  await expect(regular).toContainText("Card price");
  await expect(regular).not.toContainText("EMI");
  for (const box of [cash, regular, bulk]) expect(await size(box)).toEqual([162, 98]);
  const [a, b] = [(await cash.boundingBox())!, (await regular.boundingBox())!];
  expect(b.x - (a.x + a.width)).toBe(10);
  // No price stamps: the Store API has no price-change time or price history.
  await expect(info.getByText(/Price updated|Lowest in/)).toHaveCount(0);

  // Stepper 117 x 46; Buy Now then Add to Cart, 182.5 x 48 each, no icon.
  const form = info.locator("form");
  expect(await size(form.getByRole("spinbutton").locator(".."))).toEqual([117, 46]);
  const submit = form.locator("button[type=submit]:visible");
  await expect(submit).toHaveText(["Buy Now", "Add to Cart"]);
  for (const i of [0, 1]) expect(await size(submit.nth(i))).toEqual([182.5, 48]);
  await expect(submit.locator("svg")).toHaveCount(0);
});

test("bulk price box opens the request form for this product", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones show the price card (TM-03 198:10994), not the three boxes");
  await page.goto("/uniview-ipc2106-2mp");
  await page.getByRole("button", { name: /Bulk price.*Get a quote/ }).click();
  const dialog = page.getByRole("dialog", { name: "Request this product" });
  await expect(dialog.getByText("Uniview IPC2106-2MP IP Camera")).toBeVisible();
  // In stock: nothing about "out of stock", and no back-in-stock offer.
  await expect(dialog.getByText(/Out of stock/)).toHaveCount(0);
  await expect(dialog.getByLabel(/back in stock/)).toHaveCount(0);
  await dialog.getByLabel("Quantity").fill("25");
  await dialog.getByLabel("Your name").fill("Rahim Uddin");
  await dialog.getByRole("textbox", { name: "Mobile number", exact: true }).fill("01712345678");
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(dialog.getByText("Request received")).toBeVisible();
});

test("share: WhatsApp and Facebook links carry the page URL; copy link; Esc closes", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/uniview-ipc2106-2mp");
  // The footer has its own Facebook link: look inside the page content only.
  const main = page.getByRole("main");
  const share = main.getByRole("button", { name: "Share", exact: true });
  await expect(share).toHaveAttribute("aria-expanded", "false");
  await share.click();
  const url = await page.locator('link[rel="canonical"]').getAttribute("href");
  expect(url).toContain("/uniview-ipc2106-2mp");
  await expect(main.getByRole("link", { name: "WhatsApp (opens in a new tab)" })).toHaveAttribute(
    "href",
    `https://wa.me/?text=${encodeURIComponent(`Uniview IPC2106-2MP IP Camera ${url}`)}`,
  );
  await expect(main.getByRole("link", { name: "Facebook" })).toHaveAttribute(
    "href",
    `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url!)}`,
  );
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(main.getByRole("status").filter({ hasText: "Link copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

  // Esc with focus on an item inside the menu: it closes and focus returns to the button.
  await share.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await expect(main.getByRole("button", { name: "Copy link" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(share).toHaveAttribute("aria-expanded", "false");
  await expect(share).toBeFocused();

  // A tap outside closes it too.
  await share.click();
  await expect(share).toHaveAttribute("aria-expanded", "true");
  await main.getByRole("heading", { level: 1 }).click();
  await expect(share).toHaveAttribute("aria-expanded", "false");
});

test("share: without a clipboard the link is shown selected with a hint", async ({ page }) => {
  // No clipboard API, as on older browsers and plain-http pages.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  });
  await page.goto("/uniview-ipc2106-2mp");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Share", exact: true }).click();
  await main.getByRole("button", { name: "Copy link" }).click();
  const url = await page.locator('link[rel="canonical"]').getAttribute("href");
  const field = main.getByRole("textbox", { name: "Product link" });
  await expect(field).toHaveValue(url!);
  await expect(field).toHaveAttribute("readonly", "");
  await expect(field).toBeFocused();
  expect(
    await field.evaluate((f: HTMLInputElement) =>
      f.value.slice(f.selectionStart!, f.selectionEnd!),
    ),
  ).toBe(url);
  await expect(main.getByRole("status").filter({ hasText: "Copy this link" })).toBeVisible();
  await expect(main.getByText("Link copied")).toHaveCount(0);
});

// Issue 897 (T-03 198:3466, 198:3482; TM-03 198:11014, 198:11023).
test("tabs sit in their own card and each panel is a card; phones get chips and edge-to-edge rows", async ({
  page,
  isMobile,
}) => {
  await page.goto("/uniview-ipc2101-3mp");
  const section = page.locator("#product-specs");
  const list = section.getByRole("tablist");
  const active = section.getByRole("tab", { name: "Specification" });
  const box = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!;
  const style = (l: import("@playwright/test").Locator, prop: string) =>
    l.evaluate((e, name) => getComputedStyle(e).getPropertyValue(name), prop);
  // Reviews and Questions carry no number while the product has none (issue 903).
  await expect(section.getByRole("tab")).toHaveText([
    "Specification",
    "Description",
    "Warranty",
    "Reviews",
    "Questions",
  ]);
  await expect(active).toHaveAttribute("aria-selected", "true");
  // The active tab is filled with the client theme's brand colour, whatever that colour is.
  const brand = await page.evaluate(() => {
    const probe = document.createElement("i");
    probe.style.backgroundColor = "var(--tn-brand-primary)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  });
  expect(brand).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  expect(await style(active, "background-color")).toBe(brand);
  expect(await style(active, "color")).toBe("rgb(255, 255, 255)");
  const card = section.getByRole("tabpanel").locator("> div");
  const row = card.locator("tr").first();
  // No spec-sheet file and no spec groups on this product: neither the PDF link nor group rows.
  await expect(section.getByText(/Download spec sheet/)).toHaveCount(0);

  if (isMobile) {
    // Chips: fully rounded, 11 px label; no card around them. Rows reach the card edge.
    expect(await style(active, "font-size")).toBe("11px");
    expect((await box(active)).height).toBe(26);
    expect(await style(list, "border-top-width")).toBe("0px");
    expect(await style(card, "border-radius")).toBe("14px");
    // The heading is for screen readers only on phones (the chip names the table).
    expect((await box(card.getByRole("heading", { name: "Specification" }))).width).toBe(1);
    expect((await box(row)).width).toBe((await box(card)).width - 2);
    expect((await box(row.locator("th"))).width).toBe(124);
  } else {
    expect([(await box(list)).width, (await box(list)).height]).toEqual([876, 58]);
    expect((await box(active)).height).toBe(40);
    expect((await box(active)).x - (await box(list)).x).toBe(9);
    // At a glance sits between the tabs and the panel (198:3479), 24 from each.
    const glance = await box(section.getByRole("region", { name: "At a glance" }));
    expect(glance.y - ((await box(list)).y + 58)).toBe(24);
    expect((await box(card)).y - (glance.y + glance.height)).toBe(24);
    const heading = card.getByRole("heading", { name: "Specification" });
    expect(await style(heading, "font-size")).toBe("24px");
    expect((await box(heading)).x - (await box(card)).x).toBe(25);
    expect((await box(row)).height).toBe(43);
    expect((await box(row.locator("th"))).width).toBe(256);
    expect(await style(row.locator("td"), "font-weight")).toBe("500");
  }

  // The other panels are cards with their own heading.
  await section.getByRole("tab", { name: "Description" }).click();
  await expect(
    section.getByRole("tabpanel").getByRole("heading", { name: "Description" }),
  ).toBeVisible();
  await expect(section.getByRole("tabpanel")).toContainText("sample description");
});

// Issue 902 (TM-03 198:10968, sticky bar 198:11080).
test("phone layout follows TM-03: photo on the page, dot pager, price card, two-button bar", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phone frame");
  await page.goto("/uniview-ipc2106-2mp");
  const main = page.getByRole("main");
  const section = main.locator("> section").first();
  const box = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!;
  // No outer card; the photo is 358 x 260 with the dots under it, and no thumbnails.
  expect(await section.evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe("0px");
  const stage = section.getByRole("button", { name: /Click to zoom/ });
  expect([(await box(stage)).width, (await box(stage)).height]).toEqual([358, 260]);
  const dots = section.locator("[data-gallery-dots] span");
  await expect(dots).toHaveCount(2);
  expect([(await box(dots.nth(0))).width, (await box(dots.nth(1))).width]).toEqual([18, 6]);
  await expect(section.getByRole("button", { name: /Show photo/ })).toHaveCount(0);
  const swipe = async (dx: number, dy: number) => {
    await stage.dispatchEvent("touchstart", {
      touches: [{ identifier: 0, clientX: 300, clientY: 300 }],
    });
    await stage.dispatchEvent("touchend", {
      changedTouches: [{ identifier: 0, clientX: 300 + dx, clientY: 300 + dy }],
    });
  };
  // A mostly vertical drag is scrolling: the photo stays. So does a short sideways one.
  await swipe(-80, 200);
  await swipe(-30, 0);
  expect((await box(dots.nth(0))).width).toBe(18);
  // A swipe to the left shows the next photo: the wide dot moves.
  await swipe(-200, 20);
  await expect.poll(async () => (await box(dots.nth(1))).width).toBe(18);

  // Breadcrumb without the product's name; title 20 px; the price in its own card.
  const crumbs = main.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs.getByText("Uniview IPC2106-2MP IP Camera")).toBeHidden();
  await expect(crumbs.getByRole("link", { name: "IP Camera" })).toBeVisible();
  expect(
    await main.getByRole("heading", { level: 1 }).evaluate((e) => getComputedStyle(e).fontSize),
  ).toBe("20px");
  const price = section
    .getByText("cash / online", { exact: true })
    .locator("xpath=ancestor::div[1]");
  await expect(price).toContainText("৳6,600");
  await expect(price).toContainText("Card price ৳6,740 · bulk pricing on request");
  expect(await price.evaluate((e) => getComputedStyle(e).borderRadius)).toBe("14px");
  expect((await box(price)).width).toBe(358);
  await expect(section.getByText(/Price updated/)).toHaveCount(0);

  // No inline quantity or buttons: one bar with two equal buttons, and no bottom navigation.
  await expect(section.getByRole("spinbutton")).toBeHidden();
  const bar = page.locator("[data-sticky-cta]");
  await expect(bar.getByRole("button")).toHaveText(["Add to Cart", "Buy Now"]);
  for (const i of [0, 1]) {
    const b = await box(bar.getByRole("button").nth(i));
    expect([b.width, b.height]).toEqual([175, 48]);
  }
  expect((await box(bar)).y + (await box(bar)).height).toBe(page.viewportSize()!.height);
  await expect(page.locator("nav.fixed.bottom-0")).toBeHidden();
  // The bar adds one; the cart changes the quantity.
  await bar.getByRole("button", { name: "Add to Cart" }).click();
  await expect(page.getByRole("status").getByText("Added to cart.")).toBeVisible();
});

// Issue 902 (TT-03 255:32998).
test("tablet layout follows TT-03: 340 photo beside title, price, stock and buttons", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "tablet frame, run in the desktop project");
  await page.setViewportSize({ width: 834, height: 1194 });
  await page.goto("/uniview-ipc2106-2mp");
  const section = page.getByRole("main").locator("> section").first();
  const box = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!;
  const stage = await box(section.getByRole("button", { name: /Click to zoom/ }));
  expect([stage.width, stage.height]).toEqual([340, 340]);
  expect(await section.evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe("0px");
  const title = await box(section.getByRole("heading", { level: 1 }));
  expect(title.x - (stage.x + stage.width)).toBe(20);
  expect(title.y).toBe(stage.y);
  // Add to Cart first, both above the fold and beside the photo; no stepper, no chips.
  const buttons = section.locator("form button[type=submit]:visible");
  await expect(buttons).toHaveText(["Add to Cart", "Buy Now"]);
  const [add, buy] = [await box(buttons.nth(0)), await box(buttons.nth(1))];
  expect(add.x).toBeLessThan(buy.x);
  expect(add.width).toBe(buy.width);
  expect(add.y + add.height).toBeLessThan(stage.y + stage.height);
  await expect(section.getByRole("spinbutton")).toBeHidden();
  await expect(section.locator("[data-stock]").filter({ visible: true })).toHaveText("In Stock");
  // Key features: a full-width card under the two columns; the price boxes follow it.
  const features = await box(
    section.getByRole("heading", { name: "Key Features" }).filter({ visible: true }).locator(".."),
  );
  expect(features.x).toBe(stage.x);
  expect(features.y).toBeGreaterThan(stage.y + stage.height);
  expect(features.width).toBe(770);
  // The price shows once: the compact price beside the photo, no price boxes at this width.
  await expect(section.getByText("৳6,600").filter({ visible: true })).toHaveCount(1);
  await expect(section.locator("dl > div").first()).toBeHidden();
  // Tab order is the order on screen: photo, Add to Cart, Buy Now, then the blocks below.
  await section.getByRole("button", { name: /Click to zoom/ }).focus();
  await page.keyboard.press("Tab");
  await expect(buttons.nth(0)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(buttons.nth(1)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(section.getByRole("link", { name: /View full specifications/ })).toBeFocused();
  // No always-on bar and no bottom navigation at this width.
  await expect(page.locator("[data-sticky-cta]")).toBeHidden();
});

// Issue 898 (T-03 198:3883, 198:3885; TM-03 198:11059).
test("related products: titled section with cards; phones get a row of small cards", async ({
  page,
  isMobile,
}) => {
  await page.goto("/uniview-ipc2106-2mp");
  // A named region at every width, whichever heading is on show.
  const section = page.getByRole("region", { name: "Related Products" });
  await expect(section).toHaveCount(1);
  const rect = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!;
  const css = (l: import("@playwright/test").Locator, prop: string) =>
    l.evaluate((e, name) => getComputedStyle(e).getPropertyValue(name), prop);
  if (isMobile) {
    const title = section.getByRole("heading", { name: "Similar products" });
    expect((await rect(title)).height).toBe(22);
    await expect(section.getByText("View all")).toBeHidden();
    const cards = section.getByTestId("similar-row").locator("> li");
    const [a, b] = [await rect(cards.nth(0)), await rect(cards.nth(1))];
    expect([a.width, a.height]).toEqual([171, 234]);
    expect([b.y, b.x - (a.x + a.width)]).toEqual([a.y, 12]);
    const add = cards.nth(0).getByRole("button", { name: /^Add to Cart: / });
    const button = await rect(add);
    // 44 high (drawn 40): a full-size tap target inside the scrolling row.
    expect([button.width, button.height]).toEqual([149, 44]);
    // The row scrolls sideways inside the page; the page itself does not.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    // The card opens the product; its button adds one to the cart.
    await expect(cards.nth(0).getByRole("link")).toHaveAttribute("href", /^\/[a-z0-9-]+$/);
    await add.click();
    await expect(page.getByRole("dialog").getByText("Added to your cart")).toBeVisible();
    return;
  }
  const head = section.locator("> div").first();
  expect((await rect(head)).height).toBe(56);
  const title = head.getByRole("heading", { name: "Related Products" });
  expect([await css(title, "font-size"), await css(title, "line-height")]).toEqual([
    "24px",
    "32px",
  ]);
  // The subtitle says what the list is; the link goes to the product's category.
  await expect(head.getByText("In stock, from the same category")).toBeVisible();
  const all = head.getByRole("link", { name: "View all" });
  await expect(all).toHaveAttribute("href", "/cctv-camera/ip-camera");
  const link = await rect(all);
  const box = await rect(head);
  expect(Math.round(link.y + link.height / 2)).toBe(Math.round(box.y + box.height / 2));
  const cards = section.getByTestId("product-grid").locator("> li");
  const [a, b] = [await rect(cards.nth(0)), await rect(cards.nth(1))];
  expect(a.width).toBe(232);
  expect(b.x - (a.x + a.width)).toBe(10);
  await expect(cards.nth(0).getByRole("button", { name: /^Add to Cart: / })).toBeVisible();
});

test("unknown single segment is 404", async ({ request }) => {
  expect((await request.get("/no-such-product-xyz")).status()).toBe(404);
});
