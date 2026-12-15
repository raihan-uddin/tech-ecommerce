import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";

// Quick view from listing cards (issue 177) on the mock Store API (E2E_MOCK=1): desktop pointers
// only. CI runs it twice: cards from the Store API, then from the mock search index. Products: i=2 Hikvision IPC2102-4MP in stock (৳3,200), i=0 Dahua IPC2100-2MP out of stock.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const LISTING = "/cctv-camera/ip-camera?limit=60";
const TITLE = "Hikvision IPC2102-4MP IP Camera";

test("phones: no Quick view on the cards", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phones only");
  await page.goto(LISTING);
  await expect(page.getByRole("article").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Quick view/ })).toHaveCount(0);
});

test.describe("desktop", () => {
  test.skip(({ isMobile }) => isMobile, "desktop only");

  test("hover shows the button; the dialog closes with Esc and focus returns", async ({ page }) => {
    await page.goto(LISTING);
    const card = page.getByRole("article").filter({ hasText: TITLE });
    const open = card.getByRole("button", { name: `Quick view: ${TITLE}` });
    // Hidden until the card is hovered (the fade is on the button’s wrapper).
    const fade = open.locator("xpath=..");
    await expect(fade).toHaveCSS("opacity", "0");
    await card.hover();
    await expect(fade).toHaveCSS("opacity", "1");
    await open.click();
    const dialog = page.getByRole("dialog", { name: TITLE });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("৳3,200")).toBeVisible();
    await expect(dialog.getByText("Resolution: 4MP")).toBeVisible();
    await expect(dialog.getByRole("link", { name: /View full details/ })).toHaveAttribute(
      "href",
      "/hikvision-ipc2102-4mp",
    );
    // The URL does not change.
    await expect(page).toHaveURL(new RegExp(`${LISTING.replace("?", "\\?")}$`));
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
  });

  test("keyboard: opens with Enter, Tab stays inside the dialog", async ({ page }) => {
    await page.goto(LISTING);
    const open = page.getByRole("button", { name: `Quick view: ${TITLE}` });
    await open.focus();
    await expect(open.locator("xpath=..")).toHaveCSS("opacity", "1");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: TITLE });
    await expect(dialog).toBeVisible();
    // Close, Add to cart, Buy now, View full details: four stops, then round again.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
  });

  test("Add to cart from the dialog opens the cart drawer", async ({ page }) => {
    await page.goto(LISTING);
    await page.getByRole("button", { name: `Quick view: ${TITLE}` }).click();
    await page
      .getByRole("dialog", { name: TITLE })
      .getByRole("button", { name: "Add to Cart" })
      .click();
    await expect(page.getByRole("heading", { name: "Your cart (1)" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: TITLE })).toHaveCount(0);
  });

  test("Buy now from the dialog opens the checkout", async ({ page }) => {
    await page.goto(`/bn${LISTING}`);
    await page.getByRole("button", { name: `এক নজরে দেখুন: ${TITLE}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "এখনই কিনুন" }).click();
    await expect(page).toHaveURL(/\/bn\/checkout$/);
  });

  // Issue 849 (F-11 252:44634, 252:44669): thumbnails and a quantity stepper.
  test("thumbnails change the photo; the stepper sets the quantity added", async ({ page }) => {
    await page.goto(LISTING);
    await page.getByRole("button", { name: `Quick view: ${TITLE}` }).click();
    const dialog = page.getByRole("dialog", { name: TITLE });
    const thumbs = dialog.getByRole("list", { name: "Product photos" }).getByRole("button");
    await expect(thumbs).toHaveCount(2);
    await expect(thumbs.first()).toHaveAttribute("aria-current", "true");
    const size = (await thumbs.first().boundingBox())!;
    expect([size.width, size.height]).toEqual([98, 72]);
    const main = dialog.locator("img").first();
    const before = await main.getAttribute("src");
    await dialog.getByRole("button", { name: "Show photo 2" }).click();
    await expect(thumbs.nth(1)).toHaveAttribute("aria-current", "true");
    await expect(main).not.toHaveAttribute("src", before!);
    // No reviews for this product and the EMI add-on is off: no stars, no EMI line.
    await expect(dialog).not.toContainText(/EMI|review|★/i);
    // F-11: the SKU shows even without a rating.
    await expect(dialog.getByTestId("quick-view-sku")).toHaveText("SKU: SKU-1002");

    const quantity = dialog.getByRole("spinbutton", { name: "Quantity" });
    await expect(quantity).toHaveAttribute("aria-valuenow", "1");
    await dialog.getByRole("button", { name: "Increase quantity" }).click();
    await expect(quantity).toHaveAttribute("aria-valuenow", "2");
    await dialog.getByRole("button", { name: "Add to Cart" }).click();
    await expect(page.getByRole("heading", { name: "Your cart (2)" })).toBeVisible();
  });

  // F-11 252:44643: in the right column, the brand chip and the stock badge, then the title
  // (large, bold) as the dialog's name; the close button stays at the top right.
  test("the title is in the right column under the brand chip and stock badge", async ({
    page,
  }) => {
    await page.goto(LISTING);
    await page.getByRole("button", { name: `Quick view: ${TITLE}` }).click();
    const dialog = page.getByRole("dialog", { name: TITLE });
    const title = dialog.getByRole("heading", { name: TITLE, level: 2 });
    const brand = dialog.getByTestId("quick-view-brand");
    await expect(brand).toHaveText("Hikvision");
    const stock = dialog.locator("[data-stock]").first();
    const [t, b, s, photo] = await Promise.all([
      title.boundingBox(),
      brand.boundingBox(),
      stock.boundingBox(),
      dialog.locator("img").first().boundingBox(),
    ]);
    // Right of the photo column, under the chips, which share a row.
    expect(t!.x).toBeGreaterThan(photo!.x + photo!.width);
    expect(b!.y + b!.height).toBeLessThanOrEqual(t!.y);
    expect(Math.abs(b!.y - s!.y)).toBeLessThanOrEqual(2);
    expect(b!.x).toBeLessThan(s!.x);
    // No title row above the content: the title is the first text of the right column.
    expect(await title.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBe(24);
    expect(await title.evaluate((e) => getComputedStyle(e).fontWeight)).toBe("700");
    // The close button is still there, at the top right of the dialog.
    const close = dialog.getByRole("button", { name: "Close" });
    const [c, d] = await Promise.all([close.boundingBox(), dialog.boundingBox()]);
    expect(c!.x + c!.width).toBeGreaterThan(d!.x + d!.width - 24);
    expect(c!.y).toBeLessThan(d!.y + 24);
    await close.click();
    await expect(dialog).toHaveCount(0);
  });

  // F-11 252:44634: four photos in a row, the one on show outlined in the primary colour.
  test("a product with several photos: a row of thumbnails, the active one outlined", async ({
    page,
    request,
  }) => {
    const mock = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
    const { title } = (
      (await (await request.get(`${mock}/store/products?id=prod_5`)).json()) as {
        products: { title: string }[];
      }
    ).products[0]!;
    await page.goto(LISTING);
    await page.getByRole("button", { name: `Quick view: ${title}` }).click();
    const dialog = page.getByRole("dialog", { name: title });
    const thumbs = dialog.getByRole("list", { name: "Product photos" }).getByRole("button");
    await expect(thumbs).toHaveCount(4);
    const boxes = await Promise.all([0, 1, 2, 3].map((i) => thumbs.nth(i).boundingBox()));
    // One row, 98 x 72 each, 8 px apart.
    for (const b of boxes) expect([b!.width, b!.height]).toEqual([98, 72]);
    expect(new Set(boxes.map((b) => b!.y)).size).toBe(1);
    expect(boxes[1]!.x - (boxes[0]!.x + boxes[0]!.width)).toBe(8);
    const border = (i: number) =>
      thumbs.nth(i).evaluate((e) => {
        const s = getComputedStyle(e);
        return [s.borderTopWidth, s.borderTopColor];
      });
    const [active, other] = await Promise.all([border(0), border(1)]);
    expect(active[0]).toBe("2px");
    expect(other[0]).toBe("1px");
    expect(active[1]).not.toBe(other[1]);
    await thumbs.nth(3).click();
    await expect(thumbs.nth(3)).toHaveAttribute("aria-current", "true");
    await expect(thumbs.nth(0)).not.toHaveAttribute("aria-current", "true");
    expect((await border(3))[0]).toBe("2px");
  });

  // Issue 1049: a low-stock product's stepper stops at the units left. The cap for an index
  // card arrives with the photos, so the thumbnails are on screen before the stepper moves.
  test("low stock: the stepper stops at the units left and the cart gets that quantity", async ({
    page,
  }) => {
    const title = "Uniview IPC2101-3MP IP Camera";
    await page.goto(LISTING);
    await page.getByRole("button", { name: `Quick view: ${title}` }).click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(
      dialog.getByRole("list", { name: "Product photos" }).getByRole("button"),
    ).toHaveCount(2);
    const quantity = dialog.getByRole("spinbutton", { name: "Quantity" });
    const increase = dialog.getByRole("button", { name: "Increase quantity" });
    await expect(quantity).toHaveAttribute("aria-valuenow", "1");
    await increase.click();
    await expect(quantity).toHaveAttribute("aria-valuenow", "2");
    await expect(quantity).toHaveAttribute("aria-valuemax", "2");
    await expect(increase).toBeDisabled();
    await dialog.getByRole("button", { name: "Add to Cart" }).click();
    await expect(page.getByRole("heading", { name: "Your cart (2)" })).toBeVisible();
  });

  test("several variants: Choose Options goes to the product page, nothing is added here", async ({
    page,
  }) => {
    await page.goto("/recorder/nvr");
    const title = "Imou NVR4134-16P Network Video Recorder";
    await page.getByRole("button", { name: `Quick view: ${title}` }).click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog.getByRole("link", { name: "Choose Options" })).toHaveAttribute(
      "href",
      "/imou-nvr4134-16p",
    );
    await expect(dialog.getByRole("button", { name: "Add to Cart" })).toHaveCount(0);
    await expect(dialog.getByRole("spinbutton")).toHaveCount(0);
  });

  test("out of stock: details only, nothing to buy", async ({ page }) => {
    await page.goto(LISTING);
    const title = "Dahua IPC2100-2MP IP Camera";
    await page.getByRole("button", { name: `Quick view: ${title}` }).click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog.getByText("Out of stock")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add to Cart" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Buy Now" })).toHaveCount(0);
    await expect(dialog.getByRole("link", { name: /View full details/ })).toBeVisible();
  });

  // Issue 849: the product page's stars, read with the photos. prod_10 is an in-stock IP camera
  // only this test gives reviews to; like the backend after moderation, it then revalidates the
  // product so the cached (empty) reviews are read again.
  test("stars and review count when the product has approved reviews", async ({
    page,
    request,
  }) => {
    const secret = process.env.REVALIDATE_SECRET;
    test.skip(!secret, "needs REVALIDATE_SECRET");
    const mock = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
    const res = await request.get(`${mock}/store/products?id=prod_10`);
    const { handle, title } = (
      (await res.json()) as { products: { handle: string; title: string }[] }
    ).products[0]!;
    await request.post(`${mock}/__mock/reviews/seed`, {
      data: {
        product_id: "prod_10",
        reviews: [5, 4].map((rating, i) => ({ rating, author: `Buyer ${i}`, text: "Works well." })),
      },
    });
    const body = JSON.stringify({ tags: [`product:${handle}`] });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", secret!).update(`${timestamp}.${body}`).digest("hex");
    const revalidated = await request.post("/api/revalidate", {
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature": `sha256=${signature}`,
      },
      data: body,
    });
    expect(revalidated.status()).toBe(200);

    await page.goto(LISTING);
    await page.getByRole("button", { name: `Quick view: ${title}` }).click();
    const dialog = page.getByRole("dialog", { name: title });
    const stars = dialog.getByRole("img", { name: "Rated 4.5 out of 5, 2 reviews" });
    await expect(stars).toBeVisible();
    await expect(dialog.getByTestId("quick-view-rating")).toHaveAttribute(
      "href",
      `/${handle}#product-specs`,
    );
    // No EMI line: the EMI add-on is off for both clients (issue 849).
    await expect(dialog).not.toContainText(/\bEMI\b/);
  });
});
