import { expect, test, type Locator, type Page } from "@playwright/test";

// Keyboard focus on dark surfaces (issue 1494): in the footer and the docked compare tray the ring
// is the inverse token, at least 3:1 against the dark surface (WCAG 2.2 1.4.11 / 2.4.13). The
// light-surface ring stays as it was.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const LISTING = "/cctv-camera/ip-camera";

/** Contrast of the element's focus outline against a background colour, both computed. */
async function ringContrast(control: Locator, surface: Locator) {
  // A key press first, so the programmatic focus that follows matches :focus-visible.
  await control.page().keyboard.press("Shift");
  await control.focus();
  const outline = await control.evaluate((el) => {
    const s = getComputedStyle(el);
    return { color: s.outlineColor, style: s.outlineStyle, width: s.outlineWidth };
  });
  const bg = await surface.evaluate((el) => getComputedStyle(el).backgroundColor);
  const ratio = await control.page().evaluate(
    ([a, b]) => {
      const lum = (c: string) => {
        const [r, g, bl] = c
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number) as [number, number, number];
        const ch = (v: number) => {
          const x = v / 255;
          return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl);
      };
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    },
    [outline.color, bg] as const,
  );
  return { ...outline, bg, ratio };
}

async function expectVisibleRing(control: Locator, surface: Locator) {
  const r = await ringContrast(control, surface);
  expect(r.style, "outline style").toBe("solid");
  expect(r.width, "outline width").toBe("2px");
  expect(r.ratio, `ring ${r.color} on ${r.bg}`).toBeGreaterThanOrEqual(3);
}

async function seedTray(page: Page) {
  await page.goto(LISTING);
  await page.evaluate(() =>
    localStorage.setItem("tn_compare", JSON.stringify(["prod_1", "prod_2"])),
  );
  await page.reload();
}

test("compare tray: Clear, Compare Now and a chip's remove button have a visible ring", async ({
  page,
}) => {
  await seedTray(page);
  const tray = page.getByTestId("compare-tray");
  await expect(tray).toBeVisible();
  await expectVisibleRing(tray.getByRole("button", { name: "Clear" }), tray);
  await expectVisibleRing(page.getByTestId("compare-now"), tray);
  await expectVisibleRing(
    tray.getByRole("button", { name: /^Remove .+ from comparison$/ }).first(),
    tray,
  );
});

test("footer: a link has a visible ring", async ({ page }) => {
  await page.goto("/");
  const footer = page.locator("footer").last();
  await expectVisibleRing(footer.locator("nav a, ul a").first(), footer);
});

test("light surfaces keep the brand ring", async ({ page }) => {
  await page.goto(LISTING);
  const footerRing = await page
    .locator("footer")
    .last()
    .evaluate((el) => getComputedStyle(el).getPropertyValue("--tn-focus-ring").trim());
  const pageRing = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--tn-focus-ring").trim(),
  );
  expect(pageRing).not.toBe("");
  expect(pageRing).not.toBe(footerRing);
});

/** A token's colour as the browser computes it (rgb), read at the root, outside any scope. */
const tokenColor = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, token);

async function outlineColor(control: Locator) {
  await control.page().keyboard.press("Shift");
  await control.focus();
  await expect(control).toBeFocused();
  return control.evaluate((el) => getComputedStyle(el).outlineColor);
}

test("hero artwork keeps the brand ring (the inset ring is drawn on the image)", async ({
  page,
}) => {
  await page.goto("/");
  // Off-screen carousel slides are inert and cannot take focus.
  const artwork = page.locator("a[data-artwork]:not([inert] *):visible");
  test.skip((await artwork.count()) === 0, "this client's home has no artwork banner");
  const brand = await tokenColor(page, "--tn-focus-ring");
  for (const link of await artwork.all()) expect(await outlineColor(link)).toBe(brand);
});

test("header cart: inverse ring on the dark bar (desktop, tablet), brand ring on the white phone bar", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  const brand = await tokenColor(page, "--tn-focus-ring");
  const inverse = await tokenColor(page, "--tn-focus-ring-inverse");
  expect(brand).not.toBe(inverse);
  const cart = () =>
    page.locator("header").getByRole("link", { name: /cart/i }).locator("visible=true").first();
  if (isMobile) {
    // 390: the phone header is white.
    expect(await outlineColor(cart())).toBe(brand);
    return;
  }
  // 1440: the desktop header bar is dark.
  expect(await outlineColor(cart())).toBe(inverse);
  // 834: the tablet header row is dark.
  await page.setViewportSize({ width: 834, height: 1112 });
  expect(await outlineColor(cart())).toBe(inverse);
});
