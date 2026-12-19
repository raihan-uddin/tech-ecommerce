import { describe, expect, it } from "vitest";
import { productNoindex } from "../src/lib/catalog/products.ts";
import { slimSitemapProduct, type SitemapProduct } from "../src/lib/sitemap.ts";

// A product as the Store API returns it for the sitemap read: full metadata and whole categories.
const raw = {
  handle: "dahua-nvr",
  updated_at: "2026-12-13T00:00:00Z",
  thumbnail: "https://media.shop.test/p.jpg",
  brand: { handle: "dahua", name: "Dahua" },
  metadata: { seo_noindex: true, needs_photo: false, pros: "x".repeat(5000), summary_bn: "y" },
  categories: [{ id: "pcat_1", handle: "nvr", metadata: { faqs: "z".repeat(5000) } }],
} as unknown as SitemapProduct;

describe("slimSitemapProduct (issue 1098)", () => {
  it("keeps only the fields the sitemaps, menu and brand pages read", () => {
    expect(slimSitemapProduct(raw)).toEqual({
      handle: "dahua-nvr",
      updated_at: "2026-12-13T00:00:00Z",
      thumbnail: "https://media.shop.test/p.jpg",
      brand: { handle: "dahua" },
      metadata: { seo_noindex: true, needs_photo: false },
      categories: [{ id: "pcat_1" }],
    });
    expect(JSON.stringify(slimSitemapProduct(raw)).length).toBeLessThan(300);
  });

  it("gives the same noindex answer as the full record", () => {
    for (const metadata of [{}, { needs_photo: true }, { seo_noindex: true }, null]) {
      for (const thumbnail of [null, "https://media.shop.test/p.jpg"]) {
        const p = { ...raw, metadata, thumbnail };
        expect(productNoindex(slimSitemapProduct(p))).toBe(productNoindex(p));
      }
    }
  });

  it("drops empty fields instead of inventing them", () => {
    expect(slimSitemapProduct({ handle: "a" })).toEqual({ handle: "a" });
  });

  it("keeps a compact spec map only when the product has attribute values", () => {
    expect(
      slimSitemapProduct({
        handle: "bullet-4mp",
        attribute_values: [
          {
            value_number: "4",
            attribute: { key: "resolution_mp" },
          },
        ],
      }),
    ).toEqual({ handle: "bullet-4mp", attrs: { resolution_mp: ["4"] } });
  });
});

describe("SITEMAP_FIELDS (issue 1098)", () => {
  it("pins the product index read: Medusa drops narrower category or metadata fields (issue 735)", async () => {
    const { SITEMAP_FIELDS } = await import("../src/lib/data/products.ts");
    expect(SITEMAP_FIELDS).toBe(
      "handle,updated_at,thumbnail,metadata,*categories,+brand.handle,+attribute_values.value_text,+attribute_values.value_list,+attribute_values.value_number,+attribute_values.value_bool,+attribute_values.attribute.key",
    );
  });
});
