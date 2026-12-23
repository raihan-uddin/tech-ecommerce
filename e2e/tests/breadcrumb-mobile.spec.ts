import { expect, test, type Page } from "@playwright/test";
import { comparisons } from "../mock/fixtures.ts";
import { hasFilterPage } from "./helpers.ts";

// Issue 1640: category, price-list and comparison pages emit BreadcrumbList JSON-LD, but phones
// (and tablets on the comparison page) hid the breadcrumb: markup for something the visitor could
// not see. Below the breakpoint the trail is now one line of the parent pages, cut with an
// ellipsis when full; the current page is left out of that line because its name is the heading
// right under it. So at 390 px every item of the BreadcrumbList is on the screen: the parents in
// the trail, with the same names and links, and the last item as the page itself. From the
// breakpoint up the whole trail shows, as before. EN and বাংলা, on the mock Store API.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const NAV = { en: "Breadcrumb", bn: "আপনি এখানে আছেন" } as const;
/** WCAG 2.5.5, the project's rule for phones (tap-targets.spec.ts, issue 761). */
const MIN_TAP = 44;

const PAGES = [
  "/cctv-camera",
  "/cctv-camera/ip-camera",
  ...(hasFilterPage("cctv-camera", "dahua") ? ["/cctv-camera/dahua"] : []),
  "/price-list/cctv-camera",
  "/price-list/ip-camera",
  comparisons[0]!.path,
];

type Crumb = { name: string; path: string };

/** The page's BreadcrumbList: each item's name and the path of its URL. */
async function markup(page: Page): Promise<Crumb[]> {
  const lists = await page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((els) =>
      els
        .map((e) => JSON.parse(e.textContent ?? "{}") as Record<string, unknown>)
        .filter((d) => d["@type"] === "BreadcrumbList"),
    );
  expect(lists).toHaveLength(1);
  const items = lists[0]!.itemListElement as { position: number; name: string; item: string }[];
  expect(items.map((i) => i.position)).toEqual(items.map((_, i) => i + 1));
  return items.map((i) => ({ name: i.name, path: new URL(i.item).pathname }));
}

/** The crumbs a visitor can see in the trail, in order: text, link and box. */
function shown(page: Page, locale: "en" | "bn") {
  return page
    .getByRole("main")
    .getByRole("navigation", { name: NAV[locale], exact: true })
    .getByRole("listitem")
    .filter({ visible: true })
    .evaluateAll((items) =>
      items.map((li) => {
        const a = li.querySelector("a");
        const text = (a ?? li.querySelector("span"))!;
        const box = text.getBoundingClientRect();
        // The link's tap area: its box grown by the `tap-target` ::after.
        const after = a ? getComputedStyle(a, "::after") : null;
        const grow = (v: string | undefined) => Math.max(0, -(parseFloat(v ?? "0") || 0));
        const link = a?.getBoundingClientRect();
        return {
          name: text.textContent!.trim(),
          path: a ? new URL(a.href).pathname : null,
          top: Math.round(box.top),
          right: box.right,
          tapWidth: link ? link.width + grow(after?.left) + grow(after?.right) : null,
          tapHeight: link ? link.height + grow(after?.top) + grow(after?.bottom) : null,
          // Cut with an ellipsis, never wrapped or spilled.
          clipped: (text.firstElementChild ?? text).scrollWidth > text.clientWidth + 1,
        };
      }),
    );
}

for (const locale of ["en", "bn"] as const) {
  for (const path of PAGES) {
    const url = locale === "bn" ? `/bn${path}` : path;

    test(`${url}: the trail on screen is the BreadcrumbList`, async ({ page, isMobile }) => {
      await page.goto(url);
      await page.evaluate(() => document.fonts.ready);
      const main = page.getByRole("main");
      const nav = main.getByRole("navigation", { name: NAV[locale], exact: true });
      await expect(nav).toBeVisible();
      const list = await markup(page);
      const crumbs = await shown(page, locale);

      // The last item is the page itself: its own address, and its name is in the heading.
      expect(list.at(-1)!.path).toBe(new URL(page.url()).pathname);
      await expect(main.getByRole("heading", { level: 1 })).toContainText(list.at(-1)!.name);

      if (!isMobile) {
        // Desktop: the whole trail, the current page last and not a link.
        expect(crumbs.map((c) => c.name)).toEqual(list.map((c) => c.name));
        expect(crumbs.map((c) => c.path)).toEqual([...list.slice(0, -1).map((c) => c.path), null]);
        return;
      }

      // Phone: the parents, with the same names and links as the markup, in the same order.
      const parents = list.slice(0, -1);
      expect(crumbs.map((c) => ({ name: c.name, path: c.path }))).toEqual(parents);
      // One line, inside the screen.
      expect(new Set(crumbs.map((c) => c.top)).size).toBe(1);
      const width = page.viewportSize()!.width;
      for (const c of crumbs) expect(c.right, c.name).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      // Every crumb is a link with a full-size tap area.
      for (const c of crumbs) {
        expect(c.tapWidth, c.name).toBeGreaterThanOrEqual(MIN_TAP);
        expect(c.tapHeight, c.name).toBeGreaterThanOrEqual(MIN_TAP);
      }
      // The first one goes home, by keyboard too.
      const first = nav.getByRole("link").first();
      await first.focus();
      await expect(first).toBeFocused();
    });
  }

  test(`${locale}: a narrow phone cuts the trail with an ellipsis and nothing moves`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "phones");
    await page.setViewportSize({ width: 240, height: 700 });
    const url = `${locale === "bn" ? "/bn" : ""}/price-list/ip-camera`;
    // Layout shifts from the first paint on (the trail is in the server's HTML: none are its).
    await page.addInitScript(() => {
      const w = window as unknown as { __shifts: string[] };
      w.__shifts = [];
      new PerformanceObserver((entries) => {
        for (const e of entries.getEntries() as unknown as {
          hadRecentInput: boolean;
          sources?: { node?: Node }[];
        }[]) {
          if (e.hadRecentInput) continue;
          for (const s of e.sources ?? []) {
            const el = s.node instanceof Element ? s.node : s.node?.parentElement;
            if (el?.closest("main nav ol")) w.__shifts.push(el.tagName);
          }
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState("networkidle");
    const crumbs = await shown(page, locale);
    expect(crumbs.length).toBeGreaterThanOrEqual(3);
    expect(new Set(crumbs.map((c) => c.top)).size).toBe(1);
    for (const c of crumbs) expect(c.right, c.name).toBeLessThanOrEqual(240);
    expect(crumbs.some((c) => c.clipped)).toBe(true);
    // The whole name is still there for a screen reader and for the markup check above.
    expect(crumbs.map((c) => c.name)).toEqual((await markup(page)).slice(0, -1).map((c) => c.name));
    expect(
      await page.evaluate(() => (window as unknown as { __shifts: string[] }).__shifts),
    ).toEqual([]);
  });
}

test("834 px: the comparison page keeps the one-line trail; a category shows the whole trail", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "one pass, at a tablet's width");
  await page.setViewportSize({ width: 834, height: 1194 });
  await page.goto(comparisons[0]!.path);
  expect((await shown(page, "en")).map((c) => c.name)).toEqual(
    (await markup(page)).slice(0, -1).map((c) => c.name),
  );
  await page.goto("/cctv-camera/ip-camera");
  expect((await shown(page, "en")).map((c) => c.name)).toEqual(
    (await markup(page)).map((c) => c.name),
  );
});
