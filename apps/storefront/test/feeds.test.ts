import { textChars } from "@technova/clients/content-rules";
import { describe, expect, it } from "vitest";
import type { CategoryRecord } from "../src/lib/catalog/categories.ts";
import { toProductDetail, type ProductDetailRecord } from "../src/lib/catalog/product-detail.ts";
import {
  feedItem,
  feedShipping,
  googleFeedXml,
  META_COLUMNS,
  metaFeedCsv,
  slimFeedProduct,
  summarizeFeed,
  type FeedItem,
} from "../src/lib/feeds.ts";

// Product feeds (epic 501, issues 504 and 510): only products the shop can describe honestly,
// with the product page's own price and availability.

const origin = "https://shop.test";

const cat = (over: Partial<CategoryRecord> & Pick<CategoryRecord, "id" | "handle" | "name">) =>
  ({ parent_category_id: null, metadata: null, ...over }) as CategoryRecord;
const categoryList = [
  cat({
    id: "pcat_cctv",
    handle: "cctv-camera",
    name: "CCTV Camera",
    metadata: { google_product_category: "362" },
  }),
  cat({ id: "pcat_ip", handle: "ip-camera", name: "IP Camera", parent_category_id: "pcat_cctv" }),
  cat({ id: "pcat_nvr", handle: "nvr", name: "NVR", metadata: { google_product_category: "390" } }),
];
const ctx = {
  origin,
  categories: new Map(categoryList.map((c) => [c.id, c])),
  categoryHandles: new Set(categoryList.map((c) => c.handle)),
};

const base = (over: Partial<ProductDetailRecord> = {}): ProductDetailRecord => ({
  id: "prod_1",
  handle: "uniview-ipc3612lb-af28k-dl",
  title: "Uniview IPC3612LB-AF28K-DL 2MP Turret IP Camera",
  thumbnail: "https://media.shop.test/a.webp",
  images: [{ url: "https://media.shop.test/a.webp" }, { url: "https://media.shop.test/b.webp" }],
  description: "A 2MP turret camera.",
  categories: [{ id: "pcat_cctv" }, { id: "pcat_ip" }],
  brand: { name: "Uniview", handle: "uniview" },
  metadata: {
    model_number: "IPC3612LB-AF28K-DL",
    key_specs: { Resolution: "2MP", Lens: "2.8 mm" },
  },
  stock_state: "in",
  variants: [
    {
      id: "variant_1",
      sku: "SKU-1437",
      calculated_price: { calculated_amount: 2850, original_amount: 2850 },
      price_info: { call_for_price: false },
    },
  ],
  ...over,
});

function taken(p: ProductDetailRecord, context = ctx): FeedItem {
  const result = feedItem(p, context);
  if ("reason" in result) throw new Error(result.reason);
  return result.item;
}

