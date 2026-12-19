import { isEnabled, listClients, loadClient } from "@technova/clients";
import { describe, expect, it } from "vitest";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };
import {
  productJsonLd,
  toProductDetail,
  withVariant,
  type ProductDetailRecord,
} from "../src/lib/catalog/product-detail.ts";
import {
  initialVariant,
  optionGroups,
  pageUrlWithoutHash,
  variantFor,
  variantIdFromLocation,
  variantInHash,
  type VariantChoice,
} from "../src/lib/catalog/variants.ts";
import { jsonLdProblems } from "./jsonld-rules.ts";

// Variant choice on the product page (issue 849).

const LENS = "opt_lens";
const COLOUR = "opt_colour";
const choice = (id: string, lens: string, colour: string, outOfStock = false): VariantChoice => ({
  id,
  options: { [LENS]: lens, [COLOUR]: colour },
  outOfStock,
});
// No white 4 mm camera; the black 2.8 mm one is out of stock.
const variants = [
  choice("a", "2.8 mm", "Black", true),
  choice("b", "2.8 mm", "White"),
  choice("c", "4 mm", "Black"),
];
const groups = [
  { id: LENS, title: "Lens", values: ["2.8 mm", "4 mm"] },
  { id: COLOUR, title: "Colour", values: ["Black", "White"] },
];
const [a, b, c] = variants as [VariantChoice, VariantChoice, VariantChoice];

describe("optionGroups", () => {
  const options = [
    {
      id: LENS,
      title: "Lens",
      values: [{ value: "2.8 mm" }, { value: "4 mm" }, { value: "6 mm" }],
    },
    { id: "opt_unused", title: "Kit", values: [{ value: "Camera only" }] },
  ];
  const withLens = (id: string, value: string) => ({ id, options: [{ option_id: LENS, value }] });

  it("keeps the catalogue order and only the values a variant has", () => {
    expect(
      optionGroups({ options, variants: [withLens("v2", "4 mm"), withLens("v1", "2.8 mm")] }),
    ).toEqual([{ id: LENS, title: "Lens", values: ["2.8 mm", "4 mm"] }]);
  });

  it("no options: nothing to choose", () => {
    expect(optionGroups({ variants: [{ id: "v1" }] })).toEqual([]);
  });
});

describe("variant URL (issue 1049)", () => {
  // GA4 enhanced measurement compares the URL with the fragment removed. A chip may change
  // only the hash. Dropping `?variant` would change that URL and count as a page view.
  it("reads the hash first, then the older ?variant= deep link", () => {
    expect(variantIdFromLocation("", "")).toBeNull();
    expect(variantIdFromLocation("?variant=variant_34b", "")).toBe("variant_34b");
    expect(variantIdFromLocation("", "#variant=variant_34b")).toBe("variant_34b");
    expect(variantIdFromLocation("?variant=variant_34", "#variant=variant_34b")).toBe(
      "variant_34b",
    );
    expect(variantIdFromLocation("?variant=variant_34", "#variant=")).toBe("variant_34");
  });

  it("writes the variant into the hash and leaves the fragment-less URL alone", () => {
    const page = "https://shop.test/cam?utm=1";
    const chosen = variantInHash(page, "variant_34b");
    expect(chosen).toBe("https://shop.test/cam?utm=1#variant=variant_34b");
    expect(pageUrlWithoutHash(chosen)).toBe(pageUrlWithoutHash(page));
    expect(pageUrlWithoutHash(page)).toBe(page);

    const deep = "https://shop.test/cam?variant=variant_34";
    const next = variantInHash(deep, "variant_34c");
    expect(pageUrlWithoutHash(next)).toBe(deep);
    expect(variantIdFromLocation(new URL(next).search, new URL(next).hash)).toBe("variant_34c");

    expect(variantInHash("https://shop.test/cam#section=buy", "variant_34b")).toBe(
      "https://shop.test/cam#section=buy&variant=variant_34b",
    );
  });
});

describe("initialVariant", () => {
  it("opens on the variant named in the URL, in stock or not", () => {
    expect(initialVariant(variants, "a")).toBe(a);
    expect(initialVariant(variants, "c")).toBe(c);
  });

  it("no parameter, or one that is not a variant of this product: the first in stock", () => {
    expect(initialVariant(variants)).toBe(b);
    expect(initialVariant(variants, null)).toBe(b);
    expect(initialVariant(variants, "variant_of_another_product")).toBe(b);
  });

  it("everything out of stock: the first variant", () => {
    const out = variants.map((v) => ({ ...v, outOfStock: true }));
    expect(initialVariant(out)).toBe(out[0]);
  });
});

