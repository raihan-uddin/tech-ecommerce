import { expect, test, type Page } from "@playwright/test";

// Variant choice on the product page (issue 849) on the mock Store API. fixtures.ts, i = 34
// "Imou NVR4134-16P": options Hard disk (None, 2 TB) and Colour (Black, White).
//   variant_34   None  / Black  ৳30,400  in stock           the product's two photos
//   variant_34b  2 TB  / Black  ৳36,900  was ৳38,400, 2 left  one photo of its own
//   variant_34c  None  / White  ৳30,900  out of stock
// There is no white one with a disk.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const PATH = "/imou-nvr4134-16p";
const SINGLE = "/hikvision-ipc2102-4mp";

const disk = (page: Page) => page.getByRole("radiogroup", { name: "Hard disk" });
const colour = (page: Page) => page.getByRole("radiogroup", { name: "Colour" });
/** The chip is the radio's label: the radio itself is visually hidden. */
const choose = (group: ReturnType<typeof disk>, value: string) =>
  group.locator("label").filter({ hasText: value }).click();
/** The variant the page is showing: the hash wins, then the older `?variant=` link. */
const variantParam = (page: Page) => {
  const url = new URL(page.url());
  return (
    new URLSearchParams(url.hash.replace(/^#/, "")).get("variant") ||
    url.searchParams.get("variant")
  );
};
/** Path and query, which is the URL GA4 compares. A chip must not change it (issue 1049). */
const pageUrl = (page: Page) => {
  const url = new URL(page.url());
  return url.pathname + url.search;
};
/** The buy box and the phone price card both hold the price; one of them is on screen. */
const price = (page: Page, amount: string) =>
  page.locator("main > section").first().getByText(amount, { exact: true }).locator("visible=true");

for (const prefix of ["", "/bn"]) {
  test(`${prefix || "/en"}: choosing an option updates price, stock, URL and the cart variant`, async ({
    page,
    isMobile,
  }) => {
    await page.goto(prefix + PATH);
    // First state: the first variant in stock, shown in the selector; nothing in the URL yet.
    await expect(disk(page).getByRole("radio", { name: "None" })).toBeChecked();
    await expect(colour(page).getByRole("radio", { name: "Black" })).toBeChecked();
    expect(variantParam(page)).toBeNull();
    await expect(price(page, "৳30,400").first()).toBeVisible();
    await expect(page.locator("input[name=variant_id]").first()).toHaveValue("variant_34");

    await page.evaluate(() => Object.assign(window, { samePage: true }));
    const address = pageUrl(page);
    await choose(disk(page), "2 TB");
    await expect(disk(page).getByRole("radio", { name: "2 TB" })).toBeChecked();
    await expect.poll(() => variantParam(page)).toBe("variant_34b");
    // Hash only: the fragment-less URL is unchanged, so GA4 does not count a page view.
    expect(pageUrl(page)).toBe(address);
    expect(new URL(page.url()).hash).toBe("#variant=variant_34b");
    // replaceState, not a navigation: the document is the same one.
    expect(await page.evaluate(() => "samePage" in window)).toBe(true);
    await expect(price(page, "৳36,900").first()).toBeVisible();
    await expect(price(page, "৳30,400")).toHaveCount(0);
    await expect(page.locator("main [data-stock=low_stock]:visible").first()).toContainText("2");
    await expect(page.locator("input[name=variant_id]").first()).toHaveValue("variant_34b");
    if (!isMobile) {
      // The former price and this variant's SKU (the price boxes are the desktop frame).
      // The phone's price card holds it too, hidden here.
      const former = page.locator("main > section").first().getByText("৳38,400");
      await expect(former.locator("visible=true")).toHaveCount(1);
      await expect(page.getByText("SKU-1034-B")).toBeVisible();
      // Its own single photo: no thumbnails.
      await expect(page.locator("main > section").first().locator("ul button img")).toHaveCount(0);
    }
    // No white one with a disk: shown, disabled, cannot be chosen.
    const white = colour(page).getByRole("radio", { name: /White/ });
    await expect(white).toBeDisabled();
    // A click on its chip does nothing (dispatched, so nothing else on screen can take it).
    await colour(page).locator("label").filter({ hasText: "White" }).dispatchEvent("click");
    await expect(white).not.toBeChecked();
    expect(variantParam(page)).toBe("variant_34b");

    // Add to Cart adds the chosen variant: the cart line has its price.
    const add = page.getByRole("button", {
      name: prefix ? "কার্টে যোগ করুন" : "Add to Cart",
      exact: true,
    });
    await (isMobile ? add.last() : add.first()).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toContainText("৳36,900");
  });
}

test("an out-of-stock option can be chosen and shows the out-of-stock state", async ({ page }) => {
  await page.goto(PATH);
  const white = colour(page).getByRole("radio", { name: /^White\s*, Out of stock$/ });
  await expect(white).toBeEnabled();
  await choose(colour(page), "White");
  // Chosen: the stock badge says it now, the chip is no longer struck through.
  await expect(colour(page).getByRole("radio", { name: "White", exact: true })).toBeChecked();
  await expect.poll(() => variantParam(page)).toBe("variant_34c");
  await expect(page.locator("main [data-stock=out_of_stock]:visible").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to Cart", exact: true })).toHaveCount(0);
  // Notify me is for this variant.
  await page.locator("#notify").getByRole("button", { name: "Notify me" }).click();
  await expect(page.locator("#notify input[name=variant_id]")).toHaveValue("variant_34c");
  // Back to one in stock: the buttons return.
  await choose(colour(page), "Black");
  await expect(
    page.getByRole("button", { name: "Add to Cart", exact: true }).first(),
  ).toBeAttached();
  await expect(page.getByRole("button", { name: "Notify me" })).toHaveCount(0);
});

test("a link with ?variant or #variant opens on that variant; the canonical has no parameter", async ({
  page,
}) => {
  for (const href of [`${PATH}?variant=variant_34b`, `${PATH}#variant=variant_34b`]) {
    await page.goto(href);
    await expect(disk(page).getByRole("radio", { name: "2 TB" })).toBeChecked();
    await expect(price(page, "৳36,900").first()).toBeVisible();
    await expect(page.locator("input[name=variant_id]").first()).toHaveValue("variant_34b");
    const canonical = new URL((await page.locator("link[rel=canonical]").getAttribute("href"))!);
    expect(canonical.pathname).toBe(PATH);
    expect(canonical.search).toBe("");
    expect(canonical.hash).toBe("");
  }

  // Not a variant of this product: the first one in stock.
  await page.goto(`${PATH}?variant=variant_2`);
  await expect(disk(page).getByRole("radio", { name: "None" })).toBeChecked();
  await expect(page.locator("input[name=variant_id]").first()).toHaveValue("variant_34");

  // A later chip wins over the query. The query stays, so the fragment-less URL does not change.
  await page.goto(`${PATH}?variant=variant_34`);
  await expect(disk(page).getByRole("radio", { name: "None" })).toBeChecked();
  const address = pageUrl(page);
  await choose(disk(page), "2 TB");
  await expect(disk(page).getByRole("radio", { name: "2 TB" })).toBeChecked();
  expect(pageUrl(page)).toBe(address);
  const url = new URL(page.url());
  expect(url.searchParams.get("variant")).toBe("variant_34");
  expect(url.hash).toBe("#variant=variant_34b");
  expect(variantParam(page)).toBe("variant_34b");
});

// Issue 1049: switching variant while an add is pending used to unmount the form, so the old
// variant was added and the cart drawer never opened. The chips ignore input until it finishes.
for (const prefix of ["", "/bn"]) {
  test(`${prefix || "/en"}: chips wait while an add is in flight, then the drawer shows that variant`, async ({
    page,
    isMobile,
  }) => {
    await page.goto(prefix + PATH);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (req.method() === "POST" && req.headers()["next-action"]) await gate;
      await route.continue();
    });
    const add = page.getByRole("button", {
      name: prefix ? "কার্টে যোগ করুন" : "Add to Cart",
      exact: true,
    });
    const clicking = (isMobile ? add.last() : add.first()).click();
    try {
      await expect(page.locator("[data-variant-busy]")).toHaveText(
        prefix
          ? "কার্টে যোগ হচ্ছে। একটু পরে অপশন বদলানো যাবে।"
          : "Adding to cart. Options can be changed in a moment.",
      );
      await expect(disk(page).getByRole("radio", { name: "2 TB" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      const none = disk(page).getByRole("radio", { name: "None" });
      await none.focus();
      await page.keyboard.press("ArrowRight");
      await expect(none).toBeChecked();
      expect(variantParam(page)).toBeNull();
    } finally {
      release();
    }
    await clicking;
    const drawer = page.getByRole("dialog");
    await expect(
      drawer.getByRole("heading", { name: prefix ? "আপনার কার্ট (1)" : "Your cart (1)" }),
    ).toBeVisible();
    await expect(drawer).toContainText("৳30,400");
    await expect(drawer).not.toContainText("৳36,900");
  });
}

test("keyboard: arrow keys move through the radio group and keep the focus", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "keyboard is for desktop");
  await page.goto(PATH);
  const none = disk(page).getByRole("radio", { name: "None" });
  const two = disk(page).getByRole("radio", { name: "2 TB" });
  await none.focus();
  await page.keyboard.press("ArrowRight");
  await expect(two).toBeChecked();
  await expect(two).toBeFocused();
  await expect.poll(() => variantParam(page)).toBe("variant_34b");
  // The chip of the focused radio has a visible focus ring.
  expect(await two.evaluate((el) => getComputedStyle(el.closest("label")!).outlineStyle)).not.toBe(
    "none",
  );
  // One tab stop per group; the disabled value is skipped by the arrows.
  await page.keyboard.press("Tab");
  const black = colour(page).getByRole("radio", { name: "Black" });
  await expect(black).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(black).toBeChecked();
  expect(variantParam(page)).toBe("variant_34b");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("ArrowLeft");
  await expect(none).toBeChecked();
  await expect.poll(() => variantParam(page)).toBe("variant_34");
});

test("chips are 36 px high with a 44 px hit area", async ({ page }) => {
  await page.goto(PATH);
  const chip = disk(page).locator("label").first();
  expect((await chip.boundingBox())!.height).toBe(36);
  const hit = await chip.evaluate((el) => parseFloat(getComputedStyle(el, "::after").height));
  expect(hit).toBeGreaterThanOrEqual(44);
});

test("the desktop sticky bar follows the chosen variant", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have the two-button bar");
  await page.goto(PATH);
  await choose(disk(page), "2 TB");
  await page.getByRole("heading", { name: "Delivery" }).scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 900);
  const bar = page.locator("[data-sticky-buy]");
  await expect(bar).toContainText("৳36,900");
  await expect(page.locator("input[name=variant_id]").first()).toHaveValue("variant_34b");
});

