import { expect, test } from "@playwright/test";
import { clientHome, clientInstalls, inCatalogue, ipCameraHome } from "./helpers.ts";

// Home smoke (#136 #137 #140 #143). Data checks need the mock Store API (E2E_MOCK=1).
test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");
const mock = !!process.env.E2E_MOCK;

test("hero is the server-rendered H1 with a category CTA", async ({ page }) => {
  test.skip(
    !ipCameraHome(),
    "these assertions follow a home whose first slide is the IP camera category",
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  test.skip(!mock, "needs categories");
  // The first slide of client.json `home.heroSlides` (issue 879): IP cameras.
  await expect(page.locator("main section").first().getByRole("link").first()).toHaveAttribute(
    "href",
    "/cctv-camera/ip-camera",
  );
});

test("hero slides (issue 879): tabs on desktop, the category's lowest price, one card on phones", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock, "needs categories and products");
  test.skip(
    !ipCameraHome(),
    "these assertions follow a home whose first slide is the IP camera category",
  );
  await page.goto("/");
  const hero = page.locator("main section").first();
  const tabs = hero.getByRole("tab");
  if (isMobile) {
    // M01: one card, no tabs, no side banners; the whole card links to the category.
    await expect(tabs.first()).toBeHidden();
    await expect(
      hero.getByRole("link", { name: "Clear HD video for home and shop" }),
    ).toBeVisible();
    await expect(hero.getByText(/^From ৳[\d,]+ per camera$/)).toBeVisible();
    await expect(hero.getByRole("link", { name: /Shop access control/ })).toBeHidden();
    return;
  }
  await expect(tabs).toHaveText(["IP cameras", "Wi-Fi cameras", "NVR & DVR", "PoE switches"]);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  // The first slide shows; the other slides are in the HTML, hidden.
  await expect(hero.getByText(/^Starting ৳[\d,]+$/).first()).toBeVisible();
  await expect(hero.getByRole("link", { name: "Talk to an expert" })).toHaveAttribute(
    "href",
    "/contact",
  );
  // Picking a tab shows its slide; arrow keys move between tabs.
  await tabs.nth(2).click();
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(hero.getByRole("link", { name: "Shop recorders" })).toBeVisible();
  await expect(hero.getByRole("link", { name: "Shop IP cameras" })).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.nth(3)).toBeFocused();
  await expect(hero.getByRole("link", { name: "Shop PoE switches" })).toBeVisible();
  // Side banners (198:33) link to their categories.
  await expect(hero.getByRole("link", { name: /Shop hard disks/ })).toHaveAttribute(
    "href",
    "/storage/hard-disk-storage",
  );
});

test("title: the shop's name and what it sells, in both languages (issue 800)", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/^\S.* \| CCTV, security and IT products in Bangladesh$/);
  await page.goto("/bn");
  await expect(page).toHaveTitle(/^\S.* \| বাংলাদেশে সিসিটিভি, সিকিউরিটি ও আইটি পণ্য$/);
});

