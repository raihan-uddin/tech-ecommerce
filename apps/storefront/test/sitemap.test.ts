import { describe, expect, it } from "vitest";
import { contentUpdatedAt } from "../src/lib/content-doc.ts";
import { pageAlternates } from "../src/i18n/alternates.ts";
import { buildCategoryTree, categoriesWithProducts } from "../src/lib/catalog/categories.ts";
import { toProductDetail } from "../src/lib/catalog/product-detail.ts";
import { indexableLocales, productNoindex } from "../src/lib/catalog/products.ts";
import {
  brandLastmod,
  brandUrls,
  categoryUrls,
  pageUrls,
  productUrls,
  SITEMAPS,
  sitemapIndexXml,
  sitemapUrlsForLocale,
  slimSitemapProduct,
  storeUrls,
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

  it("lastmod is each language's own date of change, left out where none is known", () => {
    const doc = (body: string, updatedAt?: string) => ({
      title: "T",
      status: "approved",
      body,
      ...(updatedAt ? { updatedAt } : {}),
    });
    const urls = pageUrls(origin, both, [
      {
        path: "/terms",
        docs: {
          en: doc("Text\n\nLast updated: 4 December 2026"),
          bn: doc("লেখা\n\nসর্বশেষ আপডেট: 23 ডিসেম্বর 2026"),
        },
      },
      { path: "/about", docs: { en: doc("Text") } },
      { path: "/faq", docs: { en: doc("Text", "2026-12-19T08:00:00.000Z") } },
    ]);
    expect(urls.map((u) => [u.loc.slice(origin.length), u.lastmod])).toEqual([
      ["", undefined],
      ["/bn", undefined],
      ["/terms", "2026-12-04"],
      ["/bn/terms", "2026-12-23"],
      ["/about", undefined],
      ["/faq", "2026-12-19T08:00:00.000Z"],
    ]);
    expect("lastmod" in urls[0]!).toBe(false);
  });

  it("a date that does not exist or cannot be read is no date", () => {
    for (const line of ["31 November 2026", "Dec 4, 2026", "4 Decembre 2026", "{{date}}"]) {
      const body = `Last updated: ${line}`;
      expect(contentUpdatedAt({ title: "T", status: "approved", body }), line).toBeUndefined();
    }
  });

  it("leaves out a date later than today in Dhaka", () => {
    const now = new Date("2026-12-04T19:00:00Z"); // 5 December, 01:00 in Dhaka
    const written = (day: number) =>
      contentUpdatedAt(
        { title: "T", status: "approved", body: `Last updated: ${day} December 2026` },
        now,
      );
    expect(written(5)).toBe("2026-12-05");
    expect(written(6)).toBeUndefined();
    const cms = (updatedAt: string) =>
      contentUpdatedAt({ title: "T", status: "approved", body: "", updatedAt }, now);
    expect(cms("2026-12-04T18:59:00.000Z")).toBe("2026-12-04T18:59:00.000Z");
    expect(cms("2026-12-06T00:00:00.000Z")).toBeUndefined();
  });

  it("one locale: no hreflang", () => {
    expect(pageUrls(origin, ["en"])).toEqual([{ loc: origin }]);
  });
});

describe("brandUrls lastmod", () => {
  it("is the newest change of the brand's products; the index and an undated brand have none", () => {
    const changed = brandLastmod([
      { handle: "a", brand: { handle: "dahua" }, updated_at: "2026-12-01T00:00:00Z" },
      { handle: "b", brand: { handle: "dahua" }, updated_at: "2026-12-10T00:00:00+06:00" },
      { handle: "c", brand: { handle: "dahua" }, updated_at: "not a date" },
      { handle: "d", brand: { handle: "lexar" }, updated_at: null },
      { handle: "e", updated_at: "2026-12-22T00:00:00Z" },
    ]);
    expect(brandUrls(["dahua", "lexar"], origin, ["en"], (h) => changed.get(h))).toEqual([
      { loc: `${origin}/brands` },
      { loc: `${origin}/brand/dahua`, lastmod: "2026-12-09T18:00:00.000Z" },
      { loc: `${origin}/brand/lexar` },
    ]);
  });
});

