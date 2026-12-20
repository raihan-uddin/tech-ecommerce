import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pathToRegexp } from "next/dist/compiled/path-to-regexp";
import { describe, expect, it } from "vitest";
import { dottedPathRewrites, MISSING_SEGMENT } from "../src/lib/dotted-paths.ts";
import { QUERY_SEGMENT } from "../src/lib/query-route.ts";

// Issue 1486: a dotted path no file answers goes to a per-request 404, read the way Next reads
// next.config `rewrites()` (first match wins).
const rules = dottedPathRewrites(["en", "bn"], "en");
const target = (path: string) => rules.find((r) => pathToRegexp(r.source).test(path))?.destination;

describe("dottedPathRewrites (next.config.ts rewrites)", () => {
  it("sends scanner paths at any depth to the locale's per-request 404", () => {
    for (const path of [
      "/wp-login.php",
      "/.env",
      "/.git/config",
      "/wp-admin/x.php",
      "/en/x.php",
      "/guides/x.php",
      "/en/guides/x.php",
      "/author/x.php",
      "/stores/x.php",
      "/x.php/about",
      "/brand/missing.png",
      "/.well-known/security.txt",
      "/apis.php",
      "/feeds.xml",
    ]) {
      expect(target(path), path).toBe(`/en/${QUERY_SEGMENT}/${MISSING_SEGMENT}`);
    }
    for (const path of ["/bn/x.php", "/bn/guides/x.php", "/bn/.env"]) {
      expect(target(path), path).toBe(`/bn/${QUERY_SEGMENT}/${MISSING_SEGMENT}`);
    }
  });

  it("leaves pages and the dotted route handlers alone", () => {
    for (const path of [
      "/",
      "/bn",
      "/cctv-camera",
      "/guides/best-nvr",
      "/bn/stores/dhaka",
      "/_next/static/chunks/app.js",
      "/_next/image",
      "/api/x.json",
      "/cms/api/media/file/a.png",
      "/feeds/google.xml",
      "/sitemaps/products.xml",
      "/brand-icon/192.png",
    ]) {
      expect(target(path), path).toBeUndefined();
    }
  });

  it("the 404 page exists where the rewrite points", () => {
    // The folder name has a literal `%5F` (an escaped underscore), so it is joined, not a URL.
    const app = fileURLToPath(new URL("../src/app/", import.meta.url));
    expect(
      existsSync(`${app}[locale]/%5F${QUERY_SEGMENT.slice(1)}/${MISSING_SEGMENT}/page.tsx`),
    ).toBe(true);
  });
});
