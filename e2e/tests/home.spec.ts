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

// Figma 198:42: equal-width columns fill the card, so no part of it is left empty and the tiles
// are evenly spaced, whatever the number of categories and the screen width. Only top-level
// categories are tiles (a sub-category never shows here).
test("category strip: equal columns fill the card, top-level categories only", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock || isMobile, "desktop strip");
  for (const [path, region] of [
    ["/", "Shop by category"],
    ["/bn", "ক্যাটাগরি অনুযায়ী কিনুন"],
  ] as const)
    for (const width of [1728, 1440, 1280, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      const list = page.getByRole("region", { name: region }).getByRole("list");
      const m = await list.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const items = [...el.children].map((e) => e.getBoundingClientRect());
        const inner =
          box.right -
          parseFloat(style.borderRightWidth) -
          parseFloat(style.paddingRight) -
          (box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft));
        return {
          widths: items.map((b) => Math.round(b.width)),
          rows: new Set(items.map((b) => Math.round(b.top))).size,
          // The first row reaches both edges of the card's inner area.
          firstRowSpan:
            Math.max(...items.filter((b) => b.top === items[0]!.top).map((b) => b.right)) -
            items[0]!.left,
          inner,
          labelLines: [...el.querySelectorAll("a > span:last-child")].map((e) =>
            Math.round(
              e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight),
            ),
          ),
          scroll: document.documentElement.scrollWidth - innerWidth,
        };
      });
      expect(new Set(m.widths).size, `equal widths at ${width}`).toBe(1);
      expect(m.rows, `rows at ${width}`).toBeLessThanOrEqual(2);
      expect(m.firstRowSpan, `spread at ${width}`).toBeGreaterThan(m.inner - 2);
      for (const lines of m.labelLines) expect(lines, `label lines at ${width}`).toBe(1);
      expect(m.scroll, `sideways scroll at ${width}`).toBe(0);
      // A slow connection shows the first tiles before the rest arrives: they already have their
      // final width, so nothing jumps (hero-rules.spec.ts saw it as a layout shift).
      const early = await list.evaluate((el) => {
        while (el.children.length > 3) el.lastElementChild!.remove();
        return [...el.children].map((e) => Math.round(e.getBoundingClientRect().width));
      });
      for (const w of early)
        expect(Math.abs(w - m.widths[0]!), `early tile at ${width}`).toBeLessThanOrEqual(1);
    }
});