describe("feedItem", () => {
  it("fills every field from the product page's reading", () => {
    expect(feedItem(base(), ctx)).toEqual({
      item: {
        id: "prod_1",
        title: "Uniview IPC3612LB-AF28K-DL 2MP Turret IP Camera",
        description: "A 2MP turret camera.",
        link: "https://shop.test/uniview-ipc3612lb-af28k-dl",
        imageLink: "https://media.shop.test/a.webp",
        additionalImageLinks: ["https://media.shop.test/b.webp"],
        price: 2850,
        inStock: true,
        brand: "Uniview",
        mpn: "IPC3612LB-AF28K-DL",
        // The sub-category has none of its own: the parent's.
        googleCategory: "362",
        productType: "CCTV Camera > IP Camera",
        specs: [
          ["Resolution", "2MP"],
          ["Lens", "2.8 mm"],
        ],
      },
    });
  });

  it("price and availability equal the product page for a sample of products", () => {
    const states = ["in", "low", "out"] as const;
    for (let n = 0; n < 50; n++) {
      const amount = 1000 + n * 37;
      const sale = n % 5 === 0;
      const p = base({
        id: `prod_${n}`,
        handle: `product-${n}`,
        stock_state: states[n % 3],
        variants: [
          {
            id: `variant_${n}`,
            calculated_price: {
              calculated_amount: amount,
              original_amount: sale ? amount + 500 : amount,
            },
          },
        ],
      });
      const page = toProductDetail(p, "en");
      const item = taken(p);
      expect(item.salePrice ?? item.price).toBe(page.price);
      expect(item.salePrice !== undefined ? item.price : undefined).toBe(page.compareAt);
      expect(item.inStock).toBe(page.stock !== "out_of_stock");
    }
  });

  it("low stock is in stock; out of stock is listed as out of stock, not hidden", () => {
    expect(taken(base({ stock_state: "low", low_stock_qty: 2 })).inStock).toBe(true);
    expect(taken(base({ stock_state: "out" })).inStock).toBe(false);
  });

  it("a sale: the previous price is the price and the page's price the sale price", () => {
    const item = taken(
      base({
        variants: [
          { id: "v", calculated_price: { calculated_amount: 2500, original_amount: 2850 } },
        ],
      }),
    );
    expect(item).toMatchObject({ price: 2850, salePrice: 2500 });
  });

  it.each([
    [
      "call for price",
      {
        variants: [
          {
            id: "v",
            calculated_price: { calculated_amount: 100 },
            price_info: { call_for_price: true },
          },
        ],
      },
      "call_for_price",
    ],
    ["no price", { variants: [{ id: "v" }] }, "no_price"],
    ["no photo", { thumbnail: null, images: [] }, "no_photo"],
    ["photo still needed", { metadata: { needs_photo: true } }, "no_photo"],
    ["unchecked copy (noindex)", { metadata: { seo_noindex: true } }, "noindex"],
    ["no description", { description: "  " }, "no_description"],
    ["unknown stock", { stock_state: null }, "unknown_stock"],
    ["a handle a category owns", { handle: "nvr" }, "category_handle"],
    [
      "several variants",
      {
        variants: [
          { id: "a", calculated_price: { calculated_amount: 100 } },
          { id: "b", calculated_price: { calculated_amount: 200 } },
        ],
      },
      "several_variants",
    ],
    [
      "priced per metre",
      {
        variants: [
          {
            id: "v",
            calculated_price: { calculated_amount: 40 },
            sale_unit: { sold_by: "metre", min: 1, step: 1 },
          },
        ],
      },
      "per_metre",
    ],
  ] as [string, Partial<ProductDetailRecord>, string][])(
    "leaves out a product with %s",
    (_, over, reason) => {
      expect(feedItem(base(over), ctx)).toEqual({ reason });
    },
  );

  it("GTIN only when it is a real GTIN; MPN falls back to the model number", () => {
    expect(taken(base({ metadata: { gtin: "6941264086710", mpn: "X1" } }))).toMatchObject({
      gtin: "6941264086710",
      mpn: "X1",
    });
    expect(taken(base({ metadata: { gtin: "n/a" } })).gtin).toBeUndefined();
    // A wrong check digit is not a GTIN (issue 304): Merchant Center would refuse the item.
    expect(taken(base({ metadata: { gtin: "6941264086712" } })).gtin).toBeUndefined();
  });

  it("a product staff kept out of Merchant Center is in neither feed (issue 304)", () => {
    expect(feedItem(base({ metadata: { merchant_feed: false } }), ctx)).toEqual({
      reason: "merchant_feed_off",
    });
    expect(taken(base({ metadata: { merchant_feed: true } })).id).toBe("prod_1");
  });

  it("a category's own Google category wins over its parent's; none set: left out", () => {
    expect(taken(base({ categories: [{ id: "pcat_nvr" }] }))).toMatchObject({
      googleCategory: "390",
      productType: "NVR",
    });
    const noGoogle = {
      ...ctx,
      categories: new Map([["pcat_x", cat({ id: "pcat_x", handle: "x", name: "X" })]]),
    };
    expect(
      taken(base({ categories: [{ id: "pcat_x" }] }), noGoogle).googleCategory,
    ).toBeUndefined();
  });

  it("relative photo URLs become absolute; long titles are cut to 150 characters", () => {
    const item = taken(
      base({
        title: "A".repeat(200),
        thumbnail: "/media/a.webp",
        images: [{ url: "/media/a.webp" }],
      }),
    );
    expect(item.imageLink).toBe("https://shop.test/media/a.webp");
    expect(item.title).toHaveLength(150);
  });

  // Google's product data specification: values must be within these limits.
  it("keeps every value within Merchant Center's limits", () => {
    const specs = Object.fromEntries(
      Array.from({ length: 120 }, (_, i) => [`Spec ${i}`, i === 0 ? "v".repeat(1200) : "x"]),
    );
    const item = taken(
      base({
        brand: { name: "B".repeat(90), handle: "b" },
        images: [
          { url: "https://media.shop.test/a.webp" },
          { url: `https://media.shop.test/${"p".repeat(2100)}.webp` },
          { url: "https://media.shop.test/c.webp" },
        ],
        metadata: { model_number: "M".repeat(71), key_specs: { ...specs, ["N".repeat(141)]: "y" } },
      }),
    );
    expect(item.brand).toHaveLength(70);
    // A model number too long for an MPN is left out, not cut: a cut code is a wrong code.
    expect(item.mpn).toBeUndefined();
    expect(item.additionalImageLinks).toEqual(["https://media.shop.test/c.webp"]);
    expect(item.specs).toHaveLength(100);
    expect(item.specs[0]![1]).toHaveLength(1000);
    expect(item.specs.every(([name]) => name.length <= 140)).toBe(true);
    // The code exists, it is only too long to send: the item does not say there is none.
    const xml = (i: FeedItem) => googleFeedXml([i], { title: "Shop", link: "https://shop.test" });
    expect(xml(item)).not.toContain("identifier_exists");
    expect(xml(taken(base({ metadata: { mpn: "M".repeat(71) } })))).not.toContain(
      "identifier_exists",
    );
    // A product with no code at all still says so.
    expect(xml(taken(base({ metadata: {} })))).toContain(
      "<g:identifier_exists>no</g:identifier_exists>",
    );
    // A model number that fits still stands in for the MPN.
    expect(taken(base({ metadata: { model_number: "M".repeat(70) } })).mpn).toHaveLength(70);
  });

  it("cuts long Bangla text between clusters, at any offset", () => {
    const text = "ক্ষুদ্র নিরাপত্তা ক্যামেরা স্ট্যান্ড ".repeat(200);
    const chars = textChars(text);
    const ends = new Set<number>();
    chars.reduce((at, char) => (ends.add(at + char.length), at + char.length), 0);
    for (let pad = 0; pad < 40; pad++) {
      const item = taken(
        base({ title: "x".repeat(pad) + text, description: "x".repeat(pad) + text }),
      );
      for (const [value, max] of [
        [item.title, 150],
        [item.description, 5000],
      ] as const) {
        expect(value.length).toBeLessThanOrEqual(max);
        expect(value.endsWith("…")).toBe(true);
        const kept = value.slice(pad, -1);
        expect(text.startsWith(kept)).toBe(true);
        expect(ends.has(kept.length)).toBe(true);
      }
    }
  });

  it("never leaves half an emoji at the cut, and keeps text that fits", () => {
    for (let pad = 140; pad <= 150; pad++) {
      const { title } = taken(base({ title: `${"x".repeat(pad)}📷👨‍👩‍👧 camera` }));
      expect(title.isWellFormed()).toBe(true);
      expect(title.length).toBeLessThanOrEqual(150);
      expect(title).toMatch(/^x+(📷(👨‍👩‍👧)?)?…$/u);
    }
    const fits = `${"x".repeat(148)}📷`;
    expect(taken(base({ title: fits })).title).toBe(fits);
    expect(taken(base({ title: "ক্যামেরা" })).title).toBe("ক্যামেরা");
  });
});

