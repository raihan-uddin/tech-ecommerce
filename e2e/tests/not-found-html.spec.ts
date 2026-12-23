import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// Issue 1482: a 404 was Next's error shell (`<html id="__next_error__">`, an empty body that only
// a browser with scripts fills in from the payload), so a crawler or a phone that blocks scripts
// got no header, no text and no links. For a path the proxy can tell is nothing (lib/query-route.ts
// `missingRoute`: no category in it, no product with that handle) it now serves the shop's 404 page
// itself: status 404, complete HTML in the path's locale, noindex, rendered per request (never an
// ISR entry). A 404 only its page can decide (`notFound()`) keeps the shell: Next 16 has no
// server-rendered form of it. Needs the production build and the mock Store API.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const id = Date.now().toString(36);
const TITLE = {
  en: ["This page went offline", "This page doesn&#x27;t exist"],
  bn: ["এই পাতাটি আর নেই", "এই পাতাটি নেই"],
} as const;

/** [path, locale]: an unknown page, product handle, category and deep path, EN and Bangla. */
const MISSING = [
  [`/no-such-page-${id}`, "en"],
  [`/bn/no-such-page-${id}`, "bn"],
  [`/hikvision-no-such-camera-${id}`, "en"],
  [`/no-such-category-${id}/ip-camera-${id}`, "en"],
  [`/bn/no-such-category-${id}/ip-camera-${id}`, "bn"],
  [`/product/old-shop/item-${id}/x`, "en"],
  // Not a handle's shape: no product lookup.
  [`/old_page_${id}`, "en"],
] as const;

/** The ISR entries on disk, when this run can see the storefront's build (a local `next start`). */
function isrEntries(): string[] | null {
  const dir = fileURLToPath(
    new URL("../../apps/storefront/.next/server/route-cache", import.meta.url),
  );
  return existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }).sort() : null;
}

test.describe("the 404 document", () => {
  test.skip(({ isMobile }) => isMobile, "documents and headers only: one pass");

  test("an unknown path is a complete, localised 404 page, not the error shell", async ({
    request,
  }) => {
    for (const [path, locale] of MISSING) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(404);
      const html = await res.text();
      expect(html, path).not.toContain("__next_error__");
      expect(html, path).toMatch(new RegExp(`<html[^>]* lang="${locale}"`));
      // The shell: header, the page's own content, footer.
      expect(html, path).toMatch(/<header[\s>]/);
      expect(html, path).toMatch(/<main[^>]* id="main"/);
      expect(html, path).toMatch(/<footer[\s>]/);
      for (const title of TITLE[locale]) expect(html, path).toContain(title);
      expect(html, path).toMatch(/<meta name="robots" content="noindex/);
      // Never an ISR entry, never kept by a browser.
      expect(res.headers()["x-nextjs-cache"], path).toBeUndefined();
      expect(res.headers()["cache-control"] ?? "", path).not.toMatch(/max-age=[1-9]|immutable/);
    }
  });

  test("a second unknown URL does not grow the ISR cache", async ({ request }) => {
    expect((await request.get(`/first-unknown-${id}`)).status()).toBe(404);
    const before = isrEntries();
    for (const path of [`/second-unknown-${id}`, `/bn/second-unknown-${id}`, `/a-${id}/b/c/d`]) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await request.get(path);
        expect(res.status(), path).toBe(404);
        expect(res.headers()["x-nextjs-cache"], path).toBeUndefined();
      }
    }
    const after = isrEntries();
    test.skip(!before || !after, "the storefront's build is not on this machine");
    // Other specs run meanwhile and cache their own pages: none of the new entries is a 404's,
    // neither under the unknown paths nor under the 404 page they are rewritten to.
    const added = after!.filter((f) => !before!.includes(f));
    expect(added.filter((f) => f.includes(id) || f.includes("not-found"))).toEqual([]);
    expect(after!.filter((f) => f.includes(id) || f.includes("not-found"))).toEqual([]);
  });

  test("real pages next to them are unchanged", async ({ request }) => {
    for (const path of ["/hikvision-ipc2102-4mp", "/cctv-camera", "/cctv-camera/ip-camera"]) {
      expect((await request.get(path)).status(), path).toBe(200);
    }
    // A child category's handle on its own still redirects to its one URL.
    const moved = await request.get("/ip-camera", { maxRedirects: 0 });
    expect(moved.status()).toBe(308);
    expect(moved.headers()["location"]).toBe("/cctv-camera/ip-camera");
    // Decided by the page itself (a made-up subcategory or brand): still a 404.
    for (const path of [`/cctv-camera/no-such-sub-${id}`, `/brand/no-such-brand-${id}`]) {
      expect((await request.get(path)).status(), path).toBe(404);
    }
    // The 404 page has no address of its own.
    for (const path of ["/_q/not-found", "/en/_q/not-found", "/bn/%5Fq/not-found"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(404);
      expect(await res.text(), path).toBe("");
    }
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  for (const [name, prefix, title] of [
    ["EN", "", TITLE.en],
    ["বাংলা", "/bn", TITLE.bn],
  ] as const) {
    test(`${name}: the 404 page shows its text, search and the shop's navigation`, async ({
      page,
    }) => {
      const res = await page.goto(`${prefix}/no-such-page-no-js-${id}`);
      expect(res?.status()).toBe(404);
      const desktop = (page.viewportSize()?.width ?? 0) >= 768;
      const main = page.locator("#main");
      await expect(main.getByRole("heading", { level: 1 })).toContainText(
        desktop ? title[0] : title[1].replace("&#x27;", "'"),
      );
      await expect(main.getByText("404", { exact: true })).toBeVisible();
      await expect(main.getByRole("search")).toBeVisible();
      await expect(page.locator("header").filter({ visible: true }).first()).toBeVisible();
      await expect(page.locator("footer").filter({ visible: true }).first()).toBeVisible();
    });
  }
});

test("going to an unknown path inside the shop ends on the 404 page", async ({ page }) => {
  await page.goto("/");
  const path = `/no-such-page-in-app-${id}`;
  // The App Router's own navigation (a link to a page that is gone).
  await page.evaluate((to) => {
    (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push(to);
  }, path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expect(page.locator("#main").getByText("404", { exact: true })).toBeVisible();
  await expect(page.locator("header").filter({ visible: true }).first()).toBeVisible();
});

test("the 404 page leaves no request open (the language link's prefetch)", async ({ page }) => {
  await page.goto(`/no-such-page-idle-${id}`);
  // The router's own requests (Sec-Fetch-Dest: empty) are answered by the page, not by the
  // rewrite: its 404 answer to a prefetch was never read to its end, so the page never was idle.
  await page.waitForLoadState("networkidle", { timeout: 10_000 });
});
