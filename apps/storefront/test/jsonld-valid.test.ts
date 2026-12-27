import { describe, expect, it } from "vitest";
import { productJsonLd, toProductDetail } from "../src/lib/catalog/product-detail.ts";
import { organizationJsonLd, websiteJsonLd } from "../src/lib/structured-data.ts";
import { jsonLdProblems } from "./jsonld-rules.ts";

// JSON-LD validity (#178, #263): every builder's output meets the required fields (test/jsonld-rules).
// Google's Rich Results Test itself needs the live domain (go-live step).

const opts = { url: "https://shop.test/x", imageBase: "https://shop.test", seller: "Shop" };
const record = (stock_state?: "in" | "low" | "out") => ({
  id: "prod_1",
  handle: "cam",
  title: "Uniview IPC3612LB 2MP Camera",
  thumbnail: "https://media.shop.test/a.webp",
  images: [{ url: "https://media.shop.test/a.webp" }],
  description: "A camera.",
  categories: [{ id: "pcat_ip" }],
  brand: { name: "Uniview", handle: "uniview" },
  metadata: { model_number: "IPC3612LB" },
  ...(stock_state ? { stock_state } : {}),
  variants: [
    {
      id: "v1",
      sku: "TME-1",
      calculated_price: { calculated_amount: 2850, original_amount: 2850 },
      price_info: { call_for_price: false },
    },
  ],
});

describe("Product + Offer", () => {
  it.each([["in"], ["low"], ["out"], [undefined]] as const)("stock state %s is valid", (state) => {
    const ld = productJsonLd(toProductDetail(record(state), "en"), opts);
    expect(jsonLdProblems(ld)).toEqual([]);
  });

  it("approved reviews add a valid aggregateRating and review; none add nothing (issue 903)", () => {
    const p = toProductDetail(record("in"), "en");
    const reviews = {
      reviews: [
        {
          id: "prev_1",
          rating: 4,
          title: null,
          text: "Works well so far.",
          author: "Rahim U.",
          verified_purchase: true,
          created_at: "2026-11-12T08:00:00.000Z",
          reply: null,
        },
      ],
      count: 1,
      summary: { average: 4, count: 1, distribution: { 4: 1 } },
    };
    const ld = productJsonLd(p, { ...opts, reviews })!;
    expect(jsonLdProblems(ld)).toEqual([]);
    expect(ld).toMatchObject({
      aggregateRating: { ratingValue: 4, reviewCount: 1 },
      review: [{ reviewBody: "Works well so far.", author: { name: "Rahim U." } }],
    });
    const none = productJsonLd(p, {
      ...opts,
      reviews: { reviews: [], count: 0, summary: { average: null, count: 0, distribution: {} } },
    })!;
    expect(none).not.toHaveProperty("aggregateRating");
    expect(none).not.toHaveProperty("review");
  });

  it("the checker catches a Product with no Offer and a bad currency", () => {
    expect(
      jsonLdProblems({ "@context": "https://schema.org", "@type": "Product", name: "X" }),
    ).toContain("Product needs offers, review or aggregateRating");
    const ld = productJsonLd(toProductDetail(record("in"), "en"), opts)!;
    const bad = { ...ld, offers: { ...ld.offers, priceCurrency: "Tk", availability: "InStock" } };
    expect(jsonLdProblems(bad)).toEqual([
      "Product.offers[0].priceCurrency must be an ISO 4217 code",
      "Product.offers[0].availability is not a schema.org ItemAvailability URL",
    ]);
  });
});

describe("Organization and WebSite", () => {
  const base = { name: "Shop", origin: "https://shop.test", logo: "https://shop.test/logo.svg" };

  it("with and without admin settings", () => {
    expect(jsonLdProblems(organizationJsonLd({ ...base, settings: null }))).toEqual([]);
    const full = organizationJsonLd({
      ...base,
      settings: {
        legal_name: "Shop Ltd.",
        hotline: "01700-000000",
        emails: { info: "info@example.com" },
        social: { facebook: "https://facebook.com/shop" },
      },
    });
    expect(jsonLdProblems(full)).toEqual([]);
  });

  it("WebSite in both locales", () => {
    for (const home of ["https://shop.test", "https://shop.test/bn"])
      expect(jsonLdProblems(websiteJsonLd({ name: "Shop", home }))).toEqual([]);
  });
});