describe("googleFeedXml", () => {
  it("an RSS 2.0 item with g: fields, escaped", () => {
    const item = taken(base({ title: "Cam <2MP> & more" }));
    const xml = googleFeedXml([item], { title: "Shop", link: origin });
    expect(xml).toContain('<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">');
    expect(xml).toContain("<g:title>Cam &lt;2MP&gt; &amp; more</g:title>");
    expect(xml).toContain("<g:price>2850.00 BDT</g:price>");
    expect(xml).toContain("<g:availability>in_stock</g:availability>");
    expect(xml).toContain("<g:condition>new</g:condition>");
    expect(xml).toContain("<g:google_product_category>362</g:google_product_category>");
    expect(xml).toContain("<g:product_type>CCTV Camera &gt; IP Camera</g:product_type>");
    expect(xml).toContain(
      "<g:product_detail><g:section_name>Key specs</g:section_name><g:attribute_name>Lens</g:attribute_name><g:attribute_value>2.8 mm</g:attribute_value></g:product_detail>",
    );
    expect(xml).not.toContain("identifier_exists");
    expect(xml).not.toContain("sale_price");
    expect(xml).not.toContain("<g:shipping>");
    expect(xml).not.toContain("sale_price_effective_date");
    expect(xml).not.toContain("preorder");
  });

  it("out of stock, a sale price, and no manufacturer code", () => {
    const item = taken(
      base({
        stock_state: "out",
        metadata: {},
        variants: [
          { id: "v", calculated_price: { calculated_amount: 900, original_amount: 1000 } },
        ],
      }),
    );
    const xml = googleFeedXml([item], { title: "Shop", link: origin });
    expect(xml).toContain("<g:availability>out_of_stock</g:availability>");
    expect(xml).toContain("<g:price>1000.00 BDT</g:price><g:sale_price>900.00 BDT</g:sale_price>");
    expect(xml).toContain("<g:identifier_exists>no</g:identifier_exists>");
    expect(xml).not.toContain("sale_price_effective_date");
  });

  it("adds inside and outside Dhaka shipping, including a free zone", () => {
    const item = taken(base());
    const xml = googleFeedXml([item], { title: "Shop", link: origin }, { inside: 0, outside: 120 });
    expect(xml).toContain(
      "<g:shipping><g:country>BD</g:country><g:service>Inside Dhaka</g:service><g:price>0.00 BDT</g:price></g:shipping>",
    );
    expect(xml).toContain(
      "<g:shipping><g:country>BD</g:country><g:service>Outside Dhaka</g:service><g:price>120.00 BDT</g:price></g:shipping>",
    );
    expect(xml).not.toContain("sale_price_effective_date");
  });

  it("drops characters XML does not allow", () => {
    const item = taken(base({ description: "Bad\u0001 char" }));
    expect(googleFeedXml([item], { title: "Shop", link: origin })).toContain(
      "<g:description>Bad char</g:description>",
    );
  });
});

