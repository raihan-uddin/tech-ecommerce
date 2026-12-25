import { describe, expect, it } from "vitest";
import { buildCategoryTree } from "../src/lib/catalog/categories.ts";
import {
  filterPageValue,
  filterPagePath,
  findFilterPage,
  findLandingPage,
  resolveFilterPages,
  toFilterPages,
  type FilterPage,
} from "../src/lib/catalog/filter-pages.ts";
import { brandUrls, filterPageUrls } from "../src/lib/sitemap.ts";

// Curated filter landing pages and brand pages (technical-seo-spec §2, §5, §6; issues 311, 704).

const intro = { en: "Dahua cameras.", bn: "Dahua ক্যামেরা।" };
const page = (category: string, brand: string): FilterPage => ({ category, brand, intro });

describe("toFilterPages", () => {
  it("reads the Store API list; each page keeps its category's id", () => {
    expect(
      toFilterPages([
        {
          category_id: "pcat_1",
          category: "cctv-camera",
          brand: "dahua",
          path: "/cctv-camera/dahua",
          intro,
          has_products: true,
        },
        { category_id: "pcat_1", category: "cctv-camera", brand: "hikvision", intro },
      ]),
    ).toEqual([
      {
        categoryId: "pcat_1",
        category: "cctv-camera",
        brand: "dahua",
        attribute: null,
        slug: "dahua",
        published: true,
        intro,
        seo_title: null,
        h1: null,
        seo_description: null,
        hasProducts: true,
      },
      // No answer from the API is "no products" (#859 review: the sitemap leaves it out).
      expect.objectContaining({ slug: "hikvision", hasProducts: false }),
    ]);
  });

  it("no list, or an entry the page could not show, is left out", () => {
    expect(toFilterPages(undefined)).toEqual([]);
    expect(toFilterPages({})).toEqual([]);
    const good = { category_id: "pcat_1", category: "cctv-camera", brand: "dahua", intro };
    const bad = [
      null,
      "cctv-camera/dahua",
      { ...good, category_id: undefined },
      { ...good, brand: 7 },
      { ...good, intro: { en: "x" } },
      { ...good, intro: null },
    ];
    expect(toFilterPages([...bad, good])).toHaveLength(1);
  });

  it("a page from the API is found by its category id, also after the category is renamed", () => {
    const [saved] = toFilterPages([
      { category_id: "c1", category: "security-cameras", brand: "dahua", intro },
    ]);
    const categories = [{ id: "c1", handle: "security-cameras", path: "/security-cameras" }];
    const resolved = resolveFilterPages([saved!], categories);
    expect(findFilterPage("c1", "dahua", resolved)).toMatchObject({ intro });
  });

  it("reads an attribute page, and still opens one that is not published", () => {
    const [page] = toFilterPages([
      {
        category_id: "pcat_1",
        category: "cctv-camera",
        brand: null,
        attribute: {
          key: "resolution_mp",
          value: "4",
          unit: "MP",
          name: { en: "Resolution", bn: "রেজোলিউশন" },
          value_label: { en: "4MP", bn: "4MP" },
        },
        path: "/cctv-camera/4mp",
        slug: "4mp",
        published: false,
        intro,
        seo_title: { en: "4MP CCTV", bn: "" },
        h1: null,
        seo_description: null,
      },
    ]);
    expect(page).toMatchObject({
      brand: null,
      slug: "4mp",
      published: false,
      attribute: { key: "resolution_mp", value: "4" },
      seo_title: { en: "4MP CCTV", bn: "" },
    });
    expect(findLandingPage("pcat_1", "4mp", [page!])).toBe(page);
    expect(findFilterPage("pcat_1", "4mp", [page!])).toBeUndefined();
  });
});