// Issue 885 (Figma 198:386): the footer's service strip is on every page, home included, where
// the trust strip under the category tiles shows too.
test("service highlights: home has its trust strip and the footer strip; other pages the footer strip", async ({
  page,
  isMobile,
}) => {
  for (const [path, strip, band] of [
    ["/", "Our service", "Why shop with us"],
    ["/bn", "আমাদের সেবা", "কেন আমাদের কাছ থেকে কিনবেন"],
  ] as const) {
    await page.goto(path);
    // Phones (TM-01, issue 893): the trust strip is left out of home.
    if (isMobile) await expect(page.getByRole("region", { name: strip })).toBeHidden();
    else await expect(page.getByRole("region", { name: strip })).toBeVisible();
    await expect(page.getByRole("region", { name: band })).toBeVisible();
    // Installation is one of the five claims, and only for a client that installs.
    await expect(page.getByRole("region", { name: band }).getByRole("listitem")).toHaveCount(
      clientInstalls() ? 5 : 4,
    );
  }
  await page.goto("/cart");
  await expect(page.getByRole("region", { name: "Our service" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Why shop with us" })).toBeVisible();
});

test("category strip (issue 880): one row; icon circles on desktop, photo tiles on phones", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock, "needs categories");
  await page.goto("/");
  const strip = page.getByRole("region", { name: "Shop by category" });
  const items = strip.getByRole("listitem");
  const tops = await items.evaluateAll((els) =>
    els.map((e) => Math.round(e.getBoundingClientRect().top)),
  );
  // Desktop 198:42 and phone 198:10565: every category in one row (the phone row scrolls sideways).
  expect(new Set(tops).size).toBe(1);
  // No visible heading on desktop or phone (tablet only, TT-01).
  await expect(strip.getByRole("heading")).not.toBeInViewport();
  const tile = items.first().locator("a > span[aria-hidden]").filter({ visible: true });
  await expect(tile).toHaveCount(1);
  const box = await tile.boundingBox();
  expect([box?.width, box?.height]).toEqual([52, 52]);
  expect(await tile.evaluate((e) => getComputedStyle(e).borderRadius)).toBe(
    isMobile ? "14px" : "9999px",
  );
});

// Figma 198:42 (after issue 963): the tiles are spread over the whole card, each as wide as its
// one-line label, with the same free space before, between and after them. So no part of the card
// is left empty, whatever the number of categories and the screen width.
test("category strip: tiles spread over the card with equal space, labels on one line", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock || isMobile, "desktop strip");
  // Bangla labels are wider; the strip must still hold on one row.
  for (const [path, region] of [
    ["/", "Shop by category"],
    ["/bn", "ক্যাটাগরি অনুযায়ী কিনুন"],
  ] as const)
    for (const width of [1728, 1440, 1280, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      const m = await page
        .getByRole("region", { name: region })
        .getByRole("list")
        .evaluate((list) => {
          const box = list.getBoundingClientRect();
          const style = getComputedStyle(list);
          const items = [...list.children].map((e) => e.getBoundingClientRect());
          const gap = parseFloat(style.columnGap);
          const left = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
          const right =
            box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
          return {
            // Free space left by justify-content: before the first tile, between tiles, after the last.
            free: [
              items[0]!.left - left,
              ...items.slice(1).map((b, i) => b.left - items[i]!.right - gap),
              right - items.at(-1)!.right,
            ],
            card: box.width,
            span: items.at(-1)!.right - items[0]!.left,
            labelLines: [...list.querySelectorAll("a > span:last-child")].map((e) =>
              Math.round(
                e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight),
              ),
            ),
            rows: new Set(items.map((b) => Math.round(b.top))).size,
            scroll: document.documentElement.scrollWidth - innerWidth,
          };
        });
      expect(m.free.length, `tiles at ${width}`).toBeGreaterThan(2);
      expect(m.free.length).toBeLessThanOrEqual(13);
      for (const f of m.free) expect(f, `equal space at ${width}`).toBeCloseTo(m.free[0]!, 0);
      // No dead area: the row of tiles covers the card but for one share of space at each end.
      expect(m.span + 2 * m.free[0]!, `spread at ${width}`).toBeGreaterThan(m.card - 24);
      for (const lines of m.labelLines) expect(lines, `label lines at ${width}`).toBe(1);
      expect(m.rows, `rows at ${width}`).toBe(1);
      expect(m.scroll, `sideways scroll at ${width}`).toBe(0);
    }
});

// Issue 963 (Figma 198:33): a side banner is never half empty. Its photo tile, or the category
// icon in the same place, sits beside the text and never over it. A banner with the shop's own
// banner photo (issue 848) has it full-bleed behind the text under a shade instead: no tile.
test("hero side banners: a photo or icon tile beside the text, never over it", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock || isMobile, "desktop hero");
  for (const width of [1728, 1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const banners = await page
      .locator("main > section")
      .first()
      .locator("li:has(> h2)")
      .evaluateAll((els) =>
        els.map((li) => {
          const backdrop = !!li.querySelector(":scope > [data-backdrop]");
          const tile = [...li.children].find(
            (e) =>
              e.getAttribute("aria-hidden") === "true" &&
              !e.hasAttribute("data-backdrop") &&
              e.getBoundingClientRect().width > 0,
          );
          const text = [...li.querySelectorAll(":scope > p, :scope > h2, :scope > a")].map((e) => {
            const range = document.createRange();
            range.selectNodeContents(e);
            return range.getBoundingClientRect().right;
          });
          return {
            backdrop,
            tile: tile ? tile.getBoundingClientRect().left : null,
            textRight: Math.max(...text),
          };
        }),
      );
    expect(banners, `banners at ${width}`).toHaveLength(2);
    for (const b of banners) {
      // From 1280 up the tile is there, as in Figma; below that there is no room for it.
      if (width >= 1280 && !b.backdrop) expect(b.tile, `tile at ${width}`).not.toBeNull();
      if (b.tile !== null) expect(b.textRight, `text at ${width}`).toBeLessThanOrEqual(b.tile);
    }
  }
});