describe("BreadcrumbList and ItemList shapes the pages emit", () => {
  it("accepts the page shape, rejects wrong positions and relative URLs", () => {
    const crumb = (item: string, position: number) => ({
      "@type": "ListItem",
      position,
      name: "N",
      item,
    });
    const ok = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [crumb("https://shop.test", 1), crumb("https://shop.test/a", 2)],
    };
    expect(jsonLdProblems(ok)).toEqual([]);
    const bad = { ...ok, itemListElement: [crumb("/a", 1), crumb("https://shop.test/a", 3)] };
    expect(jsonLdProblems(bad)).toEqual([
      "breadcrumb[0].item must be absolute",
      "breadcrumb[1].position must be 2",
    ]);
    const list = {
      "@context": "https://schema.org",
      "@type": "ItemList",
      numberOfItems: 1,
      itemListElement: [
        { "@type": "ListItem", position: 1, url: "https://shop.test/a", name: "A" },
      ],
    };
    expect(jsonLdProblems(list)).toEqual([]);
  });
});

describe("ItemList rules (issues 146, 164)", () => {
  const entry = (position: number, url: string, name: string | null = "N") => ({
    "@type": "ListItem",
    position,
    url,
    ...(name === null ? {} : { name }),
  });
  const listOf = (...itemListElement: object[]) => ({
    "@context": "https://schema.org",
    "@type": "ItemList",
    numberOfItems: itemListElement.length,
    itemListElement,
  });
  const a = "https://shop.test/a";
  const b = "https://shop.test/b";

  it("accepts page 1 and a later page whose positions carry on", () => {
    expect(jsonLdProblems(listOf(entry(1, a), entry(2, b)))).toEqual([]);
    expect(jsonLdProblems(listOf(entry(21, a), entry(22, b)))).toEqual([]);
  });

  it("rejects an empty list", () => {
    expect(jsonLdProblems(listOf())).toEqual(["ItemList has no items"]);
  });

  it("rejects positions that skip, repeat or do not count from 1", () => {
    expect(jsonLdProblems(listOf(entry(1, a), entry(3, b)))).toEqual([
      "item[1].position must be 2",
    ]);
    expect(jsonLdProblems(listOf(entry(1, a), entry(1, b)))).toEqual([
      "item[1].position must be 2",
    ]);
    expect(jsonLdProblems(listOf(entry(0, a)))).toEqual(["item[0].position must count from 1"]);
  });

  it("rejects an entry without a name, unless its item has one", () => {
    expect(jsonLdProblems(listOf(entry(1, a, null)))).toEqual(["item[0].name missing"]);
    expect(jsonLdProblems(listOf(entry(1, a, " ")))).toEqual(["item[0].name missing"]);
    const withItem = { "@type": "ListItem", position: 1, item: { name: "A", url: a } };
    expect(jsonLdProblems(listOf(withItem))).toEqual([]);
  });

  it("rejects a URL listed twice", () => {
    expect(jsonLdProblems(listOf(entry(1, a), entry(2, a)))).toEqual([
      "item[1].url repeats an earlier item",
    ]);
  });
});

describe("Offer shipping and return policy (issue 1410, Search Console Merchant listings)", () => {
  const p = toProductDetail(record("in"), "en");
  const offerOf = (ld: ReturnType<typeof productJsonLd>) =>
    (ld as { offers: Record<string, unknown> }).offers;

  it("ships to BD at the outside-Dhaka fee, free from the free-delivery total", () => {
    const ld = productJsonLd(p, {
      ...opts,
      delivery: { inside: 80, outside: 120, freeOver: null },
    });
    expect(jsonLdProblems(ld)).toEqual([]);
    expect(offerOf(ld).shippingDetails).toEqual({
      "@type": "OfferShippingDetails",
      shippingRate: { "@type": "MonetaryAmount", value: 120, currency: "BDT" },
      shippingDestination: { "@type": "DefinedRegion", addressCountry: "BD" },
    });
    const free = productJsonLd(p, {
      ...opts,
      delivery: { inside: 80, outside: 120, freeOver: 2000 },
    });
    expect(offerOf(free).shippingDetails).toMatchObject({ shippingRate: { value: 0 } });
  });

  it("makes up no rate when the shop has no fee", () => {
    expect(offerOf(productJsonLd(p, opts)).shippingDetails).toBeUndefined();
    expect(
      offerOf(productJsonLd(p, { ...opts, delivery: { freeOver: null } })).shippingDetails,
    ).toBeUndefined();
    // The inside-Dhaka fee is not the fee for the whole country (issue 2021).
    expect(
      offerOf(productJsonLd(p, { ...opts, delivery: { inside: 80, freeOver: 0 } })).shippingDetails,
    ).toBeUndefined();
  });

  it("states the return policy: none without a period, a window with one", () => {
    expect(offerOf(productJsonLd(p, opts)).hasMerchantReturnPolicy).toEqual({
      "@type": "MerchantReturnPolicy",
      applicableCountry: "BD",
      returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
    });
    expect(offerOf(productJsonLd(p, { ...opts, returnDays: 7 })).hasMerchantReturnPolicy).toEqual({
      "@type": "MerchantReturnPolicy",
      applicableCountry: "BD",
      returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
      merchantReturnDays: 7,
    });
  });
});