test("category strip: the top-level categories in rank order, no sub-category", async ({
  page,
}) => {
  test.skip(!mock, "needs categories");
  await page.goto("/");
  const names = await page
    .getByRole("region", { name: "Shop by category" })
    .getByRole("listitem")
    .allInnerTexts();
  expect(names.map((n) => n.trim())).toEqual([
    "CCTV Camera",
    "Recorder (NVR / DVR)",
    "Network",
    "Storage",
    "Power",
    "Access & Intercom",
    "Display & Media",
    "Office & Computer",
    "Accessories",
  ]);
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
  // Only the first tab's cards are in the page (issue 1449): the others load when wanted. Without
  // JavaScript each category tab is a "View all" link away.
  const section = html.slice(html.indexOf('aria-labelledby="home-featured"'));
  const featuredHtml = section.slice(0, section.indexOf("</section>"));
  expect(featuredHtml.match(/<article/g)).toHaveLength(10);
  expect(featuredHtml).toMatch(/<noscript>[\s\S]*View all in CCTV Camera[\s\S]*<\/noscript>/);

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

// Issue 1449: a category tab's cards are fetched when a shopper points at the tab, so they are
// ready when it opens; a failed load says so and Retry loads it.
test("product tabs: a category tab loads on intent; a failed load offers Retry", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock || isMobile, "phones show no tabs");
  await page.goto("/");
  const region = page.getByRole("region", { name: "Featured Products" });
  // Loads fail until the shopper has seen the message.
  let fail = true;
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (fail && req.method() === "POST" && req.headers()["next-action"]) return route.abort();
    return route.fallback();
  });
  const tab = region.getByRole("tab", { name: "IP Camera" });
  // Pointing at the tab loads it (that tab only, issue 1449 review).
  await tab.hover();
  await tab.click();
  const panel = region.getByRole("tabpanel");
  await expect(panel.getByRole("alert")).toHaveText("These products could not be loaded.");
  // A way forward even then: the category's own page.
  await expect(panel.getByRole("link", { name: "View all in IP Camera" })).toHaveAttribute(
    "href",
    "/cctv-camera/ip-camera",
  );
  // Each call asks for one tab only.
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) asked.push(r.postData() ?? "");
  });
  fail = false;
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel.getByRole("article").first()).toBeVisible();
  await expect(panel.locator("[aria-busy=true]")).toHaveCount(0);
  await expect(panel.getByRole("link", { name: "View all in IP Camera" })).toBeVisible();
  // Another tab: loaded when opened.
  await region.getByRole("tab", { name: "NVR", exact: true }).click();
  await expect(panel.getByRole("article").first()).toBeVisible();
  expect(asked.length).toBeGreaterThan(0);
  // The body is the bound locale, then the ids: one id each time.
  for (const body of asked) expect(JSON.parse(body).at(-1)).toHaveLength(1);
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
    // Figma 198:91 (issue 880) without its "7-Day Replacement" (returns are parked, issue 1281):
    // four items, even with the return policy the mock has; free delivery from the shop's threshold (৳5,000 in
    // the mock, issue 964). A shop without one gets the plain delivery claim (unit-tested).
    // Without installation, that claim and the site survey are left out.
    const items = [
      "Free DeliveryOn orders over ৳5,000",
      "Genuine ProductsOfficial brand warranty",
      ...(installs ? ["InstallationBy trained technicians"] : []),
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
        except: "Every day except Friday",
        directions: "Get directions",
        callNow: "Call now",
        whatsappCta: "Chat on WhatsApp",
      },
    ],
    [
      "/bn",
      {
        place: "জায়গা অনুযায়ী কিনুন",
        need: "প্রয়োজন অনুযায়ী কিনুন",
        brands: "সেরা ব্র্যান্ড",
        showroom: "আমাদের শোরুমে আসুন",
        faq: "সাধারণ জিজ্ঞাসা",
        whatsapp: "হোয়াটসঅ্যাপে যোগাযোগ করুন",
        except: "শুক্রবার ছাড়া প্রতিদিন",
        directions: "ম্যাপে দেখুন",
        callNow: "এখনই কল করুন",
        whatsappCta: "হোয়াটসঅ্যাপে চ্যাট করুন",
      },
    ],
  ] as const) {
    await page.goto(prefix || "/");

    // Shop by place: with the package builder off (the default) and no place tiles in the
    // client's config, no row (issue 848; the builder-on tiles are in package-builder.spec.ts).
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
    // One wide banner (owner, 15 Dec): address panel with "Get directions" (no drawn map, no
    // iframe), then the hours and the team.
    await expect(showroom).toContainText("1207");
    await expect(showroom.locator("iframe")).toHaveCount(0);
    await expect(showroom.getByRole("link", { name: labels.directions })).toHaveAttribute(
      "href",
      "https://maps.example.com/sample",
    );
    // Hours: equal days joined, 12-hour times, and the badge (computed in the browser).
    await expect(showroom).toContainText("10:00 AM – 8:00 PM");
    await expect(showroom.getByTestId("open-now")).toBeVisible();
    // One day differs (Friday closed): "every day except Friday", then Friday's own line.
    await expect(showroom).toContainText(labels.except);
    await expect(showroom.getByTestId("today-line")).toBeVisible();
    // Contact: Call now (tel:) and WhatsApp (wa.me).
    await expect(showroom.getByRole("link", { name: labels.callNow })).toHaveAttribute(
      "href",
      "tel:01700000000",
    );
    await expect(showroom.getByRole("link", { name: labels.whatsappCta })).toHaveAttribute(
      "href",
      /^https:\/\/wa\.me\/8801700000000/,
    );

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
