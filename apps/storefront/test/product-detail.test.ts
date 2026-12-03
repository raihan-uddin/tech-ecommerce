import { describe, expect, it } from "vitest";
import {
  productJsonLd,
  seoName,
  similarInStock,
  specRows,
  toProductDetail,
  type ProductDetailRecord,
} from "../src/lib/catalog/product-detail.ts";
import type { CardProduct } from "../src/lib/catalog/products.ts";

const base = (over: Partial<ProductDetailRecord> = {}): ProductDetailRecord => ({
  id: "prod_1",
  handle: "uniview-ipc3612lb-af28k-dl",
  title: "Uniview IPC3612LB-AF28K-DL 2MP Turret IP Camera",
  thumbnail: "https://media.shop.test/a.webp",
  images: [{ url: "https://media.shop.test/a.webp" }, { url: "https://media.shop.test/b.webp" }],
  description: "A 2MP turret camera.",
  categories: [{ id: "pcat_ip" }],
  brand: { name: "Uniview", handle: "uniview" },
  metadata: { model_number: "IPC3612LB-AF28K-DL", warranty: 24, key_specs: { Lens: "2.8 mm" } },
  variants: [
    {
      id: "variant_1",
      sku: "TME-1437",
      inventory_quantity: 10,
      manage_inventory: true,
      calculated_price: { calculated_amount: 2850, original_amount: 2850 },
      price_info: { call_for_price: false, card_amount: 2990 },
    },
  ],
  ...over,
});

describe("toProductDetail", () => {
  it("maps the buy box fields: price, card price, stock, SKU, model, photos without duplicates", () => {
    const p = toProductDetail(base(), "en");
    expect(p).toMatchObject({
      price: 2850,
      card: 2990,
      stock: "in_stock",
      quantity: 10,
      sku: "TME-1437",
      model: "IPC3612LB-AF28K-DL",
      warrantyMonths: 24,
      variantId: "variant_1",
      perMetre: false,
      noindex: false,
      path: "/uniview-ipc3612lb-af28k-dl",
    });
    expect(p.images).toEqual(["https://media.shop.test/a.webp", "https://media.shop.test/b.webp"]);
  });

  it("call for price: no price and no card price", () => {
    const record = base();
    record.variants![0]!.price_info = { call_for_price: true, card_amount: 2990 };
    const p = toProductDetail(record, "en");
    expect(p.price).toBeNull();
    expect(p.card).toBeUndefined();
  });

  it("card price only when set and above the cash price", () => {
    const record = base();
    record.variants![0]!.price_info = { call_for_price: false, card_amount: null };
    expect(toProductDetail(record, "en").card).toBeUndefined();
  });

  it("needs_photo: no images and noindex", () => {
    const p = toProductDetail(base({ metadata: { needs_photo: true } }), "en");
    expect(p.images).toEqual([]);
    expect(p.noindex).toBe(true);
  });

  it("seo_noindex is noindex", () => {
    expect(toProductDetail(base({ metadata: { seo_noindex: true } }), "en").noindex).toBe(true);
  });

  it("per-metre products (metadata.unit = m)", () => {
    expect(
      toProductDetail(base({ metadata: { unit: "m", sell_by_length: true } }), "en").perMetre,
    ).toBe(true);
  });

  it("low stock is 1-3 units, out of stock at 0", () => {
    const at = (n: number) => {
      const r = base();
      r.variants![0]!.inventory_quantity = n;
      return toProductDetail(r, "en").stock;
    };
    expect([at(0), at(2), at(4)]).toEqual(["out_of_stock", "low_stock", "in_stock"]);
  });
});

describe("specRows", () => {
  const record = base({
    metadata: { key_specs: { Resolution: "2MP", Lens: "2.8 mm", Bad: { x: 1 } } },
    attribute_values: [
      {
        value_number: "2",
        attribute: {
          key: "resolution_mp",
          label: { en: "Resolution", bn: "রেজোলিউশন" },
          unit: "MP",
        },
      },
      { value_bool: true, attribute: { key: "audio", label: { en: "Audio" } } },
      { value_list: ["12v", "poe"], attribute: { key: "power", label: { en: "Power" } } },
      {
        value_number: "2.8",
        attribute: { key: "lens_mm", label: { en: "Lens size" }, unit: "mm" },
      },
    ],
  });

  it("typed attributes first (with unit), then key_specs not already listed", () => {
    expect(specRows(record, "en")).toEqual([
      { label: "Resolution", value: "2 MP" },
      { label: "Audio", value: null, bool: true },
      { label: "Power", value: "12v, poe" },
      { label: "Lens size", value: "2.8 mm" },
      { label: "Lens", value: "2.8 mm" },
    ]);
  });

  it("Bangla attribute labels on /bn, English values", () => {
    expect(specRows(record, "bn")[0]).toEqual({ label: "রেজোলিউশন", value: "2 MP" });
  });
});

describe("productJsonLd", () => {
  const opts = { url: "https://shop.test/x", imageBase: "https://shop.test", seller: "Shop" };

  it("Product + Offer with BDT price, availability, condition, brand, sku, mpn", () => {
    const ld = productJsonLd(toProductDetail(base(), "en"), opts);
    expect(ld).toMatchObject({
      "@type": "Product",
      sku: "TME-1437",
      mpn: "IPC3612LB-AF28K-DL",
      brand: { "@type": "Brand", name: "Uniview" },
      offers: {
        "@type": "Offer",
        price: 2850,
        priceCurrency: "BDT",
        availability: "https://schema.org/InStock",
        itemCondition: "https://schema.org/NewCondition",
      },
    });
    expect(ld).not.toHaveProperty("aggregateRating");
  });

  it("out of stock: OutOfStock availability", () => {
    const r = base();
    r.variants![0]!.inventory_quantity = 0;
    expect(productJsonLd(toProductDetail(r, "en"), opts).offers?.availability).toBe(
      "https://schema.org/OutOfStock",
    );
  });

  it("call for price: no Offer", () => {
    const r = base();
    r.variants![0]!.price_info = { call_for_price: true };
    expect(productJsonLd(toProductDetail(r, "en"), opts)).not.toHaveProperty("offers");
  });

  it("relative image URLs become absolute", () => {
    const p = { ...toProductDetail(base(), "en"), images: ["/brand/a.svg"] };
    expect(productJsonLd(p, opts).image).toEqual(["https://shop.test/brand/a.svg"]);
  });
});

describe("seoName", () => {
  it("brand + model, without repeating the brand", () => {
    const p = toProductDetail(base(), "en");
    expect(seoName(p)).toBe("Uniview IPC3612LB-AF28K-DL");
    expect(seoName({ ...p, model: "Uniview X1" })).toBe("Uniview X1");
    expect(seoName({ ...p, model: null })).toBe(p.title);
  });
});

describe("similarInStock", () => {
  const card = (id: string, price: number | null, stock: CardProduct["stock"]): CardProduct => ({
    id,
    path: `/${id}`,
    title: id,
    image: null,
    price,
    stock,
    specs: [],
    noindex: false,
    featured: false,
    createdAt: "",
  });

  it("never this product or out-of-stock ones; closest price first", () => {
    const list = [
      card("self", 3000, "in_stock"),
      card("far", 9000, "in_stock"),
      card("out", 3000, "out_of_stock"),
      card("near", 3100, "low_stock"),
      card("cfp", null, "in_stock"),
    ];
    expect(similarInStock(list, { id: "self", price: 3000 }, 3).map((c) => c.id)).toEqual([
      "near",
      "far",
      "cfp",
    ]);
  });
});
