import { describe, expect, it } from "vitest";
import { pageAlternates } from "../src/i18n/alternates.ts";
import { buildCategoryTree } from "../src/lib/catalog/categories.ts";
import { indexableLocales } from "../src/lib/catalog/products.ts";
import {
  categoryUrls,
  pageUrls,
  productUrls,
  sitemapIndexXml,
  urlsetXml,
} from "../src/lib/sitemap.ts";

// Sitemaps (#264, #258, technical-seo-spec §6): indexable URLs only, hreflang where /bn is indexable.

const origin = "https://shop.test";
const both = ["en", "bn"] as const;
const set = (path: string) => ({
  en: `${origin}${path === "/" ? "" : path}`,
  bn: `${origin}/bn${path === "/" ? "" : path}`,
  "x-default": `${origin}${path === "/" ? "" : path}`,
});

describe("pageUrls", () => {
  it("home in English and Bangla, each with the hreflang set", () => {
    expect(pageUrls(origin, both)).toEqual([
      { loc: origin, alternates: set("/") },
      { loc: `${origin}/bn`, alternates: set("/") },
    ]);
  });

  it("content pages: approved locales only, hreflang only between approved versions", () => {
    const doc = (status: string) => ({ title: "T", status, body: "" });
    const urls = pageUrls(origin, both, [
      { path: "/privacy", docs: { en: doc("approved"), bn: doc("approved") } },
      { path: "/terms", docs: { en: doc("approved"), bn: doc("draft") } },
      { path: "/about", docs: { en: doc("draft") } },
    ]);
    expect(urls.slice(2)).toEqual([
      { loc: `${origin}/privacy`, alternates: set("/privacy") },
      { loc: `${origin}/bn/privacy`, alternates: set("/privacy") },
      { loc: `${origin}/terms` },
    ]);
  });

  it("one locale: no hreflang", () => {
    expect(pageUrls(origin, ["en"])).toEqual([{ loc: origin }]);
  });
});

describe("categoryUrls", () => {
  const tree = buildCategoryTree(
    [
      { id: "c1", name: "CCTV Camera", handle: "cctv-camera", parent_category_id: null },
      { id: "c2", name: "IP Camera", handle: "ip-camera", parent_category_id: "c1" },
      // Orphan: no URL, so not in the sitemap.
      { id: "c3", name: "Orphan", handle: "orphan", parent_category_id: "missing" },
    ],
    "en",
  );

  it("every category and sub-category in both locales, with lastmod", () => {
    const urls = categoryUrls(tree, origin, both, (id) =>
      id === "c1" ? "2026-12-01T00:00:00.000Z" : undefined,
    );
    expect(urls.map((u) => u.loc)).toEqual([
      `${origin}/cctv-camera`,
      `${origin}/bn/cctv-camera`,
      `${origin}/cctv-camera/ip-camera`,
      `${origin}/bn/cctv-camera/ip-camera`,
    ]);
    expect(urls[0]).toEqual({
      loc: `${origin}/cctv-camera`,
      lastmod: "2026-12-01T00:00:00.000Z",
      alternates: set("/cctv-camera"),
    });
    expect(urls[2]!.lastmod).toBeUndefined();
  });
});

describe("productUrls", () => {
  const products = [
    { handle: "dahua-hac-t1a21p", updated_at: "2026-12-02T10:00:00.000Z", metadata: {} },
    // seo_noindex (set by the importer for no photo / unchecked copy, or by staff): left out.
    { handle: "no-photo-cam", metadata: { seo_noindex: true, seo_noindex_auto: ["no_photo"] } },
    { handle: "plain", metadata: null },
    // Same handle as a category: the category owns the URL.
    { handle: "cctv-camera", metadata: {} },
  ];

  it("indexable products only, English only (/bn product pages are noindex)", () => {
    expect(productUrls(products, origin, both, new Set(["cctv-camera"]))).toEqual([
      { loc: `${origin}/dahua-hac-t1a21p`, lastmod: "2026-12-02T10:00:00.000Z" },
      { loc: `${origin}/plain` },
    ]);
  });
});

describe("XML", () => {
  it("urlset with lastmod and xhtml:link alternates, escaped", () => {
    const xml = urlsetXml([
      { loc: `${origin}/a&b`, lastmod: "2026-12-01", alternates: { en: `${origin}/a&b` } },
    ]);
    expect(xml).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml).toContain(
      `<url><loc>${origin}/a&amp;b</loc><lastmod>2026-12-01</lastmod>` +
        `<xhtml:link rel="alternate" hreflang="en" href="${origin}/a&amp;b"/></url>`,
    );
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it("sitemap index", () => {
    expect(sitemapIndexXml([`${origin}/sitemaps/pages.xml`])).toContain(
      `<sitemap><loc>${origin}/sitemaps/pages.xml</loc></sitemap>`,
    );
  });
});

describe("indexableLocales (product hreflang and sitemap share it)", () => {
  it("English only while /bn product pages are noindex; none for seo_noindex", () => {
    expect(indexableLocales(false, both)).toEqual(["en"]);
    expect(indexableLocales(true, both)).toEqual([]);
  });

  it("one indexable locale gives no hreflang set on the page", () => {
    expect(pageAlternates("/cam", "bn", origin, indexableLocales(false, both))).toEqual({
      canonical: `${origin}/bn/cam`,
      languages: undefined,
    });
  });
});
