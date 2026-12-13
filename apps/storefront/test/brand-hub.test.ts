import { describe, expect, it } from "vitest";
import {
  brandCategoryTiles,
  brandGroups,
  brandLetterId,
  brandLogoSrc,
  brandProductCounts,
  brandSearchQuery,
  brandTopCategories,
  type BrandHubProduct,
} from "../src/lib/catalog/brand-hub.ts";
import type { CategoryRecord } from "../src/lib/catalog/categories.ts";
import type { FilterPage } from "../src/lib/catalog/filter-pages.ts";

const categories: CategoryRecord[] = [
  {
    id: "c1",
    name: "CCTV Camera",
    handle: "cctv-camera",
    parent_category_id: null,
    metadata: { name_bn: "সিসিটিভি ক্যামেরা" },
  },
  { id: "c2", name: "IP Camera", handle: "ip-camera", parent_category_id: "c1" },
  { id: "r1", name: "Recorder", handle: "recorder", parent_category_id: null },
  { id: "n1", name: "NVR", handle: "nvr", parent_category_id: "r1" },
];

const pages: FilterPage[] = [
  { category: "cctv-camera", brand: "dahua", intro: { en: "Cameras.", bn: "ক্যামেরা।" } },
  { category: "nvr", brand: "hikvision", intro: { en: "Recorders.", bn: "রেকর্ডার।" } },
  // Curated, but this brand has no product in the category: no tile, the page would be empty.
  { category: "nvr", brand: "dahua", intro: { en: "Empty.", bn: "খালি।" } },
];

const products: BrandHubProduct[] = [
  { brandHandle: "dahua", thumbnail: "/cam.jpg", categoryIds: ["c2"] },
  { brandHandle: "dahua", thumbnail: "/skip.jpg", needsPhoto: true, categoryIds: ["c2"] },
  { brandHandle: "hikvision", thumbnail: "/nvr.jpg", categoryIds: ["n1"] },
  { brandHandle: "imou", thumbnail: "/imou.jpg", categoryIds: ["c2"] },
];

describe("brandCategoryTiles", () => {
  it("links a curated landing page, with a photo from a child category", () => {
    expect(
      brandCategoryTiles({
        brand: "dahua",
        categories,
        locale: "en",
        products,
        filterPages: pages,
      }),
    ).toEqual([
      { handle: "cctv-camera", name: "CCTV Camera", path: "/cctv-camera/dahua", image: "/cam.jpg" },
    ]);
  });

  it("uses the Bangla category name when one is set", () => {
    const [tile] = brandCategoryTiles({
      brand: "dahua",
      categories,
      locale: "bn",
      products,
      filterPages: pages,
    });
    expect(tile?.name).toBe("সিসিটিভি ক্যামেরা");
  });

  it("a brand with products but no curated page gets no tile", () => {
    expect(
      brandCategoryTiles({ brand: "imou", categories, locale: "en", products, filterPages: pages }),
    ).toEqual([]);
  });

  it("a landing page whose category has none of the brand's products is left out", () => {
    const tiles = brandCategoryTiles({
      brand: "hikvision",
      categories,
      locale: "en",
      products,
      filterPages: pages,
    });
    expect(tiles.map((t) => t.path)).toEqual(["/recorder/nvr/hikvision"]);
    expect(tiles[0]?.image).toBe("/nvr.jpg");
  });
});

describe("brandLogoSrc", () => {
  const domains = ["shop.test"];

  it("keeps a same-origin path and https on the client's own host", () => {
    expect(brandLogoSrc("/brand/logo.svg", domains)).toBe("/brand/logo.svg");
    expect(brandLogoSrc(" https://shop.test/a.png ", domains)).toBe("https://shop.test/a.png");
    expect(brandLogoSrc("https://media.shop.test/a.png", domains)).toBe(
      "https://media.shop.test/a.png",
    );
  });

  it("drops a host the content security policy would block", () => {
    expect(brandLogoSrc("https://cdn.example.com/a.png", domains)).toBeNull();
    expect(brandLogoSrc("http://shop.test/a.png", domains)).toBeNull();
    expect(brandLogoSrc("https://shop.test.evil.com/a.png", domains)).toBeNull();
  });

  it("rejects anything that is not a URL we can render", () => {
    for (const bad of [
      null,
      undefined,
      "",
      "javascript:alert(1)",
      "data:image/svg+xml,x",
      "//cdn.example.com/a.png",
      "logo.png",
    ]) {
      expect(brandLogoSrc(bad, domains)).toBeNull();
    }
  });
});

describe("brand index", () => {
  const brands = [
    { name: "Dahua", handle: "dahua", count: 8 },
    { name: "EZVIZ", handle: "ezviz", count: 2 },
    { name: "2MP Generic", handle: "generic", count: 1 },
    { name: "Hikvision", handle: "hikvision", count: 4 },
  ];

  it("counts products by brand handle and skips a product with no brand", () => {
    expect(
      brandProductCounts([
        { brandHandle: "dahua" },
        { brandHandle: "dahua" },
        { brandHandle: null },
        {},
      ]),
    ).toEqual(new Map([["dahua", 2]]));
  });

  it("groups by letter, digits under #, and filters by name", () => {
    const all = brandGroups(brands, "");
    expect(all.groups.map((g) => g.letter)).toEqual(["#", "D", "E", "H"]);
    expect(all.groups[0]?.brands.map((b) => b.handle)).toEqual(["generic"]);
    expect(all.activeLetters).toEqual(["D", "E", "H"]);
    expect(brandGroups(brands, "  DAH ").groups.map((g) => g.brands[0]!.handle)).toEqual(["dahua"]);
    expect(brandGroups(brands, "nope").groups).toEqual([]);
  });

  it("trims the search and caps it", () => {
    expect(brandSearchQuery(["  hi   there  ", "other"])).toBe("hi there");
    expect(brandSearchQuery("x".repeat(150))).toHaveLength(100);
    expect(brandSearchQuery(undefined)).toBe("");
  });

  it("letter ids are fragment-safe", () => {
    expect(brandLetterId("D")).toBe("brand-letter-D");
    expect(brandLetterId("#")).toBe("brand-letter-other");
  });
});

describe("brandTopCategories", () => {
  const items: BrandHubProduct[] = [
    { brandHandle: "dahua", categoryIds: ["c2"] },
    { brandHandle: "dahua", categoryIds: ["c2", "c2"] },
    { brandHandle: "dahua", categoryIds: ["n1", "gone"] },
    { brandHandle: "dahua", categoryIds: ["c1"] },
    { brandHandle: "hikvision", categoryIds: ["r1"] },
  ];

  it("ranks the brand's own categories by product count, then by name", () => {
    expect(
      brandTopCategories({ brand: "dahua", categories, locale: "en", products: items }),
    ).toEqual(["IP Camera", "CCTV Camera", "NVR"]);
  });

  it("uses the Bangla name when there is one and keeps to the limit", () => {
    expect(
      brandTopCategories({ brand: "dahua", categories, locale: "bn", products: items }),
    ).toContain("সিসিটিভি ক্যামেরা");
    expect(
      brandTopCategories({ brand: "dahua", categories, locale: "en", products: items, limit: 1 }),
    ).toEqual(["IP Camera"]);
  });

  it("is empty for a brand without products", () => {
    expect(
      brandTopCategories({ brand: "imou", categories, locale: "en", products: items }),
    ).toEqual([]);
  });
});