describe("variantFor (options -> variant)", () => {
  it("another value of the last option: the variant with that exact combination", () => {
    expect(variantFor(variants, groups, a, 1, "White")).toBe(b);
    expect(variantFor(variants, groups, b, 1, "Black")).toBe(a);
  });

  it("a combination that does not exist is null (shown disabled)", () => {
    expect(variantFor(variants, groups, c, 1, "White")).toBeNull();
  });

  it("an out-of-stock variant can still be chosen", () => {
    expect(variantFor(variants, groups, c, 0, "2.8 mm")).toBe(a);
    expect(variantFor(variants, groups, c, 0, "2.8 mm")?.outOfStock).toBe(true);
  });

  it("an earlier option keeps the later choices when a variant has them", () => {
    expect(variantFor(variants, groups, a, 0, "4 mm")).toBe(c);
  });

  it("an earlier option moves to a real variant when the later choice does not exist with it", () => {
    // White 2.8 mm -> 4 mm: there is no white 4 mm, so the black one.
    expect(variantFor(variants, groups, b, 0, "4 mm")).toBe(c);
  });

  it("several real variants keep as much: the one in stock wins", () => {
    const more = [...variants, choice("d", "6 mm", "Black", true), choice("e", "6 mm", "Grey")];
    const three = [{ ...groups[0]!, values: ["2.8 mm", "4 mm", "6 mm"] }, groups[1]!];
    expect(variantFor(more, three, b, 0, "6 mm")?.id).toBe("e");
    expect(variantFor(more, three, a, 0, "6 mm")?.id).toBe("d");
  });

  it("every variant can be reached, and the selected value always gives the variant itself", () => {
    for (const from of variants) {
      for (const to of variants) {
        const step = variantFor(variants, groups, from, 0, to.options[LENS]!)!;
        expect(variantFor(variants, groups, step, 1, to.options[COLOUR]!)).toBe(to);
      }
      groups.forEach((g, i) =>
        expect(variantFor(variants, groups, from, i, from.options[g.id]!)).toBe(from),
      );
    }
  });

  it("an unknown value or option is null", () => {
    expect(variantFor(variants, groups, a, 0, "12 mm")).toBeNull();
    expect(variantFor(variants, groups, a, 5, "Black")).toBeNull();
  });
});

const record = (): ProductDetailRecord => ({
  id: "prod_1",
  handle: "cam",
  title: "Uniview IPC3612LB 2MP Camera",
  thumbnail: "https://media.shop.test/a.webp",
  images: [{ url: "https://media.shop.test/a.webp" }, { url: "https://media.shop.test/b.webp" }],
  metadata: { model_number: "IPC3612LB" },
  stock_state: "in",
  options: [{ id: LENS, title: "Lens", values: [{ value: "2.8 mm" }, { value: "4 mm" }] }],
  variants: [
    {
      id: "v1",
      sku: "TME-1",
      stock_state: "out",
      options: [{ option_id: LENS, value: "2.8 mm" }],
      calculated_price: { calculated_amount: 2850, original_amount: 2850 },
      price_info: { call_for_price: false, card_amount: 2990 },
    },
    {
      id: "v2",
      sku: "TME-2",
      stock_state: "low",
      low_stock_qty: 2,
      options: [{ option_id: LENS, value: "4 mm" }],
      images: [{ url: "https://media.shop.test/4mm.webp" }],
      calculated_price: { calculated_amount: 3100, original_amount: 3400 },
      price_info: { call_for_price: false, card_amount: null },
    },
  ],
});