describe("metaFeedCsv", () => {
  it("Meta's columns, quoted where needed", () => {
    const item = taken(base({ description: 'Says "hi", twice\nline two' }));
    const [header, row, end] = metaFeedCsv([item]).split("\r\n");
    expect(META_COLUMNS).not.toContain("shipping");
    expect(header).toBe(META_COLUMNS.join(","));
    expect(end).toBe("");
    expect(row).toBe(
      [
        "prod_1",
        "Uniview IPC3612LB-AF28K-DL 2MP Turret IP Camera",
        '"Says ""hi"", twice\nline two"',
        "in stock",
        "new",
        "2850.00 BDT",
        "",
        "https://shop.test/uniview-ipc3612lb-af28k-dl",
        "https://media.shop.test/a.webp",
        "https://media.shop.test/b.webp",
        "Uniview",
        "",
        "IPC3612LB-AF28K-DL",
        "362",
        "CCTV Camera > IP Camera",
      ].join(","),
    );
  });

  it("out of stock in Meta's wording", () => {
    const csv = metaFeedCsv([taken(base({ stock_state: "out" }))]);
    expect(csv).toContain(",out of stock,new,");
  });
});

describe("metaFeedCsv safety", () => {
  it("a cell starting with = + - @ is prefixed with a quote so it never runs as a formula", () => {
    const item = taken(base({ title: "=HYPERLINK(1)", description: "-48V PoE, 4 ports" }));
    const row = metaFeedCsv([item]).split("\r\n")[1]!;
    expect(row).toContain(",'=HYPERLINK(1),");
    expect(row).toContain(`,"'-48V PoE, 4 ports",`);
  });

  it("leaves out an extra photo whose URL contains a comma", () => {
    const item = taken(
      base({
        images: [
          { url: "https://media.shop.test/a.webp" },
          { url: "https://media.shop.test/b,c.webp" },
          { url: "https://media.shop.test/d.webp" },
        ],
      }),
    );
    const row = metaFeedCsv([item]).split("\r\n")[1]!;
    expect(row).toContain(",https://media.shop.test/d.webp,");
    expect(row).not.toContain("b,c.webp");
  });
});