// Issue 972: below 1280 the 335 px slide photo covered the title and buttons. The photo shrinks
// there; from 1280 it stays 335. Phone (112) and tablet (200) stay as they are.
test("hero photo stays clear of the title, text and buttons", async ({ page, isMobile }) => {
  test.skip(!mock || isMobile, "desktop hero");
  const overlap = () =>
    page
      .locator("main > section")
      .first()
      .evaluate((section) => {
        const head = [...section.querySelectorAll("h1, h2")].find(
          (el) => el.getBoundingClientRect().width > 0,
        );
        const root = head?.parentElement;
        if (!root || !head) return { photo: 0, overlaps: ["no slide"] };
        // The product photo tile; a banner photo behind the text (issue 848) is not one.
        const photo = [...root.querySelectorAll("[aria-hidden='true']:not([data-backdrop])")].find(
          (el) => el.querySelector("img"),
        );
        const photoBox = photo?.getBoundingClientRect();
        if (!photoBox || photoBox.width === 0) return { photo: 0, overlaps: [] };
        const overlaps: string[] = [];
        const hit = (box: DOMRect, name: string) => {
          if (box.width <= 0 || box.height <= 0) return;
          const across =
            photoBox.left < box.right - 0.5 &&
            photoBox.right > box.left + 0.5 &&
            photoBox.top < box.bottom - 0.5 &&
            photoBox.bottom > box.top + 0.5;
          if (across) overlaps.push(name);
        };
        hit(head.getBoundingClientRect(), "title");
        for (const el of root.querySelectorAll(":scope > p")) {
          if (el.querySelector("a")) {
            for (const link of el.querySelectorAll("a")) {
              hit(link.getBoundingClientRect(), (link.textContent ?? "").trim());
            }
            continue;
          }
          const range = document.createRange();
          range.selectNodeContents(el);
          for (const rect of range.getClientRects()) hit(rect, (el.textContent ?? "").trim());
        }
        return { photo: Math.round(photoBox.width), overlaps };
      });

  for (const path of ["/", "/bn"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    const tabs = page.locator("main > section").first().getByRole("tab");
    const count = await tabs.count();
    expect(count).toBeGreaterThan(0);
    for (const width of [1024, 1100, 1180, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (let i = 0; i < count; i++) {
        await tabs.nth(i).click();
        const hit = await overlap();
        expect(hit.overlaps, `${path} ${width} slide ${i}`).toEqual([]);
        if (hit.photo)
          expect(hit.photo, `${path} ${width} slide ${i}`).toBe(width >= 1280 ? 335 : 160);
      }
    }
    // Phone and tablet sizes are unchanged. A first slide on the IP camera category has a photo
    // (the mock's cameras have photos); a slide on a category the mock lacks has none to size.
    for (const [width, size] of [
      [390, 112],
      [834, 200],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      const hit = await overlap();
      if (ipCameraHome() || hit.photo) expect(hit.photo, `${path} ${width}`).toBe(size);
      expect(hit.overlaps, `${path} ${width}`).toEqual([]);
    }
  }
});

test("category tiles link to category URLs", async ({ page }) => {
  test.skip(!mock, "needs categories");
  await page.goto("/bn");
  const tiles = page.getByRole("region", { name: "ক্যাটাগরি অনুযায়ী কিনুন" }).getByRole("link");
  await expect(tiles.first()).toHaveAttribute("href", /^\/bn\/[a-z0-9-]+(\/[a-z0-9-]+)?$/);
});

test("featured: indexable only, in stock first, out-of-stock without discount badge", async ({
  page,
}) => {
  test.skip(!mock, "needs products");
  await page.goto("/");
  // The first tab's panel (the other tabs' panels are hidden).
  const grid = page
    .getByRole("region", { name: "Featured Products" })
    .getByRole("tabpanel")
    .getByTestId("product-grid");
  const states = await grid
    .locator(":scope > li")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-stock")));
  expect(states.length).toBeGreaterThan(0);
  const firstOut = states.indexOf("out_of_stock");
  if (firstOut >= 0) expect(states.slice(firstOut).every((s) => s === "out_of_stock")).toBe(true);
  // Admin-flagged products (mock: 6 and 30) come first; 10 cards, two desktop rows (issue 881).
  expect(states).toHaveLength(10);
  await expect(grid.locator(":scope > li").first()).toContainText(/IPC2106|NVR4130/);
  // Mock: products with needs_photo are also seo_noindex, so none shows the placeholder here.
  await expect(grid.getByText("Photo coming soon")).toHaveCount(0);
  await expect(grid.locator('li[data-stock="out_of_stock"]').getByText(/^-\d+%$/)).toHaveCount(0);
});

test("product tabs: first tab server-rendered, tabs switch by click and arrow keys (issue 143)", async ({
  page,
  request,
  isMobile,
}) => {
  test.skip(!mock, "needs products");
  test.skip(isMobile, "phones show four featured cards without tabs (TM-01, issue 893)");
  // Without JavaScript: the tab list and the first panel's cards are in the HTML.
  const html = await (await request.get("/")).text();
  expect(html).toMatch(/role="tab"[^>]*aria-selected="true"/);
  expect(html).toContain('data-testid="product-grid"');

  await page.goto("/");
  const region = page.getByRole("region", { name: "Featured Products" });
  const tabs = region.getByRole("tab");
  // Figma 198:217 (issue 881): "All", then the first five categories of the category strip that
  // have products (the mock's fifth is the sub-category of its one cable).
  await expect(tabs).toHaveText([
    "All",
    "CCTV Camera",
    "IP Camera",
    "Recorder (NVR / DVR)",
    "NVR",
    "Cable & Connectors",
  ]);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  // The client's own subtitle (client.json `home.featuredSubtitle`), else the shared one.
  await expect(
    region.getByText(clientHome().featuredSubtitle?.en ?? "Hand-picked by our experts", {
      exact: true,
    }),
  ).toBeVisible();
  // A category tab: its products, and a link to the whole category.
  await tabs.first().click();
  await page.keyboard.press("ArrowRight");
  await expect(region.getByRole("tab", { name: "CCTV Camera" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(region.getByRole("tabpanel").getByRole("article").first()).toContainText(
    "IP Camera",
  );
  await expect(
    region.getByRole("tabpanel").getByRole("link", { name: "View all in CCTV Camera" }),
  ).toHaveAttribute("href", "/cctv-camera");
});

// Figma 198:230: five 232 px columns under the heading, whatever the tab. A tab with few products
// (the mock's cable tab has one, with a short title) shows fewer cards in the same columns: the
// grid never shrinks to its cards' text and moves to the centre.
test("product tabs: the grid keeps its left edge, width and columns on every tab", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock || isMobile, "desktop and tablet tabs");
  for (const path of ["/", "/bn"]) {
    for (const width of [1440, 1024, 834]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      const region = page.locator("section[aria-labelledby=home-featured]");
      const heading = await region.getByRole("heading", { level: 2 }).boundingBox();
      const tabs = region.getByRole("tab");
      const grids: { left: number; width: number; card: number; cards: number }[] = [];
      for (let i = 0; i < (await tabs.count()); i++) {
        await tabs.nth(i).click();
        await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
        grids.push(
          await region
            .getByTestId("product-grid")
            .filter({ visible: true })
            .evaluate((grid) => {
              const box = grid.getBoundingClientRect();
              return {
                left: box.left,
                width: box.width,
                card: grid.firstElementChild!.getBoundingClientRect().width,
                cards: grid.childElementCount,
              };
            }),
        );
      }
      // The short tab is among them: otherwise this proves nothing.
      expect(Math.min(...grids.map((g) => g.cards)), `${path} at ${width}`).toBe(1);
      for (const g of grids) {
        expect(g.left, `left edge, ${path} at ${width}`).toBeCloseTo(heading!.x, 0);
        expect(g.left, `left edge, ${path} at ${width}`).toBeCloseTo(grids[0]!.left, 1);
        expect(g.width, `grid width, ${path} at ${width}`).toBeCloseTo(grids[0]!.width, 1);
        expect(g.card, `card width, ${path} at ${width}`).toBeCloseTo(grids[0]!.card, 1);
      }
    }
  }
});

// Figma 198:231 and S-01 235:9416: price, stock line and action at the same height in every card
// of a row. Every card has a button (issue 1015: Notify me out of stock, a call link on call for
// price); a card without a stock line keeps the place empty instead of letting the price drop.
test("product cards: price, stock line and action line up across each row", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock || isMobile, "the phone card has no stock line for in-stock products");
  for (const path of ["/", "/bn"]) {
    for (const width of [1440, 1024, 834]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      const region = page.locator("section[aria-labelledby=home-featured]");
      const tabs = region.getByRole("tab");
      for (let i = 0; i < (await tabs.count()); i++) {
        await tabs.nth(i).click();
        await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
        const cards = await region
          .getByTestId("product-grid")
          .filter({ visible: true })
          .getByRole("article")
          .evaluateAll((els) =>
            els.map((card) => {
              const top = card.getBoundingClientRect().top;
              const y = (e: Element | null | undefined) =>
                e ? Math.round(e.getBoundingClientRect().top - top) : null;
              const action = card.querySelector(":scope > div:last-child :is(button, a)");
              return {
                row: Math.round(top),
                // The price block is the last element before the action's place.
                price: y(card.querySelector(":scope > div:nth-last-child(2)")),
                stock: y(card.querySelector("span[data-stock]")),
                action: y(action),
              };
            }),
          );
        expect(
          cards.every((c) => c.action !== null),
          `${path} at ${width}, tab ${i}`,
        ).toBe(true);
        for (const row of new Set(cards.map((c) => c.row))) {
          const inRow = cards.filter((c) => c.row === row);
          for (const key of ["price", "stock", "action"] as const) {
            const tops = new Set(inRow.map((c) => c[key]).filter((v) => v !== null));
            expect(tops.size, `${key} tops ${[...tops]}, ${path} at ${width}, tab ${i}`).toBe(
              inRow.some((c) => c[key] !== null) ? 1 : 0,
            );
          }
        }
      }
    }
  }
});

test("trust strip: the store's service highlights, in Bangla on /bn (issue 140)", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "not on the phone home (TM-01, issue 893)");
  await page.goto("/");
  const strip = page.getByRole("region", { name: "Our service" });
  await expect(strip.getByRole("listitem").first()).toBeVisible();
  const installs = clientInstalls();
  // Installation and the site survey are claims only for a client that installs.
  if (installs) await expect(strip.getByText("Installation", { exact: true })).toBeVisible();
  else {
    await expect(strip.getByText("Installation", { exact: true })).toHaveCount(0);
    await expect(strip.getByText("Free site survey", { exact: true })).toHaveCount(0);
  }
  if (mock) {
    // Figma 198:91 (issue 880): five items; free delivery from the shop's threshold (৳5,000 in
    // the mock, issue 964). A shop without one gets the plain delivery claim (unit-tested).
    // Without installation, that claim and the site survey are left out.
    const items = [
      "Free DeliveryOn orders over ৳5,000",
      "Genuine ProductsOfficial brand warranty",
      ...(installs ? ["InstallationBy trained technicians"] : []),
      "7-Day ReplacementHassle-free returns",
      ...(installs ? ["Free site surveyDhaka city & nearby"] : []),
    ];
    await expect(strip.getByRole("listitem")).toHaveText(items);
  }
  await page.goto("/bn");
  const bnInstall = page.getByRole("region", { name: "আমাদের সেবা" }).getByText("ইনস্টলেশন");
  if (installs) await expect(bnInstall).toBeVisible();
  else await expect(bnInstall).toHaveCount(0);
});

