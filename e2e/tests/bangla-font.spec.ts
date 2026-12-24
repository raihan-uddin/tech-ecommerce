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
  test(`${name}: nothing moves when the Bangla font arrives`, async ({ page }) => {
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
    const loaded = (family: string) =>
      page.evaluate(
        (f) =>
          [...document.fonts].filter(
            (face) => face.family.replace(/["']/g, "") === f && face.status === "loaded",
          ).length,
        family,
      );

    await page.goto(path!, { waitUntil: "domcontentloaded" });
    await expect.poll(() => loaded("Hind Siliguri Fallback")).toBeGreaterThan(1);
    await page.waitForLoadState("load");
    await expect.poll(() => late).toBeGreaterThan(1);
    expect(await loaded("Hind Siliguri")).toBe(0);
    // Two frames: what moved until here is not the font's doing.
    const settle = () =>
      page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
    await settle();
    await page.evaluate(() => void ((window as unknown as Moved).moved = 0));

    arrive();
    await expect.poll(() => loaded("Hind Siliguri")).toBeGreaterThan(1);
    await page.evaluate(() => document.fonts.ready);
    await settle();
    expect(await page.evaluate(() => (window as unknown as Moved).moved)).toBeLessThan(0.005);
  });
}
