import { expect, test } from "@playwright/test";
import { expectedAround } from "./helpers.ts";

// Product card bottom button (S-01 235:9416, issue 1015) on the mock Store API: out-of-stock
// cards link to the product page's Notify me form, call-for-price cards call the hotline from
// settings (fixture: 01700-000000). Home grid and a category listing, EN and /bn. CI runs it
// twice: listings from the Store API, then from the mock search index (E2E_MEILI=1).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

/**
 * The mock's sold-out discontinued cameras (fixtures.ts), never restocked, so no Notify me
 * (S-01 235:9416, issue 179): i = 24 links to its newer model (i = 2), i = 20 has none.
 */
const WITH_SUCCESSOR = "Imou IPC2124-2MP IP Camera";
const WITHOUT_SUCCESSOR = "Dahua IPC2120-4MP IP Camera";
const SUCCESSOR_PATH = "/hikvision-ipc2102-4mp";

const LABELS = {
  "": {
    out: "Out of stock",
    notify: "Notify me",
    call: "Call now",
    callForPrice: "Call for price",
    newer: "See newer model",
    discontinued: "Discontinued",
    discontinuedNewer: "Discontinued · see newer model",
  },
  "/bn": {
    out: "স্টকে নেই",
    notify: "স্টকে এলে জানান",
    call: "কল করুন",
    callForPrice: "দাম জানতে কল করুন",
    newer: "নতুন মডেল দেখুন",
    discontinued: "উৎপাদন বন্ধ",
    discontinuedNewer: "উৎপাদন বন্ধ · নতুন মডেল দেখুন",
  },
} as const;

for (const prefix of ["", "/bn"] as const) {
  const labels = LABELS[prefix];
  for (const path of ["/", "/cctv-camera/ip-camera?limit=60"]) {
    test(`${prefix || "/en"} ${path}: Notify me on out-of-stock cards, a call link on call-for-price cards`, async ({
      page,
      isMobile,
    }) => {
      await page.goto(prefix + path);
      const grid = page.getByTestId("product-grid");
      // The phone home shows 4 cards per grid, in stock first: the mock's other cards are in the
      // page but not on show, so there they are read as rendered and not measured.
      const shown = !(isMobile && path === "/");
      const cards = (selector: string) =>
        shown ? grid.locator(selector).filter({ visible: true }) : grid.locator(selector);
      const hidden = { includeHidden: !shown };

      const out = cards('li[data-stock="out_of_stock"]');
      expect(await out.count()).toBeGreaterThan(0);
      let discontinued = 0;
      for (const card of await out.all()) {
        const title = (await card.getByRole("heading", hidden).textContent()) ?? "";
        if (title === WITH_SUCCESSOR || title === WITHOUT_SUCCESSOR) {
          discontinued++;
          const status = card.locator('[data-stock="out_of_stock"]').last();
          if (title === WITH_SUCCESSOR) {
            // A grey "Discontinued · see newer model" line, and the newer model as the button.
            await expect(status).toHaveText(labels.discontinuedNewer, { useInnerText: !shown });
            const newer = card.getByRole("link", { name: `${labels.newer}: ${title}`, ...hidden });
            await expect(newer).toHaveText(labels.newer, { useInnerText: !shown });
            await expect(newer).toHaveAttribute("href", `${prefix}${SUCCESSOR_PATH}`);
          } else {
            // "Discontinued" and no control: only the card's own link.
            await expect(status).toHaveText(labels.discontinued, { useInnerText: !shown });
            await expect(card.getByRole("link", { includeHidden: true })).toHaveCount(1);
          }
          // Grey, not the red "Out of stock".
          await expect(status).toHaveClass(/text-fg-secondary/);
          continue;
        }
        const notify = card.getByRole("link", { name: `${labels.notify}: ${title}`, ...hidden });
        await expect(notify).toHaveText(labels.notify);
        const product = await card.locator("h2 a, h3 a").getAttribute("href");
        await expect(notify).toHaveAttribute("href", `${product}#notify`);
      }
      // The whole category is listed, so both discontinued cameras were among the cards.
      if (path !== "/") expect(discontinued).toBe(2);

      const call = cards('li:not([data-stock="out_of_stock"])').filter({
        hasText: labels.callForPrice,
      });
      expect(await call.count()).toBeGreaterThan(0);
      // Discontinued but with stock left (i = 18): still "Call now", never "See newer model".
      if (path !== "/") {
        const stocked = call.filter({ hasText: "IPC2118" });
        await expect(stocked).toHaveCount(1);
        await expect(
          stocked.getByRole("link", { name: new RegExp(labels.newer), ...hidden }),
        ).toHaveCount(0);
      }
      for (const card of await call.all()) {
        const title = (await card.getByRole("heading", hidden).textContent()) ?? "";
        const link = card.getByRole("link", { name: `${labels.call}: ${title}`, ...hidden });
        await expect(link).toHaveText(labels.call);
        await expect(link).toHaveAttribute("href", "tel:01700000000");
      }

      // 44 px tap targets: the hit area (the link, grown by `tap-target` on phones).
      if (!shown) return;
      for (const link of [
        out.first().getByRole("link", { name: labels.notify }),
        call.first().getByRole("link", { name: labels.call }),
      ]) {
        const height = await link.evaluate((el) =>
          Math.max(
            el.getBoundingClientRect().height,
            parseFloat(getComputedStyle(el, "::after").height) || 0,
          ),
        );
        expect(height).toBeGreaterThanOrEqual(isMobile ? 44 : 40);
      }
    });
  }

  test(`${prefix || "/en"}: a card's Notify me opens the product page's form, by keyboard`, async ({
    page,
  }) => {
    await page.goto(`${prefix}/cctv-camera/ip-camera?limit=60`);
    const notify = page
      .getByTestId("product-grid")
      .locator('li[data-stock="out_of_stock"]')
      .first()
      .getByRole("link", { name: labels.notify });
    await notify.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#notify$/);
    // The form is open and its first field has focus: no second "Notify me" press needed.
    const email = page.locator('#notify input[name="email"]');
    await expect(email).toBeFocused();
    await expect(email).toBeInViewport();
  });

  // Issue 319 (fixtures.ts): i = 16 is expected back on 15 June 2099; i = 4 has a date that passed
  // yesterday, as a search document has until its next reindex.
  test(`${prefix || "/en"}: an out-of-stock card says when it is expected, and nothing once the date has passed`, async ({
    page,
    request,
  }) => {
    await page.goto(`${prefix}/cctv-camera/ip-camera?limit=60`);
    const card = (model: string) =>
      page.getByTestId("product-grid").locator("li").filter({ hasText: model });
    const status = (model: string) => card(model).locator('[data-stock="out_of_stock"]').last();
    const around = await expectedAround(request, "uniview-ipc2116-3mp", prefix ? "bn" : "en");
    await expect(status("IPC2116")).toHaveText(`${labels.out} · ${around}`);
    await expect(card("IPC2116").getByTestId("expected-date")).toBeVisible();
    await expect(card("IPC2116").getByRole("link", { name: labels.notify })).toBeVisible();
    await expect(status("IPC2104")).toHaveText(labels.out);
    await expect(card("IPC2104").getByTestId("expected-date")).toHaveCount(0);
  });
}