describe("toProductDetail with several variants", () => {
  it("each variant has its own price, former price, card price, stock, SKU and photos", () => {
    const p = toProductDetail(record(), "en");
    expect(p.options).toEqual([{ id: LENS, title: "Lens", values: ["2.8 mm", "4 mm"] }]);
    expect(p.variants).toEqual([
      {
        id: "v1",
        options: { [LENS]: "2.8 mm" },
        outOfStock: true,
        sku: "TME-1",
        price: 2850,
        card: 2990,
        stock: "out_of_stock",
        perMetre: false,
        minQuantity: 1,
        quantityStep: 1,
        images: ["https://media.shop.test/a.webp", "https://media.shop.test/b.webp"],
      },
      {
        id: "v2",
        options: { [LENS]: "4 mm" },
        outOfStock: false,
        sku: "TME-2",
        price: 3100,
        compareAt: 3400,
        stock: "low_stock",
        quantity: 2,
        perMetre: false,
        minQuantity: 1,
        quantityStep: 1,
        images: ["https://media.shop.test/4mm.webp"],
      },
    ]);
  });

  it("each variant is sold its own way: by the metre or as a coil (issue 840)", () => {
    const r = record();
    const [metre, coil] = r.variants!;
    const p = toProductDetail(
      {
        ...r,
        variants: [
          { ...metre!, sale_unit: { sold_by: "metre", min: 5, step: 5 } },
          { ...coil!, sale_unit: { sold_by: "piece", min: 1, step: 1 } },
        ],
      },
      "en",
    );
    expect(p.variants[0]).toMatchObject({ perMetre: true, minQuantity: 5, quantityStep: 5 });
    expect(p.variants[1]).toMatchObject({ perMetre: false, minQuantity: 1, quantityStep: 1 });
    // Switching: the page follows the chosen variant, both ways.
    const asCoil = withVariant(withVariant(p, p.variants[0]!), p.variants[1]!);
    expect(asCoil).toMatchObject({ perMetre: false, minQuantity: 1, quantityStep: 1 });
    expect(withVariant(asCoil, p.variants[0]!)).toMatchObject({
      perMetre: true,
      minQuantity: 5,
      quantityStep: 5,
    });
  });

  it("withVariant: the variant's fields replace the product's, none left over from another", () => {
    const p = toProductDetail(record(), "en");
    const second = withVariant(p, p.variants[1]!);
    expect(second).toMatchObject({ variantId: "v2", sku: "TME-2", price: 3100, compareAt: 3400 });
    expect(second).not.toHaveProperty("card");
    const first = withVariant(second, p.variants[0]!);
    expect(first).toMatchObject({ variantId: "v1", price: 2850, card: 2990 });
    expect(first).not.toHaveProperty("compareAt");
    expect(first).not.toHaveProperty("quantity");
  });

  it("a call-for-price variant has no price; no photo on the product: none for a variant", () => {
    const r = record();
    r.variants![1]!.price_info = { call_for_price: true };
    r.metadata = { needs_photo: true };
    const p = toProductDetail(r, "en");
    expect(p.variants[1]).toMatchObject({ price: null, images: [] });
    expect(p.variants[1]).not.toHaveProperty("compareAt");
  });

  it("one variant: no options and no variant list (the page is as before)", () => {
    const r = record();
    r.variants = [r.variants![0]!];
    expect(toProductDetail(r, "en")).toMatchObject({ options: [], variants: [] });
  });
});

describe("productJsonLd with several variants", () => {
  const opts = { url: "https://shop.test/cam", imageBase: "https://shop.test", seller: "Shop" };

  it("one Offer per variant with its price, availability and SKU, all on the product URL", () => {
    const ld = productJsonLd(toProductDetail(record(), "en"), opts);
    expect(jsonLdProblems(ld)).toEqual([]);
    expect(ld).not.toHaveProperty("sku");
    expect(ld?.offers).toMatchObject([
      {
        "@type": "Offer",
        url: "https://shop.test/cam",
        sku: "TME-1",
        price: 2850,
        availability: "https://schema.org/OutOfStock",
      },
      {
        "@type": "Offer",
        url: "https://shop.test/cam",
        sku: "TME-2",
        price: 3100,
        availability: "https://schema.org/InStock",
      },
    ]);
  });

  it("call-for-price variants have no Offer; none priced: no Product JSON-LD", () => {
    const r = record();
    r.variants![0]!.price_info = { call_for_price: true };
    expect(productJsonLd(toProductDetail(r, "en"), opts)?.offers).toMatchObject([{ sku: "TME-2" }]);
    r.variants![1]!.price_info = { call_for_price: true };
    expect(productJsonLd(toProductDetail(r, "en"), opts)).toBeNull();
  });
});

describe("EMI add-on off (issue 170)", () => {
  it.each(listClients())("%s: the add-on is off", (id) => {
    expect(isEnabled(loadClient(id), "emi")).toBe(false);
  });

  // With the add-on off for every client there is no EMI text to print. Help Center keeps
  // three strings for when features.emi is on; helpPaymentsKey and helpSearchKey do not read
  // them while it is off. The rendered product page is checked in e2e (product-variants.spec.ts).
  const gatedEmi = ["paymentsEmi", "paymentsEmiText", "searchPlaceholderEmi"];
  it.each([
    ["en", en],
    ["bn", bn],
  ] as const)("%s catalogue has no EMI wording", (_locale, messages) => {
    const help = { ...messages.helpCenter } as Record<string, string>;
    for (const key of gatedEmi) delete help[key];
    expect(JSON.stringify({ ...messages, helpCenter: help })).not.toMatch(
      /\bEMI\b|instal?lments?|ইএমআই|কিস্তি/i,
    );
  });
});