test("promo banners (issue 882): 180 high, one-line button, 140 px photo circle", async ({
  page,
  request,
  isMobile,
}) => {
  test.skip(!mock, "needs categories");
  test.skip(isMobile, "not on the phone home (TM-01, issue 893)");
  // One banner per `home.promoBanners` entry of client.json whose category the catalogue has.
  const configured = await inCatalogue(request, clientHome().promoBanners);
  expect(configured.length).toBeGreaterThan(0);
  await page.goto("/");
  const banners = page.getByRole("region", { name: "Popular picks" }).getByRole("listitem");
  await expect(banners).toHaveCount(configured.length);
  for (const b of await banners.all()) {
    expect((await b.boundingBox())?.height).toBe(180);
    // HO-14: the button label stays on one line (36 high).
    expect((await b.getByRole("link").boundingBox())?.height).toBe(36);
    const circle = (await b.locator("span[aria-hidden]").boundingBox())?.width;
    expect(circle).toBe(140);
  }
});

test("promo banners link to categories that exist (issue 140)", async ({
  page,
  request,
  isMobile,
}) => {
  test.skip(!mock, "needs categories");
  test.skip(isMobile, "not on the phone home (TM-01, issue 893)");
  for (const prefix of ["", "/bn"]) {
    await page.goto(prefix || "/");
    const links = page
      .getByRole("region", { name: prefix ? "জনপ্রিয় পণ্য" : "Popular picks" })
      .getByRole("link");
    const hrefs = await links.evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(href.startsWith(`${prefix}/`)).toBe(true);
      expect((await request.get(href)).status()).toBe(200);
    }
  }
});