// Issues 939 and 973: a card built from the search index is the card the Store API fallback
// builds. CI runs this on both storefronts, so the same lines are checked on each.
test("a listing card has its spec lines, warranty stock line and the variant to add", async ({
  page,
  isMobile,
}) => {
  await page.goto("/cctv-camera/ip-camera?limit=60");
  // fixtures.ts, i = 2: in stock, 12-month warranty, one variant.
  const title = "Hikvision IPC2102-4MP IP Camera";
  const card = page.getByTestId("product-grid").locator("li").filter({ hasText: title });
  // Phones hide the spec lines and the in-stock line (card layout); they are still in the card.
  await expect(card).toContainText("Resolution: 4MP");
  await expect(card).toContainText("Lens: 2.8 mm");
  await expect(card).toContainText("In stock · official warranty");
  // Add to Cart posts the variant itself: no lookup by product.
  await expect(card.locator('input[name="variant_id"]')).toHaveValue("variant_2");
  await expect(card.locator('input[name="product_id"]')).toHaveCount(0);

  if (isMobile) return; // Quick view is for desktop pointers.
  await card.getByRole("button", { name: `Quick view: ${title}` }).click();
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog.getByText("Lens: 2.8 mm")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add to Cart" })).toBeVisible();
});

test("a product with several variants: Choose Options, never Add to Cart", async ({ page }) => {
  await page.goto("/recorder/nvr");
  // fixtures.ts, i = 34: in stock with two variants.
  const title = "Imou NVR4134-16P Network Video Recorder";
  const card = page.getByTestId("product-grid").locator("li").filter({ hasText: title });
  await expect(card.getByRole("link", { name: `Choose Options: ${title}` })).toHaveAttribute(
    "href",
    "/imou-nvr4134-16p",
  );
  // No variant is chosen for the shopper: the card has no add form at all.
  await expect(card.getByRole("button", { name: /^Add to Cart/ })).toHaveCount(0);
  await expect(card.locator("form")).toHaveCount(0);
});

// Issue 947: keyboard focus on a card's button or action link rings that control only; the
// card outline is for the title link.
test("card focus ring: the title link outlines the card, buttons and action links do not", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "keyboard focus is for desktop pointers");
  await page.goto("/cctv-camera/ip-camera?limit=60");
  const grid = page.getByTestId("product-grid");
  const outline = (card: ReturnType<typeof grid.locator>) =>
    card.evaluate((el) => getComputedStyle(el).outlineStyle);
  const cards = [
    grid.locator('li:not([data-stock="out_of_stock"])').first(),
    grid.locator('li[data-stock="out_of_stock"]').first(),
  ];
  for (const card of cards) {
    const article = card.locator("article");
    const control = card.locator("form button, a[href$='#notify']").first();
    await control.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    expect(await outline(article)).toBe("none");
    await card.locator("[data-card-link]").focus();
    expect(await outline(article)).not.toBe("none");
  }

  await page.goto("/recorder/nvr");
  const multi = grid
    .locator("li")
    .filter({ hasText: "Imou NVR4134-16P Network Video Recorder" })
    .first();
  await page.keyboard.press("Tab");
  await multi.getByRole("link", { name: /^Choose Options/ }).focus();
  expect(await outline(multi.locator("article"))).toBe("none");
});

// Issue 1026: former price and the needs-photo rule are the same from the index as from the Store API.
test("a card shows the former price and discount, and a needs-photo product has no photo", async ({
  page,
}) => {
  await page.goto("/cctv-camera/ip-camera?limit=60");
  const grid = page.getByTestId("product-grid");
  // fixtures.ts, i = 2: on sale, 3,600 down to 3,200 (-11%).
  const sale = grid.locator("li").filter({ hasText: "Hikvision IPC2102-4MP IP Camera" });
  await expect(sale.locator("s")).toContainText("Previous price: ৳3,600");
  await expect(sale).toContainText("-11%");
  // i = 3: flagged needs_photo; the card shows the placeholder, not an image.
  const bare = grid.locator("li").filter({ hasText: "EZVIZ IPC2103-5MP IP Camera" });
  await expect(bare.locator("s")).toHaveCount(0);
  await expect(bare.locator("img")).toHaveCount(0);
});
