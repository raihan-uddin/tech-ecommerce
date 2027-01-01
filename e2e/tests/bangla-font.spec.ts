import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";

// The page does not move when the Bangla font arrives (issue 2015): until then the device's own
// Noto Sans Bengali is shown, scaled to the same width and height (packages/tokens/src/fonts.ts).
// The test brings that font along, as not every machine has it.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const require = createRequire(import.meta.url);
const noto = (weight: 400 | 700) =>
  readFileSync(
    require.resolve(
      `@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-${weight}-normal.woff2`,
    ),
  ).toString("base64");

type Moved = Window & { moved: number };

for (const [name, path] of [
  ["home", "/bn"],
  ["category", "/bn/cctv-camera/ip-camera"],
  ["product", "/bn/hikvision-ipc2102-4mp"],
]) {
  test(`${name}: nothing moves when the Bangla font arrives`, async ({ page, isMobile }) => {
    await page.route("**/*.css*", async (route) => {
      const response = await route.fetch();
      const css = (await response.text()).replace(
        /local\(["']?Noto Sans Bengali (Regular|Bold)["']?\)/g,
        (_, face) => `url(data:font/woff2;base64,${noto(face === "Bold" ? 700 : 400)})`,
      );
      await route.fulfill({ response, body: css });
    });
    let late = 0;
    let arrive!: () => void;
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    await page.route(/hind-siliguri[^/]*\.woff2/, async (route) => {
      late++;
      await arrived;
      await route.continue();
    });
    await page.addInitScript(() => {
      const w = window as unknown as Moved;
      w.moved = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.moved += (e as unknown as { value: number }).value;
      }).observe({ type: "layout-shift", buffered: true });
    });
    /** How many faces of the family have this status. */
    const faces = (family: string, status: FontFaceLoadStatus) =>
      page.evaluate(
        ([f, s]) =>
          [...document.fonts].filter(
            (face) => face.family.replace(/["']/g, "") === f && face.status === s,
          ).length,
        [family, status],
      );
    /** What moved during half a second. */
    const moved = () =>
      page.evaluate(async () => {
        const w = window as unknown as Moved;
        w.moved = 0;
        await new Promise((done) => setTimeout(done, 500));
        return w.moved;
      });

    // Not "load": the preloaded font (lib/font-preload.tsx) holds that event back.
    await page.goto(path!, { waitUntil: "domcontentloaded" });
    await expect.poll(() => faces("Hind Siliguri Fallback", "loaded")).toBeGreaterThan(1);
    await expect.poll(() => late).toBeGreaterThan(1);
    // What moves before the font is here is not the font's doing: wait until the page is still.
    await expect.poll(moved).toBe(0);
    expect(await faces("Hind Siliguri", "loaded")).toBe(0);

    arrive();
    await expect.poll(() => faces("Hind Siliguri", "loaded")).toBeGreaterThan(1);
    await expect.poll(() => faces("Hind Siliguri", "loading")).toBe(0);
    await page.evaluate(() => new Promise((done) => setTimeout(done, 500)));
    // The wanted limit is 0.005. Without the scaling, home moves 0.0023 and category 0.0037 on
    // desktop (with it at most 0.0007), so there the limit is tighter to notice lost scaling.
    // On phones only the product page notices it (0.018): the other two move 0 without the scaling
    // (with it up to 0.003 and 0).
    const limit = name === "product" || isMobile ? 0.005 : 0.0015;
    expect(await page.evaluate(() => (window as unknown as Moved).moved)).toBeLessThan(limit);
  });
}
