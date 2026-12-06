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
});
