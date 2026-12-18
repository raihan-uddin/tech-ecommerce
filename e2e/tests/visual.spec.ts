import { expect, test, type Page } from "@playwright/test";
import { palettes, publishTheme } from "./helpers.ts";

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

const PAGES = [
  ["home", "/"],
  ["category", "/cctv-camera/ip-camera"],
  ["product", "/hikvision-ipc2102-4mp"],
  ["cart", "/cart"],
  ["login", "/account/login"],
] as const;

// A fixed time for what the browser computes (open now, countdowns): a Wednesday, 11:00 in Dhaka.
const NOW = new Date("2026-12-16T05:00:00Z");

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
        for (const [name, path] of PAGES) {
          await page.goto(path);
          await expect(page.locator("html")).toHaveAttribute("data-theme", palette);
          await settle(page);
          // Soft: one changed page still checks (and on a first run, writes) the others.
          await expect.soft(page, `${name} ${palette} ${device}`).toHaveScreenshot(
            `${name}-${palette}-${device}.png`,
            // Server-rendered relative dates ("Prices updated today") change with the day.
            { mask: [page.getByText(/^Prices updated /)] },
          );
        }
      });
    }
  });
}

test.afterAll(async ({ request }) => {
  await publishTheme(request, null);
});
