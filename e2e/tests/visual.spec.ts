import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage, palettes, publishTheme } from "./helpers.ts";

// Per-palette screenshot baselines (issue 364): the key pages in every palette of the client,
// desktop and phone, compared with the baselines in visual-baselines/<platform>/. A palette, token
// or shell change that moves a pixel fails here. Publishing a palette changes the whole shop, so
// this file runs alone after every other test (the "visual" project in playwright.config.ts).
// CI runs it only when the storefront, UI, tokens or client files change (E2E_VISUAL=1).
// How to update the baselines: e2e/README.md "Screenshot baselines".
test.skip(
  process.env.E2E_VISUAL !== "1" || !process.env.E2E_MOCK || !process.env.REVALIDATE_SECRET,
  "needs E2E_VISUAL=1, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });
// One test per palette: an add to cart, then five pages each settled and compared.
test.setTimeout(120_000);

const PAGES = [
  ["home", "/"],
  ["category", "/cctv-camera/ip-camera"],
  ["product", "/hikvision-ipc2102-4mp"],
  ["cart", "/cart"],
  ["login", "/account/login"],
] as const;

// A fixed time for what the browser computes (open now, countdowns): a Wednesday, 11:00 in Dhaka.
const NOW = new Date("2026-12-16T05:00:00Z");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
/** A flash deal ending two hours after the server's now (the mock's test hook). */
const DEAL = { ends_in: 7200, products: [{ id: "prod_1" }, { id: "prod_2" }] };
/**
 * The deal's hours are not capped at 24 and count from the server's real clock while the
 * browser's is fixed (NOW), so the hours grow day by day (2 digits, then 3) and the countdown
 * widens. Room for 3 digits in every number keeps its size the same; the clocks stay masked.
 */
const COUNTDOWN_BOX = `[data-testid="flash-countdown"] .tabular-nums {
  display: inline-block; min-width: 3ch; text-align: center; }`;

/** Loaded and still: web fonts in, the images in view decoded, nothing moving. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.images]
          .filter((i) => {
            // In the viewport on both axes (a gallery's later slides are lazy and never load).
            const r = i.getBoundingClientRect();
            return (
              r.width > 0 &&
              r.bottom > 0 &&
              r.right > 0 &&
              r.top < window.innerHeight &&
              r.left < window.innerWidth
            );
          })
          .every((i) => i.complete),
      ),
    )
    .toBe(true);
}

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};

for (const [device, options] of Object.entries(VIEWPORTS)) {
  test.describe(device, () => {
    // Scale 1 keeps the files small; reduced motion holds the hero carousel still.
    test.use({ ...options, deviceScaleFactor: 1, reducedMotion: "reduce" });

    for (const palette of palettes()) {
      test(palette, async ({ page, request }) => {
        // The client's first palette is its default: nothing published.
        await publishTheme(
          request,
          palette === palettes()[0]
            ? null
            : { palette, hero: "a", flags: { installation: true, shopper_dark_mode: false } },
        );
        await page.clock.setFixedTime(NOW);
        // Link prefetches (the other language's page) draw nothing and can be slow to answer
        // while the shop re-renders after a publish: they would only hold up "network idle".
        await page.route("**/*", (route) =>
          route.request().headers()["next-router-prefetch"] ? route.abort() : route.fallback(),
        );
        // A product in the cart, so the cart page shows its checkout button (accent colour).
        await addFromProductPage(page, "/hikvision-ipc2102-4mp", device === "mobile");
        for (const [name, path] of PAGES) {
          await page.goto(path);
          await expect(page.locator("html")).toHaveAttribute("data-theme", palette);
          await settle(page);
          // Each shot holds colours every palette sets differently (issue 1445): the category
          // from its first cards (prices and buttons), sign-in as a whole page (its footer).
          if (name === "category") {
            await page.getByTestId("product-grid").evaluate((el) => el.scrollIntoView());
            await settle(page);
          }
          // Soft: one changed page still checks (and on a first run, writes) the others.
          await expect
            .soft(page, `${name} ${palette} ${device}`)
            .toHaveScreenshot(`${name}-${palette}-${device}.png`, {
              fullPage: name === "login",
              mask: [
                // Server-rendered relative dates ("Prices updated today") change with the day.
                page.getByText(/^Prices updated /),
                // Drawn from the server's clock (the browser's is fixed, the server's is not).
                page.getByTestId("price-history"),
              ],
            });
        }
      });
    }

    // Home layouts B (Editorial) and C (Deals-first) (issue 362) in the default palette. C shows
    // its sale bar and deal section only while an offer runs, so a flash deal is live for it.
    for (const layout of ["b", "c"] as const) {
      test(`home layout ${layout}`, async ({ page, request }) => {
        const palette = palettes()[0]!;
        if (layout === "c") await request.post(`${MOCK}/__mock/flash-deal`, { data: DEAL });
        try {
          await publishTheme(
            request,
            {
              palette,
              hero: "a",
              home_layout: layout,
              flags: { installation: true, shopper_dark_mode: false },
            },
            ["theme", "settings", "listing"],
          );
          await page.clock.setFixedTime(NOW);
          await page.route("**/*", (route) =>
            route.request().headers()["next-router-prefetch"] ? route.abort() : route.fallback(),
          );
          await page.goto("/");
          await expect(
            page.getByTestId(layout === "b" ? "category-tiles" : "sale-bar"),
          ).toBeVisible();
          if (layout === "c") await page.addStyleTag({ content: COUNTDOWN_BOX });
          await settle(page);
          await expect
            .soft(page, `home layout ${layout} ${palette} ${device}`)
            .toHaveScreenshot(`home-layout-${layout}-${palette}-${device}.png`, {
              // The deal's time left counts from the server's clock (the browser's is fixed), so
              // its digits change from run to run (see COUNTDOWN_BOX).
              mask: [page.getByTestId("sale-bar-clock"), page.getByTestId("flash-countdown")],
            });
        } finally {
          if (layout === "c") {
            await request.post(`${MOCK}/__mock/flash-deal`, {});
            await publishTheme(request, null, ["theme", "settings", "listing"]);
          }
        }
      });
    }
  });
}

test.afterAll(async ({ request }) => {
  await publishTheme(request, null);
});