test("info pages end their title with the same shop name as every other page (issue 800)", async ({
  page,
}) => {
  await page.goto("/search?q=camera");
  await expect(page).toHaveTitle(/ \| \S/);
  const name = (await page.title()).split(" | ").at(-1)!;
  for (const [path, start] of [
    ["/about", "About us"],
    ["/terms", "Terms and conditions"],
    ["/bn/about", "আমাদের সম্পর্কে"],
  ] as const) {
    await page.goto(path);
    await expect(page).toHaveTitle(`${start} | ${name}`);
  }
});

test("phone home (TM-01, issue 893): four featured cards, no chips, trust strip or promos", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock || !isMobile, "phone layout with products");
  await page.goto("/");
  const featured = page.getByRole("region", { name: "Featured Products" });
  await expect(featured.getByRole("tablist")).toBeHidden();
  const cards = featured.getByTestId("product-grid").first().locator(":scope > li");
  await expect(cards.filter({ visible: true })).toHaveCount(4);
  await expect(page.getByRole("region", { name: "Popular picks" })).toBeHidden();
});

test("home static sections (issue 883): guided shopping, top brands, showroom, about + FAQ, WhatsApp (EN and /bn)", async ({
  page,
  request,
}) => {
  test.skip(!mock, "needs catalogue and business settings (E2E_MOCK=1)");
  for (const [prefix, labels] of [
    [
      "",
      {
        place: "Shop by place",
        need: "Shop by need",
        brands: "Top Brands",
        showroom: "Visit our showroom",
        faq: "Frequently asked questions",
        whatsapp: "Chat with us on WhatsApp",
      },
    ],
    [
      "/bn",
      {
        place: "জায়গা অনুযায়ী কিনুন",
        need: "প্রয়োজন অনুযায়ী কিনুন",
        brands: "শীর্ষ ব্র্যান্ড",
        showroom: "আমাদের শোরুমে আসুন",
        faq: "সাধারণ জিজ্ঞাসা",
        whatsapp: "হোয়াটসঅ্যাপে যোগাযোগ করুন",
      },
    ],
  ] as const) {
    await page.goto(prefix || "/");

    // Shop by place is not in this client's config (no place landing pages yet): no row.
    // Shop by need: one tile per `home.shopByNeed` entry of client.json (the mock has every
    // category the clients name there); a client without the list has no row.
    const need = page.getByRole("region", { name: labels.need });
    await expect(need.getByRole("listitem")).toHaveCount(clientHome().shopByNeed?.length ?? 0);
    await expect(page.getByRole("region", { name: labels.place })).toHaveCount(0);

    // Top Brands: active brands with products, every link resolves to 200.
    const brands = page.getByRole("region", { name: labels.brands });
    await expect(brands.getByRole("listitem")).toHaveCount(5);
    const brandHref = await brands.getByRole("link").first().getAttribute("href");
    expect(brandHref).toMatch(new RegExp(`^${prefix}/brand/[a-z0-9-]+$`));
    expect((await request.get(brandHref!)).status()).toBe(200);

    // Visit our showroom: business details from settings (no fake ratings).
    const showroom = page.getByRole("region", { name: labels.showroom });
    await expect(showroom).toContainText("01700-000000");
    await expect(showroom.getByRole("article")).toHaveCount(3);

    // About + FAQ: 4-question accordion that opens on click.
    const faqHeading = page.getByRole("heading", { name: labels.faq });
    await expect(faqHeading).toBeVisible();
    const faqBlock = faqHeading.locator("xpath=ancestor::section[1]");
    const questions = faqBlock.locator("details");
    await expect(questions).toHaveCount(4);
    await expect(questions.first()).not.toHaveAttribute("open", "");
    await questions.first().locator("summary").click();
    await expect(questions.first()).toHaveAttribute("open", "");

    // WhatsApp float from settings.
    const wa = page.getByRole("link", { name: labels.whatsapp });
    await expect(wa).toBeVisible();
    // wa.me with the page language's greeting, encoded (issue 135).
    const waHref = new URL((await wa.getAttribute("href"))!);
    expect(`${waHref.origin}${waHref.pathname}`).toBe("https://wa.me/8801700000000");
    expect(waHref.searchParams.get("text")).toBe(
      prefix ? "হ্যালো, আমার একটি প্রশ্ন আছে।" : "Hello, I have a question.",
    );

    // No horizontal overflow.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  }
});
