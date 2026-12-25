import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contentPaths } from "../src/lib/content.ts";

// infra/scripts/warm-up.mjs (issue 1455): deploy.sh's post-deploy warm-up reads the sitemap index
// and its child sitemaps, then GETs the pages. On v0.25.0 it warmed only / and /bn.

interface WarmUp {
  INFO_PATHS: string[];
  locs(xml: string): string[];
  childSitemaps(indexXml: string): [string, string];
  warmPaths(c: string, p: string, nc: number, np: number, info?: boolean): string[];
  warmUp(
    base: string,
    host: string,
    nc: number,
    np: number,
    log?: (l: string) => void,
    info?: boolean,
  ): Promise<string[]>;
}
const script = new URL("../../../infra/scripts/warm-up.mjs", import.meta.url);
const { INFO_PATHS, locs, childSitemaps, warmPaths, warmUp } = (await import(
  script.href
)) as WarmUp;

// The live shape (19 Dec): an index of six children, and urlsets with xhtml alternates.
const INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<sitemap><loc>https://shop.test/sitemaps/pages.xml</loc></sitemap>
<sitemap><loc>https://shop.test/sitemaps/categories.xml</loc></sitemap>
<sitemap><loc>https://shop.test/sitemaps/brands.xml</loc></sitemap>
<sitemap><loc>https://shop.test/sitemaps/price-lists.xml</loc></sitemap>
<sitemap><loc>https://shop.test/sitemaps/products.xml</loc></sitemap>
<sitemap><loc>https://shop.test/sitemaps/bn.xml</loc></sitemap>
</sitemapindex>`;
const urlset = (paths: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${paths
  .map(
    (p) =>
      `<url><loc>https://shop.test${p}</loc><lastmod>2026-12-12T22:30:30.869Z</lastmod>` +
      `<xhtml:link rel="alternate" hreflang="bn" href="https://shop.test/bn${p}"/></url>`,
  )
  .join("\n")}
</urlset>`;
const CATEGORIES = urlset(["/cctv-camera", "/cctv-camera/ip-camera", "/nvr"]);
const PRODUCTS = urlset(["/dahua-a", "/uniview-b", "/hik-c"]);

describe("warm-up.mjs", () => {
  it("finds the category and product sitemaps in the index", () => {
    expect(childSitemaps(INDEX)).toEqual([
      "https://shop.test/sitemaps/categories.xml",
      "https://shop.test/sitemaps/products.xml",
    ]);
    expect(childSitemaps("")).toEqual(["", ""]);
  });

  it("reads <loc> only, not the hreflang alternates", () => {
    expect(locs(CATEGORIES)).toEqual([
      "https://shop.test/cctv-camera",
      "https://shop.test/cctv-camera/ip-camera",
      "https://shop.test/nvr",
    ]);
  });

  it("knows every info page of the shop, in English and Bangla (issue 586)", () => {
    const pages = Object.values(contentPaths).flatMap((path) => [path, `/bn${path}`]);
    expect([...INFO_PATHS].sort()).toEqual(pages.sort());
  });

  it("opens the info pages only while the shop reads them from the CMS", () => {
    expect(warmPaths("", "", 0, 0, true)).toEqual([
      "/",
      "/bn",
      "/deploy-warm-up-not-found",
      ...INFO_PATHS,
    ]);
  });

  it("warms home, /bn, one 404, then the first categories and products", () => {
    expect(warmPaths(CATEGORIES, PRODUCTS, 2, 1)).toEqual([
      "/",
      "/bn",
      "/deploy-warm-up-not-found",
      "/cctv-camera",
      "/cctv-camera/ip-camera",
      "/dahua-a",
    ]);
  });

  describe("against a server", () => {
    let server: Server;
    let base = "";
    const seen: string[] = [];
    beforeAll(async () => {
      server = createServer((req, res) => {
        seen.push(`${req.headers.host} ${req.method} ${req.url}`);
        const body =
          req.url === "/sitemap.xml"
            ? INDEX
            : req.url === "/sitemaps/categories.xml"
              ? CATEGORIES
              : req.url === "/sitemaps/products.xml"
                ? PRODUCTS
                : "<html></html>";
        res
          .writeHead(req.url === "/nvr" || req.url === "/deploy-warm-up-not-found" ? 404 : 200)
          .end(body);
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((r) => server.close(() => r())));

    it("GETs index, children and pages one at a time with the shop's Host, logging each", async () => {
      const lines: string[] = [];
      const list = await warmUp(base, "shop.test", 3, 2, (l) => lines.push(l));
      expect(list).toEqual([
        "/",
        "/bn",
        "/deploy-warm-up-not-found",
        "/cctv-camera",
        "/cctv-camera/ip-camera",
        "/nvr",
        "/dahua-a",
        "/uniview-b",
      ]);
      expect(seen).toEqual(
        ["/sitemap.xml", "/sitemaps/categories.xml", "/sitemaps/products.xml", ...list].map(
          (p) => `shop.test GET ${p}`,
        ),
      );
      expect(lines[0]).toMatch(/^ {2}sitemap \/sitemap\.xml → 200 in \d+ ms, 6 URLs$/);
      expect(lines).toContainEqual(expect.stringMatching(/^ {2}warm \/nvr → 404 in \d+ ms$/));
    });

    it("never throws when the server is gone: home, /bn and the 404 only, each logged as an error", async () => {
      const lines: string[] = [];
      const list = await warmUp("http://127.0.0.1:9", "shop.test", 3, 2, (l) => lines.push(l));
      expect(list).toEqual(["/", "/bn", "/deploy-warm-up-not-found"]);
      expect(lines.at(-1)).toMatch(/warm \/deploy-warm-up-not-found → error/);
    });
  });

  it("deploy.sh runs it from stdin after the smoke test", () => {
    const deploy = readFileSync(
      new URL("../../../infra/scripts/deploy.sh", import.meta.url),
      "utf8",
    );
    expect(deploy).toContain('< "$SCRIPTS/warm-up.mjs"');
    expect(deploy).toMatch(
      /smoke_test "\$VERSION" \|\| rollback "smoke test failed"\ncheck_outside [^\n]*\nwarm_up "\$VERSION"/,
    );
  });
});