describe("filterPageValue (issue 1818)", () => {
  const page = (value: string, en: string, bn: string) => ({
    attribute: { key: "signal", value, unit: null, name: { en, bn }, value_label: { en, bn } },
  });
  it.each([
    ["hd_analog", "HD analog", "", "HD analog", "HD analog"],
    ["hybrid", "Hybrid", "হাইব্রিড", "Hybrid", "হাইব্রিড"],
    // An option without any label: the Store API gives the raw value.
    ["hd_analog", "hd_analog", "hd_analog", "HD analog", "HD analog"],
    ["4", "4MP", "4MP", "4MP", "4MP"],
  ])("%s labelled %j / %j", (value, en, bn, inEnglish, inBangla) => {
    expect(filterPageValue(page(value, en, bn), "en")).toBe(inEnglish);
    expect(filterPageValue(page(value, en, bn), "bn")).toBe(inBangla);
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

  it("resolves a renamed category by id, following the redirect (issue 1042)", () => {
    const pages = [page("cctv-camera", "dahua")];
    const categories = [{ id: "c1", handle: "security-cameras", path: "/security-cameras" }];
    const redirects = [
      { from_path: "/cctv-camera", to_path: "/security-cameras" },
      { from_path: "/cctv-camera/dahua", to_path: "/security-cameras/dahua" },
    ];
    const resolved = resolveFilterPages(pages, categories, redirects);
    expect(resolved).toEqual([{ ...pages[0], categoryId: "c1" }]);
    expect(findFilterPage("c1", "dahua", resolved)).toBe(resolved[0]);
    // The new handle is not the stored key. The category id is.
    expect(findFilterPage("security-cameras", "dahua", resolved)).toBeUndefined();
  });

  it("follows a brand-landing redirect when the category redirect is absent (issue 1042)", () => {
    const pages = [page("cctv-camera", "dahua")];
    const resolved = resolveFilterPages(
      pages,
      [{ id: "c1", handle: "security-cameras", path: "/recorder/security-cameras" }],
      [{ from_path: "/cctv-camera/dahua", to_path: "/recorder/security-cameras/dahua" }],
    );
    expect(resolved[0]?.categoryId).toBe("c1");
  });

  it("a category that still has the stored handle wins over a redirect (issue 1042)", () => {
    const pages = [page("cctv-camera", "dahua")];
    const resolved = resolveFilterPages(
      pages,
      [
        { id: "live", handle: "cctv-camera", path: "/cctv-camera" },
        { id: "other", handle: "security-cameras", path: "/security-cameras" },
      ],
      [{ from_path: "/cctv-camera", to_path: "/security-cameras" }],
    );
    expect(resolved[0]?.categoryId).toBe("live");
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

  it("lists a published attribute page and leaves an unpublished one out", () => {
    const attribute = {
      key: "resolution_mp",
      value: "4",
      unit: "MP",
      name: { en: "Resolution", bn: "Resolution" },
      value_label: { en: "4MP", bn: "4MP" },
    };
    const urls = filterPageUrls(
      [
        {
          category: "cctv-camera",
          brand: null,
          slug: "4mp",
          published: true,
          attribute,
          intro,
        },
        {
          category: "cctv-camera",
          brand: null,
          slug: "audio-true",
          published: false,
          attribute: { ...attribute, key: "audio", value: "true" },
          intro,
        },
      ],
      tree,
      origin,
      both,
      (_categoryId, _slug, page) =>
        page?.attribute?.value === "4" || page?.attribute?.value === "true",
    );
    expect(urls.map((u) => u.loc)).toEqual([
      `${origin}/cctv-camera/4mp`,
      `${origin}/bn/cctv-camera/4mp`,
    ]);
  });

  it("lists a renamed landing at the new path (issue 1050)", () => {
    const renamed = buildCategoryTree(
      [
        { id: "dm", name: "Display", handle: "display-media", parent_category_id: null },
        {
          id: "land",
          name: "Brand Land",
          handle: "new-brand-land",
          parent_category_id: "dm",
        },
      ],
      "en",
    );
    const urls = filterPageUrls(
      [page("old-brand-land", "hikvision")],
      renamed,
      origin,
      both,
      () => true,
      [
        { from_path: "/old-brand-land", to_path: "/display-media/new-brand-land" },
        {
          from_path: "/old-brand-land/hikvision",
          to_path: "/display-media/new-brand-land/hikvision",
        },
      ],
    );
    expect(urls.map((u) => u.loc)).toEqual([
      `${origin}/display-media/new-brand-land/hikvision`,
      `${origin}/bn/display-media/new-brand-land/hikvision`,
    ]);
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