test("tablet (834): the chips sit between the stock line and the buttons, nothing overflows", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "one run is enough");
  await page.setViewportSize({ width: 834, height: 1112 });
  await page.goto(PATH);
  const box = async (l: ReturnType<typeof page.locator>) => (await l.boundingBox())!;
  const photo = await box(page.locator("main > section > section").first());
  const stock = await box(page.locator("main [data-stock]:visible").first());
  const chips = await box(page.locator("[data-variant]"));
  const buttons = await box(page.locator("main form").filter({ hasText: "Buy Now" }).first());
  expect(chips.x).toBeGreaterThan(photo.x + photo.width);
  expect(chips.y).toBeGreaterThanOrEqual(stock.y + stock.height);
  expect(buttons.y).toBeGreaterThanOrEqual(chips.y + chips.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(834);
});

test("a product with one variant has no selector and the page is as before", async ({ page }) => {
  await page.goto(SINGLE);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("radiogroup")).toHaveCount(0);
  await expect(page.locator("[data-variants], [data-variant]")).toHaveCount(0);
  await expect(page.locator("input[name=variant_id]").first()).toHaveValue("variant_2");
  expect(variantParam(page)).toBeNull();
});

test("JSON-LD lists one Offer per variant with its price and availability", async ({ request }) => {
  const html = await (await request.get(PATH)).text();
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(
    (m) => JSON.parse(m[1]!) as { "@type": string; offers?: Record<string, unknown>[] },
  );
  const product = blocks.find((b) => b["@type"] === "Product")!;
  expect(
    product.offers!.map((o) => [o.sku, o.price, String(o.availability).split("/").pop(), o.url]),
  ).toEqual([
    ["SKU-1034", 30400, "InStock", expect.stringMatching(/\/imou-nvr4134-16p$/)],
    ["SKU-1034-B", 36900, "InStock", expect.stringMatching(/\/imou-nvr4134-16p$/)],
    ["SKU-1034-C", 30900, "OutOfStock", expect.stringMatching(/\/imou-nvr4134-16p$/)],
  ]);
});

// Issue 170: the EMI add-on is off, so no product page mentions EMI anywhere (header and footer
// included), in either language: a plain product, one with a card price, one with variants.
for (const path of [SINGLE, "/uniview-ipc2106-2mp", PATH]) {
  for (const prefix of ["", "/bn"]) {
    test(`no EMI text on ${prefix}${path} with the add-on off`, async ({ page }) => {
      await page.goto(prefix + path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      // What the shopper can read (scripts excluded).
      const text = await page.evaluate(() => document.body.innerText);
      expect(text).not.toMatch(/\bEMI\b|instal?lments?|ইএমআই|কিস্তি/i);
    });
  }
}
