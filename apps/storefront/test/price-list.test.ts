import { describe, expect, it } from "vitest";
import { facetGroups } from "../src/lib/catalog/facet-groups.ts";
import { hasFilters, parseFilters } from "../src/lib/catalog/filters.ts";
import {
  findPriceListCategory,
  hasPricedProduct,
  monthYearLabel,
  PRICE_LIST_BRAND_CHIPS,
  PRICE_LIST_SPEC_FACETS,
  priceListAnswer,
  priceListChips,
  priceListItemList,
  priceListPicks,
  priceStats,
  shortSpecs,
} from "../src/lib/catalog/price-list.ts";
import type { FacetDefinition } from "../src/lib/data/facets.ts";
import { priceListPath } from "../src/lib/routes.ts";
import { priceListUrls } from "../src/lib/sitemap.ts";

// Price list page (issue 167): the rules behind the heading, quick answer, chips and schema.

const item = (price: number | null, stock: "in_stock" | "low_stock" | "out_of_stock" | null) => ({
  price,
  stock,
  perMetre: false,
});

describe("monthYearLabel", () => {
  it("names the current month in Bangladesh time", () => {
    expect(monthYearLabel(new Date("2026-12-06T10:00:00Z"), "en")).toBe("December 2026");
    // 31 Dec 18:30 UTC is already 1 Jan in Dhaka (UTC+6).
    expect(monthYearLabel(new Date("2026-12-31T18:30:00Z"), "en")).toBe("January 2027");
    expect(monthYearLabel(new Date("2026-12-31T17:30:00Z"), "en")).toBe("December 2026");
  });

  it("uses the Bangla month name with Latin digits on /bn", () => {
    const label = monthYearLabel(new Date("2026-12-06T10:00:00Z"), "bn");
    expect(label).toBe("ডিসেম্বর 2026");
    expect(label).not.toMatch(/[০-৯]/);
  });
});

describe("priceStats", () => {
  it("gives the lowest, median and highest price of priced products that can be bought", () => {
    const stats = priceStats([
      item(900, "out_of_stock"),
      item(null, "in_stock"),
      item(5000, "in_stock"),
      item(1000, "low_stock"),
      item(3000, null),
    ]);
    expect(stats).toEqual({ min: 1000, typical: 3000, max: 5000, count: 3, perMetre: false });
  });

  it("takes the mean of the two middle prices for an even count, in whole taka", () => {
    expect(
      priceStats([item(1000, "in_stock"), item(1501, "in_stock"), item(9000, "in_stock")]),
    ).toMatchObject({ typical: 1501 });
    expect(
      priceStats([
        item(1000, "in_stock"),
        item(1500, "in_stock"),
        item(2001, "in_stock"),
        item(9000, "in_stock"),
      ]),
    ).toMatchObject({ typical: 1751, count: 4 });
  });

  it("is null when nothing priced is in stock", () => {
    expect(priceStats([])).toBeNull();
    expect(priceStats([item(900, "out_of_stock"), item(null, "in_stock")])).toBeNull();
  });

  it("leaves per-metre prices out unless everything is sold by the metre", () => {
    const cable = { price: 45, stock: "in_stock" as const, perMetre: true };
    expect(priceStats([cable, item(2000, "in_stock")])).toEqual({
      min: 2000,
      typical: 2000,
      max: 2000,
      count: 1,
      perMetre: false,
    });
    expect(priceStats([cable, { ...cable, price: 60 }])).toMatchObject({
      min: 45,
      max: 60,
      perMetre: true,
    });
  });
});

describe("priceListAnswer", () => {
  const metadata = { price_list_answer: "  The shop's \n own answer. ", price_list_answer_bn: "" };

  it("reads the shop's own text for the language, as one line of plain text", () => {
    expect(priceListAnswer(metadata, "en")).toBe("The shop's own answer.");
  });

  it("is empty when not written for the language, so the generated text is used", () => {
    expect(priceListAnswer(metadata, "bn")).toBe("");
    expect(priceListAnswer({ price_list_answer_bn: "বাংলা উত্তর" }, "en")).toBe("");
    expect(priceListAnswer({ price_list_answer: 5 }, "en")).toBe("");
    expect(priceListAnswer(null, "en")).toBe("");
    // The page's precedence: the override, else the generated text.
    expect(priceListAnswer(metadata, "en") || "generated").toBe("The shop's own answer.");
    expect(priceListAnswer(metadata, "bn") || "generated").toBe("generated");
  });
});

