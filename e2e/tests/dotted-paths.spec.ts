import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type APIRequestContext } from "@playwright/test";

// Issue 1486: the proxy matcher skips any path with a dot, so scanner probes such as
// /wp-login.php reached the [locale] routes and were stored as ISR 404s. next.config.ts rewrites a
// dotted path no file answers to a per-request 404 (lib/dotted-paths.ts); real files are untouched.
// Needs the production build (`next start`): `next dev` caches nothing.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const PROBES = [
  "/wp-login.php",
  "/.env",
  "/.git/config",
  "/wp-admin/x.php",
  "/x.php/about",
  "/en/x.php",
  "/bn/x.php",
  "/guides/x.php",
  "/en/guides/x.php",
  "/bn/guides/x.php",
  "/author/wp.php",
  "/en/author/x.php",
  "/bn/author/x.php",
  "/guides/a/b.php",
  "/en/stores/x.php",
];

async function twice(request: APIRequestContext, path: string) {
  await request.get(path);
  return request.get(path);
}

test.describe("dotted paths", () => {
  test.skip(({ isMobile }) => isMobile, "headers only: one pass");

  test("a dotted path that is not a file is a 404 that never becomes an ISR entry", async ({
    request,
  }) => {
    for (const path of PROBES) {
      const res = await twice(request, path);
      expect(res.status(), path).toBe(404);
      expect(res.headers()["x-nextjs-cache"], path).toBeUndefined();
      // Never kept by the edge either: no `public, s-maxage` from next.config's guide rules.
      const cacheControl = res.headers()["cache-control"] ?? "";
      expect(cacheControl, path).toMatch(/no-store/);
      expect(cacheControl, path).not.toMatch(/s-maxage|public|max-age=[1-9]|immutable/);
      expect(await res.text(), path).toMatch(/<meta name="robots" content="noindex/);
    }
    // Nothing on disk, when this run can see the storefront's build (a local `next start`).
    // Next 16 keeps ISR pages under .next/server/route-cache/APP_PAGE/<build>/$/<path>.html.
    const server = fileURLToPath(new URL("../../apps/storefront/.next/server", import.meta.url));
    if (existsSync(server)) {
      const files = readdirSync(server, { recursive: true, encoding: "utf8" });
      const stored = files.filter((f) => /route-cache/.test(f) && /\.php|\.env|\.git/.test(f));
      expect(stored).toEqual([]);
    }
  });

  test("real files and dotted route handlers still answer", async ({ request }) => {
    const files: [string, RegExp][] = [
      ["/robots.txt", /^text\/plain/],
      ["/sitemap.xml", /xml/],
      ["/sitemaps/pages.xml", /xml/],
      ["/sitemaps/products.xml", /xml/],
      ["/feeds/google.xml", /xml/],
      ["/feeds/meta.csv", /^text\/csv/],
      ["/llms.txt", /^text\/markdown/],
      ["/manifest.webmanifest", /^application\/manifest\+json/],
      ["/palette.css", /^text\/css/],
      ["/favicon.ico", /^image\/png/],
      ["/brand/favicon.svg", /^image\/svg\+xml/],
      ["/brand/logos.json", /^application\/json/],
      ["/brand-icon/192.png", /^image\/png/],
      ["/brand-icon/maskable-512.png", /^image\/png/],
    ];
    for (const [path, type] of files) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(res.headers()["content-type"] ?? "", path).toMatch(type);
    }
    // Next's own static files: the first stylesheet and script the home page links.
    const home = await (await request.get("/")).text();
    for (const asset of [/\/_next\/static\/[^"]+\.css/, /\/_next\/static\/[^"]+\.js/]) {
      const path = home.match(asset)?.[0];
      expect(path, String(asset)).toBeDefined();
      expect((await request.get(path!)).status(), path).toBe(200);
    }
  });
});
