import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";

// A page that is still arriving (issue 1913). The rows marked `data-whole` (top bar, header, slide
// tabs, cookie notice) stay invisible until they are complete, so nothing in them moves. That is
// CSS and HTML only: it must also hold without JavaScript, and when a script never arrives.
const BASE = process.env.E2E_BASE_URL;
test.skip(!BASE, "set E2E_BASE_URL to a running storefront");
// No saved cookie choice: the cookie notice is in the page.
test.use({ storageState: { cookies: [], origins: [] } });

// The tag, not the name alone: the scripts at the end of the page hold the name too.
const MARK = "<i data-whole-end";
let server: Server;
let origin: string;
/** What the server does with the next page: stop before the nth mark, for so long. */
let stop = { mark: 0, ms: 0 };
let html = "";
let scripts = true;

test.beforeAll(async () => {
  html = await (await fetch(`${BASE}/`)).text();
  // The shop, but its home page stops half-way as on a bad connection.
  server = createServer((req, res) => {
    void (async () => {
      if (req.url === "/") {
        res.setHeader("content-type", "text/html; charset=utf-8");
        let at = -1;
        for (let i = 0; i < stop.mark; i++) at = html.indexOf(MARK, at + 1);
        if (stop.mark) {
          res.write(html.slice(0, at));
          await new Promise((resolve) => setTimeout(resolve, stop.ms));
        }
        res.end(html.slice(stop.mark ? at : 0));
        return;
      }
      if (req.method !== "GET" || (!scripts && /\.js(\?|$)/.test(req.url!))) {
        res.writeHead(404).end();
        return;
      }
      const from = await fetch(`${BASE}${req.url}`);
      res.writeHead(from.status, { "content-type": from.headers.get("content-type") ?? "" });
      res.end(Buffer.from(await from.arrayBuffer()));
    })().catch(() => res.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const marks = () => html.split(MARK).length - 1;
/** Each marked row that has a box at this screen width: complete, and visible? */
const rows = (page: Page) =>
  page.locator("[data-whole]").evaluateAll((els) =>
    els
      .filter((e) => e.getClientRects().length > 0)
      .map((e) => ({
        whole: !!e.querySelector(":scope > [data-whole-end]"),
        visible: getComputedStyle(e).visibility === "visible",
      })),
  );
const allShown = async (page: Page, isMobile: boolean) => {
  const list = await rows(page);
  // Phones have no top bar and header row of their own.
  expect(list.length).toBeGreaterThanOrEqual(isMobile ? 1 : 3);
  for (const row of list) expect(row).toEqual({ whole: true, visible: true });
};

test("a row stays invisible until it is complete, and nothing in it moves", async ({ page }) => {
  await page.route(/\.woff2?(\?|$)/, (route) => route.abort());
  await page.addInitScript(() => {
    type Shift = PerformanceEntry & { value: number; sources: { node: Node | null }[] };
    const w = window as unknown as { cls: number; moved: string[] };
    w.cls = 0;
    w.moved = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as Shift[]) {
        w.cls += e.value;
        for (const { node } of e.sources)
          w.moved.push(
            `${e.value.toFixed(4)} ${(node?.parentElement?.outerHTML ?? "").slice(0, 160)}`,
          );
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  scripts = true;
  expect(marks()).toBeGreaterThanOrEqual(3);
  let seen = 0;
  for (let mark = 1; mark <= marks(); mark++) {
    stop = { mark, ms: 1200 };
    await page.goto(origin, { waitUntil: "commit" });
    // Half-way: every row on the screen is complete and visible, or neither.
    const open = page.locator("[data-whole]:not(:has(> [data-whole-end]))");
    await expect(open, `stopped at mark ${mark}`).toHaveCount(1);
    for (const row of await rows(page)) {
      expect(row.visible, `stopped at mark ${mark}`).toBe(row.whole);
      if (!row.whole) seen++;
    }
    await page.waitForLoadState("load");
    await expect(open).toHaveCount(0);
    for (const row of await rows(page)) expect(row.visible).toBe(true);
    const { cls, moved } = await page.evaluate(() => {
      const w = window as unknown as { cls: number; moved: string[] };
      return { cls: w.cls, moved: w.moved };
    });
    expect(cls, `stopped at mark ${mark}, moved:\n${moved.join("\n")}`).toBeLessThan(0.002);
  }
  // At least one of the stops was in a row this screen shows.
  expect(seen).toBeGreaterThan(0);
});

test("the rest never comes: the row shows as it is after 3 seconds", async ({ page }) => {
  scripts = true;
  // The first mark in the page is in the cookie notice, which every screen has.
  stop = { mark: 1, ms: 20_000 };
  await page.goto(origin, { waitUntil: "commit" });
  const open = page.locator("[data-whole]:not(:has(> [data-whole-end]))");
  await expect(open).toHaveCSS("visibility", "hidden");
  await expect(open).toHaveCSS("visibility", "visible", { timeout: 8000 });
});

test("scripts never arrive: the header and the cookie notice show, complete", async ({
  page,
  isMobile,
}) => {
  scripts = false;
  stop = { mark: 0, ms: 0 };
  await page.goto(origin);
  await allShown(page, isMobile);
  await expect(page.getByRole("region", { name: "Cookie consent" })).toBeVisible();
});

test.describe("JavaScript off", () => {
  test.use({ javaScriptEnabled: false });
  test("the header and the cookie notice show, complete", async ({ page, isMobile }) => {
    await page.goto(`${BASE}/`);
    await allShown(page, isMobile);
    await expect(page.getByRole("region", { name: "Cookie consent" })).toBeVisible();
  });
});