describe("hasPricedProduct", () => {
  it("is false for an empty or call-for-price-only category", () => {
    expect(hasPricedProduct([])).toBe(false);
    expect(hasPricedProduct([{ price: null }])).toBe(false);
    expect(hasPricedProduct([{ price: null }, { price: 0 }])).toBe(true);
  });
});

describe("findPriceListCategory", () => {
  const categories = [
    { id: "c1", name: "CCTV Camera", handle: "cctv-camera", parent_category_id: null },
    { id: "c2", name: "IP Camera", handle: "ip-camera", parent_category_id: "c1" },
  ];

  it("finds a top-level category or a sub-category by handle", () => {
    expect(findPriceListCategory(categories, "cctv-camera", "en")?.node.path).toBe("/cctv-camera");
    const sub = findPriceListCategory(categories, "ip-camera", "en");
    expect(sub?.node.path).toBe("/cctv-camera/ip-camera");
    expect(sub?.parent?.handle).toBe("cctv-camera");
    expect(findPriceListCategory(categories, "no-such", "en")).toBeNull();
    expect(priceListPath("ip-camera")).toBe("/price-list/ip-camera");
  });
});

describe("chips and filter parsing", () => {
  const definitions: FacetDefinition[] = [
    {
      key: "resolution_mp",
      label: { en: "Resolution" },
      type: "number",
      unit: "MP",
      display: "checkbox",
    },
    { key: "channels", label: { en: "Channels" }, type: "number", display: "checkbox" },
    { key: "audio", label: { en: "Audio", bn: "অডিও" }, type: "boolean", display: "checkbox" },
    { key: "lens", label: { en: "Lens" }, type: "text", display: "chip" },
  ];
  const brands = [
    { name: "Dahua", handle: "dahua" },
    { name: "Uniview", handle: "uniview" },
    { name: "Empty", handle: "empty" },
  ];
  const facets = {
    brand_handle: { dahua: 2, uniview: 5 },
    "attrs.resolution_mp": { "2": 3, "4": 4 },
    "attrs.channels": { "8": 1 },
    "attrs.audio": { true: 2, false: 5 },
    "attrs.lens": { "2.8 mm": 7 },
  };
  const keys = definitions.map((d) => d.key);
  const chipsFor = (query: Record<string, string | string[]>) => {
    const { brands: picked, attrs } = parseFilters(query, keys);
    const filters = { brands: picked, attrs };
    const groups = facetGroups({
      facets,
      definitions,
      brands,
      filters,
      locale: "en",
      labels: { brand: "Brand", yes: "Yes", no: "No" },
    });
    return { filters, chips: priceListChips(groups, definitions) };
  };

  it("shows only values that products have: brands by count, then the first spec facets", () => {
    const { chips, filters } = chipsFor({});
    expect(hasFilters(filters)).toBe(false);
    expect(chips.map((c) => c.label)).toEqual([
      "Uniview",
      "Dahua",
      "4 MP",
      "2 MP",
      "Channels: 8",
      "Audio",
    ]);
    // No chip for a brand without products, for "Audio: no", or for a facet past the cap.
    expect(definitions.length).toBeGreaterThan(PRICE_LIST_SPEC_FACETS);
    expect(chips.every((c) => !c.active && c.count > 0)).toBe(true);
    expect(chips.find((c) => c.label === "Audio")).toMatchObject({
      param: "attr_audio",
      value: "true",
    });
  });

  it("marks the chip of a filter in the URL and ignores unknown parameters", () => {
    const { chips, filters } = chipsFor({
      brand: "dahua",
      attr_resolution_mp: "4",
      attr_unknown: "x",
      price_min: "100",
      sort: "price_desc",
    });
    expect(filters).toEqual({ brands: ["dahua"], attrs: { resolution_mp: ["4"] } });
    expect(chips.filter((c) => c.active).map((c) => c.label)).toEqual(["Dahua", "4 MP"]);
  });

  it("caps the brand chips", () => {
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`b${i}`, 12 - i]));
    const groups = facetGroups({
      facets: { brand_handle: many },
      definitions: [],
      brands: [],
      filters: { brands: [], attrs: {} },
      locale: "en",
      labels: { brand: "Brand", yes: "Yes", no: "No" },
    });
    const chips = priceListChips(groups, []);
    expect(chips).toHaveLength(PRICE_LIST_BRAND_CHIPS);
    expect(chips[0]).toMatchObject({ param: "brand", value: "b0", count: 12 });
  });
});

