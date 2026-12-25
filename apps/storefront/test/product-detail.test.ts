import { describe, expect, it } from "vitest";
import {
  availability,
  keySpecs,
  canAddToCart,
  enumDisplay,
  productJsonLd,
  seoName,
  sharedSpecs,
  similarInStock,
  similarReason,
  specHeader,
  specRows,
  successorRedirectPath,
  toProductDetail,
  type ProductDetail,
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
  // Store API after #712: computed state only, no inventory_quantity in the payload.
  stock_state: "in",
  variants: [
    {
      id: "variant_1",
      sku: "TME-1437",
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

  it("the thumbnail is never an extra photo: one image gives one photo", () => {
    // The loader's thumbnail is a smaller file of the first image, so its URL differs.
    const one = base({
      thumbnail: "https://media.shop.test/products/a-400.jpg",
      images: [{ url: "https://media.shop.test/products/a-1600.jpg" }],
    });
    expect(toProductDetail(one, "en").images).toEqual([
      "https://media.shop.test/products/a-1600.jpg",
    ]);
    const repeated = base({
      images: [
        { url: "https://media.shop.test/a.webp" },
        { url: "https://media.shop.test/a.webp" },
      ],
    });
    expect(toProductDetail(repeated, "en").images).toEqual(["https://media.shop.test/a.webp"]);
    // A thumbnail without images (staff set only the thumbnail) is still shown.
    expect(toProductDetail(base({ images: [] }), "en").images).toEqual([
      "https://media.shop.test/a.webp",
    ]);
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

  it("stock from stock_state: out, low (with the count), in", () => {
    expect(toProductDetail(base({ stock_state: "out" }), "en").stock).toBe("out_of_stock");
    expect(toProductDetail(base({ stock_state: "low", low_stock_qty: 2 }), "en")).toMatchObject({
      stock: "low_stock",
      quantity: 2,
    });
    expect(toProductDetail(base(), "en").stock).toBe("in_stock");
  });
});

describe("canAddToCart", () => {
  it("payload with stock_state in and no inventory_quantity: Add to cart is shown", () => {
    const record = base({ stock_state: "in" });
    expect(record.variants![0]).not.toHaveProperty("inventory_quantity");
    expect(canAddToCart(toProductDetail(record, "en"))).toBe(true);
  });

  it("no stock_state at all: unknown (no badge), never out of stock, Add to cart allowed", () => {
    const p = toProductDetail(base({ stock_state: undefined }), "en");
    expect(p.stock).toBeNull();
    expect(canAddToCart(p)).toBe(true);
    // JSON-LD makes no availability claim either.
    const ld = productJsonLd(p, {
      url: "https://shop.test/x",
      imageBase: "https://shop.test",
      seller: "Shop",
    });
    expect(ld?.offers).not.toHaveProperty("availability");
  });

  it("low stock still sells; out of stock and call for price do not", () => {
    expect(canAddToCart(toProductDetail(base({ stock_state: "low" }), "en"))).toBe(true);
    expect(canAddToCart(toProductDetail(base({ stock_state: "out" }), "en"))).toBe(false);
    const cfp = base();
    cfp.variants![0]!.price_info = { call_for_price: true };
    expect(canAddToCart(toProductDetail(cfp, "en"))).toBe(false);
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

  it("what a lock does in a power cut stays off the page until its wording is approved (issue 606)", () => {
    const lock = base({
      metadata: {},
      attribute_values: [
        {
          value_text: "fail_safe",
          attribute: { key: "lock_fail_mode", label: { en: "Door in a power cut" }, type: "enum" },
        },
        { value_text: "lock", attribute: { key: "door_part", label: { en: "Part of a door" } } },
        { value_text: "u", attribute: { key: "bracket_type", label: { en: "Bracket type" } } },
      ],
    });
    expect(specRows(lock, "en").map((r) => r.label)).toEqual(["Bracket type"]);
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

  it("spec labels without Bangla use the glossary terms on /bn; unknown labels stay English", () => {
    const r = base({
      metadata: { key_specs: { Compression: "H.265", "Bitrate (estimate)": "4 Mbps", Zoom: "4x" } },
      attribute_values: [
        { value_text: "ip", attribute: { key: "signal", label: { en: "Signal", bn: "" } } },
        { value_bool: true, attribute: { key: "audio", label: { en: "Audio" } } },
      ],
    });
    expect(specRows(r, "bn").map((row) => row.label)).toEqual([
      "সিগন্যাল",
      "অডিও",
      "কম্প্রেশন",
      "বিটরেট (আনুমানিক)",
      "Zoom",
    ]);
    expect(specRows(r, "en").map((row) => row.label)).toEqual([
      "Signal",
      "Audio",
      "Compression",
      "Bitrate (estimate)",
      "Zoom",
    ]);
  });

  it("an enum value without an option label prints in display case, never the raw key", () => {
    const r = base({
      metadata: {},
      attribute_values: [
        { value_text: "ip", attribute: { key: "signal", label: { en: "Signal" }, type: "enum" } },
        { value_text: "IP67", attribute: { key: "note", label: { en: "Note" }, type: "text" } },
      ],
    });
    expect(specRows(r, "en")).toEqual([
      { label: "Signal", value: "IP" },
      { label: "Note", value: "IP67" },
    ]);
    expect(enumDisplay("hd_analog")).toBe("HD analog");
    expect(enumDisplay("indoor")).toBe("Indoor");
    expect(enumDisplay("H.265+")).toBe("H.265+");
  });

  it("enum and enum_multi values use the option labels", () => {
    const opts = [
      { value: "hd_analog", label: { en: "HD analog", bn: "HD অ্যানালগ" } },
      { value: "poe", label: { en: "PoE" } },
      { value: "12v", label: { en: "12V DC" } },
    ];
    const r = base({
      metadata: {},
      attribute_values: [
        {
          value_text: "hd_analog",
          attribute: { key: "signal", label: { en: "Signal" }, options: opts },
        },
        {
          value_list: ["12v", "poe", "solar"],
          attribute: { key: "power", label: { en: "Power" }, options: opts },
        },
      ],
    });
    expect(specRows(r, "en")).toEqual([
      { label: "Signal", value: "HD analog" },
      { label: "Power", value: "12V DC, PoE, Solar" },
    ]);
    expect(specRows(r, "bn")[0]).toEqual({ label: "সিগন্যাল", value: "HD অ্যানালগ" });
  });
});

describe("specRows: spec table groups (issue 1500)", () => {
  type Group = { key: string; label: { en: string; bn?: string }; rank: number };
  const image: Group = { key: "image", label: { en: "Image", bn: "ছবি" }, rank: 10 };
  const lens: Group = { key: "lens", label: { en: "Lens" }, rank: 20 };
  const attr = (key: string, en: string, spec_group?: Group | null) => ({
    value_text: `${key} value`,
    attribute: { key, label: { en }, type: "text", spec_group },
  });
  const record = base({
    metadata: { key_specs: { Housing: "Metal" } },
    attribute_values: [
      attr("focal", "Focal length", lens),
      attr("colour", "Colour"),
      attr("sensor", "Sensor", image),
      attr("aperture", "Aperture", lens),
      attr("frame_rate", "Frame rate", image),
    ],
  });

  it("groups by rank, each group's rows in order; then ungrouped rows; key_specs last", () => {
    expect(specRows(record, "en").map((r) => [r.label, r.group?.label])).toEqual([
      ["Sensor", "Image"],
      ["Frame rate", "Image"],
      ["Focal length", "Lens"],
      ["Aperture", "Lens"],
      ["Colour", undefined],
      ["Housing", undefined],
    ]);
    expect(specRows(record, "en")[0]!.group).toEqual({ key: "image", label: "Image", rank: 10 });
  });

  it("group labels in বাংলা on /bn, English when the group has no Bangla", () => {
    expect(specRows(record, "bn").map((r) => r.group?.label)).toEqual([
      "ছবি",
      "ছবি",
      "Lens",
      "Lens",
      undefined,
      undefined,
    ]);
  });

  it("two attributes that disagree on a group's label or rank: the first one seen wins", () => {
    const r = base({
      metadata: {},
      attribute_values: [
        attr("sensor", "Sensor", image),
        attr("focal", "Focal length", lens),
        attr("frame_rate", "Frame rate", { key: "image", label: { en: "Picture" }, rank: 99 }),
      ],
    });
    expect(specRows(r, "en").map((row) => [row.label, row.group])).toEqual([
      ["Sensor", { key: "image", label: "Image", rank: 10 }],
      ["Frame rate", { key: "image", label: "Image", rank: 10 }],
      ["Focal length", { key: "lens", label: "Lens", rank: 20 }],
    ]);
  });

  it("header rows: each group where it starts, then Other before the ungrouped rows", () => {
    const headers = (locale: "en" | "bn", other: string) => {
      const rows = specRows(record, locale);
      return rows.map((_, i) => specHeader(rows, i, other));
    };
    // Sensor, Frame rate (Image) · Focal length, Aperture (Lens) · Colour, Housing (no group).
    expect(headers("en", "Other")).toEqual(["Image", null, "Lens", null, "Other", null]);
    expect(headers("bn", "অন্যান্য")).toEqual(["ছবি", null, "Lens", null, "অন্যান্য", null]);
  });

  it("header rows: only groups, so no Other", () => {
    const r = base({ metadata: {}, attribute_values: [attr("sensor", "Sensor", image)] });
    const rows = specRows(r, "en");
    expect(rows.map((_, i) => specHeader(rows, i, "Other"))).toEqual(["Image"]);
  });

  it("no groups: the rows exactly as before, in their own order", () => {
    const r = base({
      metadata: { key_specs: { Housing: "Metal" } },
      attribute_values: [attr("focal", "Focal length", null), attr("colour", "Colour")],
    });
    expect(specRows(r, "en")).toEqual([
      { label: "Focal length", value: "focal value" },
      { label: "Colour", value: "colour value" },
      { label: "Housing", value: "Metal" },
    ]);
    // ...and no header rows at all, not even Other.
    const rows = specRows(r, "en");
    expect(rows.map((_, i) => specHeader(rows, i, "Other"))).toEqual([null, null, null]);
  });
});

describe("productJsonLd", () => {
  const opts = { url: "https://shop.test/x", imageBase: "https://shop.test", seller: "Shop" };
  // One variant: a single Offer (several variants give a list, test/variants.test.ts).
  const offer = (p: ProductDetail) => [productJsonLd(p, opts)!.offers].flat()[0]!;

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
    const r = base({ stock_state: "out" });
    expect(offer(toProductDetail(r, "en")).availability).toBe("https://schema.org/OutOfStock");
  });

  it("discontinued by the maker: flagged; Discontinued availability only once sold out", () => {
    const meta = { metadata: { manufacturer_discontinued: true } };
    const selling = toProductDetail(base(meta), "en");
    expect(selling.discontinued).toBe(true);
    expect(offer(selling).availability).toBe("https://schema.org/InStock");
    const soldOut = toProductDetail(base({ ...meta, stock_state: "out" }), "en");
    expect(offer(soldOut).availability).toBe("https://schema.org/Discontinued");
    expect(toProductDetail(base(), "en").discontinued).toBe(false);
  });

  it("call for price: no Product JSON-LD at all (no Offer = Rich Results error)", () => {
    const r = base();
    r.variants![0]!.price_info = { call_for_price: true };
    expect(productJsonLd(toProductDetail(r, "en"), opts)).toBeNull();
  });

  it("relative image URLs become absolute", () => {
    const p = { ...toProductDetail(base(), "en"), images: ["/brand/a.svg"] };
    expect(productJsonLd(p, opts)?.image).toEqual(["https://shop.test/brand/a.svg"]);
  });

  // Issue 304: GTIN and MPN set in the product SEO widget.
  it("a valid GTIN as gtin8/12/13/14 by its length; the staff MPN wins over the model", () => {
    const meta = (extra: Record<string, unknown>) =>
      toProductDetail(base({ metadata: { ...base().metadata, ...extra } }), "en");
    expect(productJsonLd(meta({ gtin: "4006381333931", mpn: "DH-X1" }), opts)).toMatchObject({
      gtin13: "4006381333931",
      mpn: "DH-X1",
    });
    expect(productJsonLd(meta({ gtin: "036000291452" }), opts)).toMatchObject({
      gtin12: "036000291452",
    });
    const wrong = productJsonLd(meta({ gtin: "4006381333932" }), opts)!;
    expect(Object.keys(wrong).filter((k) => k.startsWith("gtin"))).toEqual([]);
  });
});

describe("canonical override and Merchant Center switch (issue 304)", () => {
  const detail = (extra: Record<string, unknown>) =>
    toProductDetail(base({ metadata: { ...base().metadata, ...extra } }), "en");

  it("a path on this site is the canonical; anything else is ignored", () => {
    expect(detail({ canonical_url: "/uniview-ipc3612" }).canonicalPath).toBe("/uniview-ipc3612");
    for (const v of ["https://evil.example/x", "//evil/x", "/a?x=1", 5]) {
      expect(detail({ canonical_url: v }).canonicalPath).toBeNull();
    }
    expect(detail({}).canonicalPath).toBeNull();
  });

  it("only an explicit false keeps it out of the feeds", () => {
    expect(detail({ merchant_feed: false }).merchantFeedOff).toBe(true);
    expect(detail({ merchant_feed: true }).merchantFeedOff).toBe(false);
    expect(detail({}).merchantFeedOff).toBe(false);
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
    perMetre: false,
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

describe("keySpecs and sharedSpecs (the reason line under a similar product)", () => {
  it("keySpecs keeps text and number values only", () => {
    expect(
      keySpecs({ metadata: { key_specs: { Lens: " 2.8 mm ", Channels: 8, Empty: "", Odd: {} } } }),
    ).toEqual({ Lens: "2.8 mm", Channels: "8" });
    expect(keySpecs({ metadata: null })).toEqual({});
  });

  it("names only specs both products have with the same value", () => {
    const self = { Resolution: "2MP", Lens: "2.8 mm", Audio: "Yes", Channels: "8", WiFi: "No" };
    expect(
      sharedSpecs(
        self,
        { Resolution: "4MP", Lens: "2.8 MM", Audio: "yes", Channels: "8", WiFi: "No" },
        5,
      ),
    ).toEqual(["2.8 mm", "Audio", "Channels 8"]);
    expect(sharedSpecs(self, { Resolution: "4MP" }, 5)).toEqual([]);
    expect(sharedSpecs(self, self, 2)).toEqual(["2MP", "2.8 mm"]);
  });
});

describe("similarReason", () => {
  const text = { sameBrand: "Same brand", sameSpecs: (specs: string) => `Same ${specs}` };
  const self = {
    brand: { name: "Dahua", handle: "dahua" },
    keySpecs: { Resolution: "2MP", Lens: "2.8 mm" },
  };
  const other = (brand: string, key_specs: Record<string, string>) => ({
    brand: { handle: brand },
    metadata: { key_specs },
  });

  it("same brand: says so, then the shared specs", () => {
    expect(similarReason(self, other("dahua", { Resolution: "2MP", Lens: "4 mm" }), 2, text)).toBe(
      "Same brand · 2MP",
    );
    expect(similarReason(self, other("dahua", {}), 2, text)).toBe("Same brand");
  });

  it("another brand: only the shared specs, or no line at all", () => {
    expect(similarReason(self, other("uniview", { Lens: "2.8 mm" }), 2, text)).toBe("Same 2.8 mm");
    expect(similarReason(self, other("uniview", { Lens: "4 mm" }), 2, text)).toBeNull();
    // No brand on either side is not "the same brand".
    expect(similarReason({ ...self, brand: null }, { metadata: null }, 2, text)).toBeNull();
  });
});

describe("discontinued availability and successor redirect (issue 179)", () => {
  it("maps discontinued availability to Discontinued only when out of stock", () => {
    expect(availability("out_of_stock", true)).toBe("https://schema.org/Discontinued");
    expect(availability("out_of_stock", false)).toBe("https://schema.org/OutOfStock");
    expect(availability("in_stock", true)).toBe("https://schema.org/InStock");
    expect(availability("low_stock", true)).toBe("https://schema.org/InStock");
  });

  it("redirects only when discontinued, flag set, and published non-redirecting successor exists", () => {
    const prod = {
      id: "prod_old",
      discontinued: true,
      successorId: "prod_new",
      redirectToSuccessor: true,
    };
    const successor = {
      id: "prod_new",
      handle: "newer-model",
      title: "Newer Model",
      redirectToSuccessor: false,
    };

    expect(successorRedirectPath(prod, successor, "en")).toBe("/newer-model");
    expect(successorRedirectPath(prod, successor, "bn")).toBe("/bn/newer-model");

    // Any missing condition suppresses the redirect.
    expect(successorRedirectPath({ ...prod, discontinued: false }, successor, "en")).toBeNull();
    expect(
      successorRedirectPath({ ...prod, redirectToSuccessor: false }, successor, "en"),
    ).toBeNull();
    expect(successorRedirectPath({ ...prod, successorId: null }, successor, "en")).toBeNull();
    expect(successorRedirectPath(prod, null, "en")).toBeNull();
    expect(
      successorRedirectPath(
        { ...prod, successorId: "prod_old" },
        { ...successor, id: "prod_old" },
        "en",
      ),
    ).toBeNull();
    expect(
      successorRedirectPath(prod, { ...successor, redirectToSuccessor: true }, "en"),
    ).toBeNull();
    // Unsafe handles never redirect (issue 179 review L3).
    for (const bad of ["//evil.com", "../admin", "foo/bar", "UPPER", ""]) {
      expect(successorRedirectPath(prod, { ...successor, handle: bad }, "en")).toBeNull();
    }
  });
});
