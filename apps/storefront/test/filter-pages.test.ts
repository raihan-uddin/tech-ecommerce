import { describe, expect, it } from "vitest";
import { buildCategoryTree } from "../src/lib/catalog/categories.ts";
import {
  filterPagePath,
  findFilterPage,
  parseFilterPages,
  type FilterPage,
} from "../src/lib/catalog/filter-pages.ts";
import { brandUrls, filterPageUrls } from "../src/lib/sitemap.ts";

// Curated filter landing pages and brand pages (technical-seo-spec §2, §5, §6; issues 311, 704).

const intro = { en: "Dahua cameras.", bn: "Dahua ক্যামেরা।" };
const page = (category: string, brand: string): FilterPage => ({ category, brand, intro });

describe("parseFilterPages", () => {
  it("reads a valid list and trims the intro", () => {
    expect(
      parseFilterPages(
        [{ category: "cctv-camera", brand: "dahua", intro: { en: " Hi. ", bn: "হাই।" } }],
        "f.json",
      ),
    ).toEqual([{ category: "cctv-camera", brand: "dahua", intro: { en: "Hi.", bn: "হাই।" } }]);
    expect(parseFilterPages([], "f.json")).toEqual([]);
  });

  it("fails the build on a wrong entry", () => {
    const bad: [unknown, RegExp][] = [
      [{}, /expected a list/],
      [[{ brand: "dahua", intro }], /category/],
      [[{ category: "CCTV Camera", brand: "dahua", intro }], /category/],
      [[{ category: "cctv-camera", brand: "Da hua", intro }], /brand/],
      [[{ category: "cctv-camera", brand: "dahua", intro: { en: "x" } }], /en and bn/],
      [[{ category: "cctv-camera", brand: "dahua", intro: { en: " ", bn: "x" } }], /en and bn/],
      [[page("cctv-camera", "dahua"), page("cctv-camera", "dahua")], /twice/],
    ];
    for (const [raw, message] of bad)
      expect(() => parseFilterPages(raw, "f.json")).toThrow(message);
  });
});

describe("findFilterPage", () => {
  const pages = [page("cctv-camera", "dahua"), page("nvr", "hikvision")];
  it("matches the category and the brand together", () => {
    expect(findFilterPage("cctv-camera", "dahua", pages)).toBe(pages[0]);
    expect(findFilterPage("cctv-camera", "hikvision", pages)).toBeUndefined();
    expect(findFilterPage("nvr", "dahua", pages)).toBeUndefined();
  });
  it("the path is the category's path plus the brand", () => {
    expect(filterPagePath("/recorder/nvr", "hikvision")).toBe("/recorder/nvr/hikvision");
  });
});

describe("sitemap entries", () => {
  const origin = "https://shop.test";
  const both = ["en", "bn"] as const;
  const tree = buildCategoryTree(
    [
      { id: "c1", name: "CCTV Camera", handle: "cctv-camera", parent_category_id: null },
      { id: "c2", name: "Recorder", handle: "recorder", parent_category_id: null },
      { id: "c3", name: "NVR", handle: "nvr", parent_category_id: "c2" },
    ],
    "en",
  );

  it("landing pages with products, in both locales with hreflang; empty or unknown ones left out", () => {
    const urls = filterPageUrls(
      [
        page("cctv-camera", "dahua"),
        page("nvr", "hikvision"),
        page("nvr", "dahua"),
        page("no-such-category", "dahua"),
      ],
      tree,
      origin,
      both,
      (categoryId, brand) => !(categoryId === "c3" && brand === "dahua"),
    );
    expect(urls.map((u) => u.loc)).toEqual([
      `${origin}/cctv-camera/dahua`,
      `${origin}/bn/cctv-camera/dahua`,
      `${origin}/recorder/nvr/hikvision`,
      `${origin}/bn/recorder/nvr/hikvision`,
    ]);
    expect(urls[0]!.alternates).toEqual({
      en: `${origin}/cctv-camera/dahua`,
      bn: `${origin}/bn/cctv-camera/dahua`,
      "x-default": `${origin}/cctv-camera/dahua`,
    });
  });

  it("brand pages in both locales", () => {
    expect(brandUrls(["dahua"], origin, both).map((u) => u.loc)).toEqual([
      `${origin}/brands`,
      `${origin}/bn/brands`,
      `${origin}/brand/dahua`,
      `${origin}/bn/brand/dahua`,
    ]);
    expect(brandUrls([], origin, both)).toEqual([]);
  });
});