describe("priceListPicks", () => {
  const product = (
    title: string,
    price: number | null,
    brand: string | null,
    stock: "in_stock" | "out_of_stock" = "in_stock",
  ) => ({ path: `/${title.toLowerCase()}`, title, price, stock, perMetre: false, brand });

  it("picks the cheapest in stock, then the cheapest of the brands with the most in stock", () => {
    const picks = priceListPicks([
      product("Out", 100, "dahua", "out_of_stock"),
      product("Call", null, "dahua"),
      product("A", 1500, "dahua"),
      product("B", 2000, "uniview"),
      product("C", 2500, "uniview"),
      product("D", 9000, "dahua"),
      product("E", 9500, "dahua"),
      product("F", 3000, null),
    ]);
    expect(picks).toEqual([
      { kind: "cheapest", path: "/a", title: "A", price: 1500, perMetre: false },
      { kind: "brand", brand: "uniview", path: "/b", title: "B", price: 2000, perMetre: false },
    ]);
  });

  it("has no picks when nothing priced is in stock", () => {
    expect(priceListPicks([product("Out", 100, "dahua", "out_of_stock")])).toEqual([]);
    expect(priceListPicks([product("Call", null, "dahua")])).toEqual([]);
  });
});

describe("priceListItemList", () => {
  it("lists the rows of this page with their position in the whole list", () => {
    expect(
      priceListItemList(
        [
          { path: "/cam-a", title: "Cam A" },
          { path: "/cam-b", title: "Cam B" },
        ],
        21,
        30,
        "bn",
        "https://shop.test",
      ),
    ).toEqual({
      "@context": "https://schema.org",
      "@type": "ItemList",
      numberOfItems: 30,
      itemListElement: [
        { "@type": "ListItem", position: 21, url: "https://shop.test/bn/cam-a", name: "Cam A" },
        { "@type": "ListItem", position: 22, url: "https://shop.test/bn/cam-b", name: "Cam B" },
      ],
    });
  });
});

describe("priceListUrls", () => {
  const node = (id: string, handle: string, path: string) => ({
    id,
    handle,
    name: handle,
    path,
    icon: undefined,
    featured: false,
    children: [],
  });

  it("lists the categories with a priced product, in every locale with hreflang", () => {
    const tree = [
      {
        ...node("c1", "cctv-camera", "/cctv-camera"),
        children: [node("c2", "ip-camera", "/cctv-camera/ip-camera")],
      },
      node("c3", "storage", "/storage"),
    ];
    const urls = priceListUrls(tree, "https://shop.test", ["en", "bn"], new Set(["c1", "c2"]));
    expect(urls.map((u) => u.loc)).toEqual([
      "https://shop.test/price-list/cctv-camera",
      "https://shop.test/bn/price-list/cctv-camera",
      "https://shop.test/price-list/ip-camera",
      "https://shop.test/bn/price-list/ip-camera",
    ]);
    expect(urls[0]!.alternates).toEqual({
      en: "https://shop.test/price-list/cctv-camera",
      bn: "https://shop.test/bn/price-list/cctv-camera",
      "x-default": "https://shop.test/price-list/cctv-camera",
    });
  });
});

describe("shortSpecs (T-09 key specs column)", () => {
  it("keeps the label and the value's first clause", () => {
    expect(
      shortSpecs([
        "Lens: 2.8 mm fixed, F2.0 (102.8° horizontal)",
        "Power: PoE 802.3af, max 6 W",
        "Sensor: 1/2.9 inch CMOS",
      ]),
    ).toEqual(["Lens: 2.8 mm fixed", "Power: PoE 802.3af", "Sensor: 1/2.9 inch CMOS"]);
  });

  it("leaves out what repeats the row or says nothing", () => {
    expect(
      shortSpecs(["Model: IPC2122LB-SF40-A", "Brand: Dahua", "Audio: None", "Type: IP camera"]),
    ).toEqual([]);
    expect(shortSpecs(["Audio: Built-in microphone", "Form: Mini bullet"])).toEqual([
      "Audio: Built-in microphone",
    ]);
  });

  it("a spec without a label is kept as it is", () => {
    expect(shortSpecs(["Dual light", "  "])).toEqual(["Dual light"]);
  });
});
