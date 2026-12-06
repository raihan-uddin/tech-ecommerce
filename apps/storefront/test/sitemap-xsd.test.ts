import { readFileSync } from "node:fs";
import { validateXML } from "xmllint-wasm";
import { describe, expect, it } from "vitest";
import { buildCategoryTree, categoriesWithProducts } from "../src/lib/catalog/categories.ts";
import {
  categoryUrls,
  pageUrls,
  productUrls,
  sitemapIndexXml,
  SITEMAPS,
  sitemapUrlsForLocale,
  urlsetXml,
} from "../src/lib/sitemap.ts";

// #264: our sitemap XML validates against the sitemaps.org XSDs (vendored in test/fixtures, plus
// a tiny schema for xhtml:link). A deliberately broken file proves the validator is not a no-op.

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const preload = ["sitemap.xsd", "xhtml-link.xsd"].map((fileName) => ({
  fileName,
  contents: fixture(fileName),
}));

async function validate(xml: string, schema: "urlset" | "index") {
  const r = await validateXML({
    xml: [{ fileName: "sitemap.xml", contents: xml }],
    schema: [fixture(schema === "urlset" ? "sitemap-with-xhtml.xsd" : "siteindex.xsd")],
    preload: schema === "urlset" ? preload : [],
  });
  return r.valid ? [] : r.errors.map((e) => e.message);
}

const origin = "https://shop.test";
const both = ["en", "bn"] as const;
const doc = (status: string) => ({ title: "T", status, body: "" });

const records = [
  { id: "c1", name: "CCTV Camera", handle: "cctv-camera", parent_category_id: null },
  { id: "c2", name: "IP Camera", handle: "ip-camera", parent_category_id: "c1" },
];

describe("sitemaps validate against the sitemaps.org XSD", () => {
  it("index", async () => {
    const xml = sitemapIndexXml(SITEMAPS.map((n) => `${origin}/sitemaps/${n}.xml`));
    expect(await validate(xml, "index")).toEqual([]);
  });

  it("pages, with hreflang alternates and a draft left out", async () => {
    const xml = urlsetXml(
      pageUrls(origin, both, [
        { path: "/privacy", docs: { en: doc("approved"), bn: doc("approved") } },
        { path: "/terms", docs: { en: doc("approved"), bn: doc("draft") } },
      ]),
    );
    expect(await validate(xml, "urlset")).toEqual([]);
  });

  it("categories with lastmod", async () => {
    const urls = categoryUrls(
      buildCategoryTree(records, "en"),
      origin,
      both,
      categoriesWithProducts(records, ["c2"]),
      () => "2026-12-01T10:00:00.000Z",
    );
    expect(urls.length).toBeGreaterThan(0);
    expect(await validate(urlsetXml(urls), "urlset")).toEqual([]);
  });

  it("products, escaping & in a URL", async () => {
    const urls = productUrls(
      [{ handle: "a&b", updated_at: "2026-12-02T10:00:00.000Z", thumbnail: "/a.webp" }],
      origin,
      both,
      new Set(),
    );
    expect(urls).toHaveLength(1);
    expect(await validate(urlsetXml(urls), "urlset")).toEqual([]);
  });

  it("bn sitemap urlset with /bn URLs and reciprocal hreflang alternates", async () => {
    const bnUrls = sitemapUrlsForLocale(
      [
        ...pageUrls(origin, both, [
          { path: "/privacy", docs: { en: doc("approved"), bn: doc("approved") } },
          { path: "/terms", docs: { en: doc("approved"), bn: doc("draft") } },
        ]),
        ...categoryUrls(
          buildCategoryTree(records, "en"),
          origin,
          both,
          categoriesWithProducts(records, ["c2"]),
        ),
      ],
      origin,
      "bn",
    );
    expect(bnUrls.every((u) => new URL(u.loc).pathname.startsWith("/bn"))).toBe(true);
    expect(await validate(urlsetXml(bnUrls), "urlset")).toEqual([]);
  });

  it("an empty urlset is invalid (a sitemap must list a URL), so the validator is live", async () => {
    expect((await validate(urlsetXml([]), "urlset")).length).toBeGreaterThan(0);
    const badDate = urlsetXml([{ loc: `${origin}/a`, lastmod: "yesterday" }]);
    expect((await validate(badDate, "urlset")).length).toBeGreaterThan(0);
  });
});