describe("slimFeedProduct (issue 1098)", () => {
  // As the Store API returns it: whole category records (with their page text) and image rows.
  const raw = (over: Partial<ProductDetailRecord> = {}) =>
    base({
      images: [
        { url: "https://media.shop.test/a.webp", id: "img_1", rank: 0, metadata: null },
        { url: "https://media.shop.test/b.webp", id: "img_2", rank: 1, metadata: null },
      ] as unknown as ProductDetailRecord["images"],
      categories: [
        { id: "pcat_cctv", handle: "cctv-camera", metadata: { faqs: "x".repeat(10_000) } },
        { id: "pcat_ip", handle: "ip-camera", description: "y".repeat(2_000) },
      ] as unknown as ProductDetailRecord["categories"],
      ...over,
    });
  const samples = [
    raw(),
    raw({ categories: [] }),
    raw({ images: null }),
    raw({ stock_state: "out", metadata: { mpn: "M-1", gtin: "8901234567893" } }),
    raw({ description: "" }),
  ];

  it("keeps category ids and image URLs only", () => {
    const slim = slimFeedProduct(raw());
    expect(slim.categories).toEqual([{ id: "pcat_cctv" }, { id: "pcat_ip" }]);
    expect(slim.images).toEqual([
      { url: "https://media.shop.test/a.webp" },
      { url: "https://media.shop.test/b.webp" },
    ]);
    expect(JSON.stringify(slim).length).toBeLessThan(JSON.stringify(raw()).length / 10);
  });

  it("gives exactly the same feed items, XML and CSV as the full record", () => {
    const itemsOf = (list: ProductDetailRecord[]) =>
      list.flatMap((p) => {
        const result = feedItem(p, ctx);
        return "item" in result ? [result.item] : [];
      });
    const full = itemsOf(samples);
    const slim = itemsOf(samples.map(slimFeedProduct));
    expect(full.length).toBeGreaterThan(0);
    expect(slim).toEqual(full);
    expect(googleFeedXml(slim, { title: "Shop", link: origin })).toBe(
      googleFeedXml(full, { title: "Shop", link: origin }),
    );
    expect(metaFeedCsv(slim)).toBe(metaFeedCsv(full));
  });
});

describe("feed shipping and summary", () => {
  it("uses both zone fees, including 0, and omits shipping when either fee is missing", () => {
    expect(feedShipping({ inside: 0, outside: 120 })).toEqual({ inside: 0, outside: 120 });
    expect(feedShipping({ inside: 60, outside: 120, freeOver: 5000 } as never)).toEqual({
      inside: 60,
      outside: 120,
    });
    expect(feedShipping({ inside: 60 })).toBeNull();
    expect(feedShipping({ inside: 60, outside: -1 })).toBeNull();
    expect(feedShipping(undefined)).toBeNull();
  });

  it("counts each reason and records whether shipping is shown", () => {
    const summary = summarizeFeed(
      [base(), base({ id: "prod_2", handle: "nvr" }), base({ id: "prod_3", description: " " })],
      ctx,
      { inside: 60, outside: 120 },
    );
    expect(summary.included).toBe(1);
    expect(summary.items.map((item) => item.id)).toEqual(["prod_1"]);
    expect(summary.excluded.category_handle).toBe(1);
    expect(summary.excluded.no_description).toBe(1);
    expect(summary.excluded.no_photo).toBe(0);
    expect(summary).toMatchObject({
      shipping: "shown",
      inside: 60,
      outside: 120,
    });
    expect(summarizeFeed([base()], ctx, null)).toMatchObject({
      shipping: "missing",
      inside: null,
      outside: null,
      included: 1,
    });
  });
});