describe("storeUrls", () => {
  it("lists nothing when no locale has a showroom", () => {
    expect(storeUrls({}, origin, both)).toEqual([]);
    expect(storeUrls({ en: "Not a slug" }, origin, both)).toEqual([]);
  });

  it("lists the locator and the showroom in each locale that published an address", () => {
    expect(storeUrls({ en: "dhaka", bn: "dhaka" }, origin, both)).toEqual([
      { loc: `${origin}/stores`, alternates: set("/stores") },
      { loc: `${origin}/bn/stores`, alternates: set("/stores") },
      { loc: `${origin}/stores/dhaka`, alternates: set("/stores/dhaka") },
      { loc: `${origin}/bn/stores/dhaka`, alternates: set("/stores/dhaka") },
    ]);
  });

  it("lists only the locale that has an address, with no hreflang", () => {
    expect(storeUrls({ bn: "showroom" }, origin, both)).toEqual([
      { loc: `${origin}/bn/stores` },
      { loc: `${origin}/bn/stores/showroom` },
    ]);
  });
});

describe("categoryUrls", () => {
  const records = [
    { id: "c1", name: "CCTV Camera", handle: "cctv-camera", parent_category_id: null },
    { id: "c2", name: "IP Camera", handle: "ip-camera", parent_category_id: "c1" },
    // Orphan: no URL, so not in the sitemap.
    { id: "c3", name: "Orphan", handle: "orphan", parent_category_id: "missing" },
    // No products here or below: the page is noindex, so it is left out.
    { id: "c4", name: "Display", handle: "display", parent_category_id: null },
    { id: "c5", name: "Projector", handle: "projector", parent_category_id: "c4" },
  ];
  const tree = buildCategoryTree(records, "en");
  // Products sit in the sub-category only: its parent counts as having products too.
  const withProducts = categoriesWithProducts(records, ["c2", "c2", "c3"]);

  it("a category has products when it or a category below it has one", () => {
    expect([...withProducts].sort()).toEqual(["c1", "c2", "c3"]);
  });

  it("categories with products in both locales, with lastmod; empty ones left out", () => {
    const urls = categoryUrls(tree, origin, both, withProducts, (id) =>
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
    {
      handle: "dahua-hac-t1a21p",
      updated_at: "2026-12-02T10:00:00.000Z",
      thumbnail: "/a.webp",
      metadata: {},
    },
    // No photo and no flag (photo import not run yet, or staff removed the photo): the page is
    // noindex by the same rule, so it is left out.
    { handle: "no-thumbnail", thumbnail: null, metadata: {} },
    { handle: "needs-photo", thumbnail: "/b.webp", metadata: { needs_photo: true } },
    // seo_noindex (set by the importer for no photo / unchecked copy, or by staff): left out.
    {
      handle: "no-photo-cam",
      thumbnail: "/c.webp",
      metadata: { seo_noindex: true, seo_noindex_auto: ["no_photo"] },
    },
    { handle: "plain", thumbnail: "/d.webp", metadata: null },
    // Same handle as a category: the category owns the URL.
    { handle: "cctv-camera", thumbnail: "/e.webp", metadata: {} },
  ];

  it("indexable products only, English only (/bn product pages are noindex)", () => {
    expect(productUrls(products, origin, both, new Set(["cctv-camera"]))).toEqual([
      { loc: `${origin}/dahua-hac-t1a21p`, lastmod: "2026-12-02T10:00:00.000Z" },
      { loc: `${origin}/plain` },
    ]);
  });

  // Issue 304: the sitemap lists canonical URLs only. A product whose canonical points at another
  // page is left out; an override that is not a page of the shop is ignored, so it stays listed.
  it("leaves out a product whose canonical points at another page", () => {
    const urls = productUrls(
      [
        { handle: "old-model", thumbnail: "/a.webp", metadata: { canonical_url: "/new-model" } },
        { handle: "new-model", thumbnail: "/a.webp", metadata: {} },
        {
          handle: "odd",
          thumbnail: "/a.webp",
          metadata: { canonical_url: "https://evil.example/x" },
        },
      ],
      origin,
      both,
      new Set(),
    );
    expect(urls.map((u) => u.loc)).toEqual([`${origin}/new-model`, `${origin}/odd`]);
    // The slim catalogue keeps the key the rule reads.
    expect(
      slimSitemapProduct({ handle: "x", metadata: { canonical_url: "/y", copy: "long" } }).metadata,
    ).toEqual({ canonical_url: "/y" });
  });
});

describe("one rule for the product page and the sitemap (issue 798)", () => {
  it("the sitemap lists a product exactly when its page is indexable", () => {
    const cases = [
      { thumbnail: "/a.webp", metadata: {} },
      { thumbnail: null, metadata: {} },
      { thumbnail: "/a.webp", metadata: { needs_photo: true } },
      { thumbnail: "/a.webp", metadata: { seo_noindex: true } },
    ];
    for (const c of cases) {
      const page = toProductDetail({ id: "p", handle: "h", title: "T", ...c }, "en");
      const listed = productUrls([{ handle: "h", ...c }], origin, both, new Set()).length === 1;
      expect([c, listed]).toEqual([c, !page.noindex]);
      expect(page.noindex).toBe(productNoindex(c));
    }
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

describe("separate Bangla sitemap split (issue 852)", () => {
  it("SITEMAPS includes bn alongside the English sitemaps", () => {
    expect(SITEMAPS).toEqual(["pages", "categories", "brands", "price-lists", "products", "bn"]);
  });

  it("splits EN and /bn URLs cleanly while preserving hreflang alternates and indexability rules", () => {
    const doc = (status: string) => ({ title: "T", status, body: "" });
    const combined = [
      ...pageUrls(origin, both, [
        { path: "/privacy", docs: { en: doc("approved"), bn: doc("approved") } },
        { path: "/terms", docs: { en: doc("approved"), bn: doc("draft") } },
      ]),
      ...brandUrls(["dahua"], origin, both),
      ...productUrls(
        [{ handle: "cam-1", thumbnail: "/a.webp", metadata: {} }],
        origin,
        both,
        new Set(),
      ),
    ];

    const enOnly = sitemapUrlsForLocale(combined, origin, "en");
    const bnOnly = sitemapUrlsForLocale(combined, origin, "bn");

    expect(enOnly.map((u) => u.loc)).toEqual([
      origin,
      `${origin}/privacy`,
      `${origin}/terms`,
      `${origin}/brands`,
      `${origin}/brand/dahua`,
      `${origin}/cam-1`,
    ]);
    expect(enOnly.find((u) => u.loc === `${origin}/privacy`)?.alternates).toEqual(set("/privacy"));
    expect(enOnly.find((u) => u.loc === `${origin}/terms`)?.alternates).toBeUndefined();

    // Bangla sitemap lists /bn URLs only: no drafts (/terms), no English-only products (/cam-1).
    expect(bnOnly.map((u) => u.loc)).toEqual([
      `${origin}/bn`,
      `${origin}/bn/privacy`,
      `${origin}/bn/brands`,
      `${origin}/bn/brand/dahua`,
    ]);
    expect(bnOnly.find((u) => u.loc === `${origin}/bn/privacy`)?.alternates).toEqual(
      set("/privacy"),
    );
  });
});

describe("discontinued product redirects in sitemap (issue 179)", () => {
  it("excludes products redirected to a successor while keeping the successor and non-redirected discontinued items", () => {
    const redirected = slimSitemapProduct({
      handle: "old-redirected",
      thumbnail: "/a.webp",
      metadata: {
        manufacturer_discontinued: true,
        successor_id: "prod_new",
        redirect_to_successor: true,
        large_unused_field: "dropped",
      },
    });
    const discontinuedOnly = slimSitemapProduct({
      handle: "old-banner-only",
      thumbnail: "/a.webp",
      metadata: {
        manufacturer_discontinued: true,
        successor_id: "prod_new",
        redirect_to_successor: false,
      },
    });
    const successor = slimSitemapProduct({
      handle: "newer-model",
      thumbnail: "/a.webp",
      metadata: {},
    });

    expect(productNoindex(redirected)).toBe(true);
    expect(productNoindex(discontinuedOnly)).toBe(false);
    expect(productNoindex(successor)).toBe(false);

    const urls = productUrls([redirected, discontinuedOnly, successor], origin, both, new Set());
    expect(urls.map((u) => u.loc)).toEqual([`${origin}/old-banner-only`, `${origin}/newer-model`]);
  });
});
