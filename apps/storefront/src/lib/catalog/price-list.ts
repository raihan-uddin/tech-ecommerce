import type { Locale } from "next-intl";
import { localeUrl } from "../../i18n/alternates.ts";
import type { FacetDefinition } from "../data/facets.ts";
import type { CategoryNode, CategoryRecord } from "./categories.ts";
import { buildCategoryTree } from "./categories.ts";
import { categoryPriceRows, type PriceRow } from "./category-bottom.ts";
import type { FacetGroup } from "./facet-groups.ts";
import { ATTR_PARAM } from "./filters.ts";
import type { CardProduct } from "./products.ts";

// Price list page /price-list/{category} (technical-seo-spec §2; T-09 198:9056, T48 171:5319,
// M28 137:1793). Pure rules; the page fetches. Everything shown is worked out from the
// catalogue: nothing here invents a price band, a "best" pick or a reviewer.

/** Rows per page. The table is cheapest first; each page is self-canonical. */
export const PRICE_LIST_ROWS = 20;
/** Chips shown: the brands with the most products, then the first spec facets of the category. */
export const PRICE_LIST_BRAND_CHIPS = 8;
export const PRICE_LIST_SPEC_FACETS = 3;
export const PRICE_LIST_SPEC_VALUES = 6;
/** "Lowest price" picks: the cheapest in stock, then the cheapest of the biggest brands. */
export const PRICE_LIST_BRAND_PICKS = 3;

const DHAKA_TZ = "Asia/Dhaka";

/**
 * "December 2026" for the heading: the month of `now` in Bangladesh time. Bangla month names
 * with Latin digits on /bn.
 */
export function monthYearLabel(now: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    month: "long",
    year: "numeric",
    timeZone: DHAKA_TZ,
  }).format(now);
}

/** The category (top level or sub-category) with this handle, and its parent. */
export function findPriceListCategory(
  categories: readonly CategoryRecord[],
  handle: string,
  locale: Locale,
): { node: CategoryNode; parent?: CategoryNode } | null {
  for (const top of buildCategoryTree(categories, locale)) {
    if (top.handle === handle) return { node: top };
    const child = top.children.find((c) => c.handle === handle);
    if (child) return { node: child, parent: top };
  }
  return null;
}

type Priced = Pick<CardProduct, "price" | "stock" | "perMetre">;

/** A category has a price list when at least one of its products shows a price. */
export function hasPricedProduct(products: readonly Pick<CardProduct, "price">[]): boolean {
  return products.some((p) => p.price !== null);
}

export interface PriceStats {
  min: number;
  /** The median: with an even count, the mean of the two middle prices, in whole taka. */
  typical: number;
  max: number;
  /** How many products the three numbers come from. */
  count: number;
  /** Every one of them is sold by the metre, so the prices are per metre. */
  perMetre: boolean;
}

/**
 * Lowest, typical (median) and highest price of the products a shopper can buy now: priced and
 * not out of stock. A per-metre price is not comparable with a price per piece, so products sold
 * by the metre count only when the whole set is sold that way. null when nothing qualifies.
 */
export function priceStats(products: readonly Priced[]): PriceStats | null {
  const buyable = products.filter(
    (p): p is Priced & { price: number } => p.price !== null && p.stock !== "out_of_stock",
  );
  const perPiece = buyable.filter((p) => !p.perMetre);
  const set = perPiece.length ? perPiece : buyable;
  if (!set.length) return null;
  const prices = set.map((p) => p.price).sort((a, b) => a - b);
  const mid = prices.length >> 1;
  const typical =
    prices.length % 2 ? prices[mid]! : Math.round((prices[mid - 1]! + prices[mid]!) / 2);
  return {
    min: prices[0]!,
    typical,
    max: prices.at(-1)!,
    count: prices.length,
    perMetre: !perPiece.length,
  };
}

/**
 * The shop's own quick answer (category metadata `price_list_answer`, `price_list_answer_bn`),
 * as plain text. Nothing when not written for `locale`: never the other language's text.
 */
export function priceListAnswer(
  metadata: Record<string, unknown> | null | undefined,
  locale: Locale,
): string {
  const text = locale === "bn" ? metadata?.price_list_answer_bn : metadata?.price_list_answer;
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}

export interface PriceListChip {
  /** Query parameter and value the chip filters on. */
  param: string;
  value: string;
  label: string;
  count: number;
  active: boolean;
}

/**
 * Filter chips from the listing's real facets (`facetGroups`): brands that have products here,
 * then the values of the category's first spec facets. A value nobody has is not a chip. A yes/no
 * facet is one chip named after the facet; a bare number or free text carries the facet's name
 * ("Channels: 8"), since "8" alone says nothing.
 */
export function priceListChips(
  groups: readonly FacetGroup[],
  definitions: readonly FacetDefinition[],
): PriceListChip[] {
  const chip = (g: FacetGroup, o: FacetGroup["options"][number], label: string): PriceListChip => ({
    param: g.param,
    value: o.value,
    label,
    count: o.count,
    active: o.checked,
  });
  const out: PriceListChip[] = [];
  const brand = groups.find((g) => g.param === "brand");
  if (brand) {
    out.push(...brand.options.slice(0, PRICE_LIST_BRAND_CHIPS).map((o) => chip(brand, o, o.label)));
  }
  for (const def of definitions.slice(0, PRICE_LIST_SPEC_FACETS)) {
    const group = groups.find((g) => g.param === ATTR_PARAM + def.key);
    if (!group) continue;
    if (def.type === "boolean") {
      const yes = group.options.find((o) => o.value === "true");
      if (yes) out.push(chip(group, yes, group.label));
      continue;
    }
    const selfExplaining = def.type === "enum" || def.type === "enum_multi" || !!def.unit;
    out.push(
      ...group.options
        .slice(0, PRICE_LIST_SPEC_VALUES)
        .map((o) => chip(group, o, selfExplaining ? o.label : `${group.label}: ${o.label}`)),
    );
  }
  return out;
}

export interface PickInput extends Pick<CardProduct, "path" | "title" | "price" | "stock"> {
  perMetre: boolean;
  brand?: string | null | undefined;
}

export interface PriceListPick extends PriceRow {
  /** "cheapest" = of the whole category; "brand" = of one brand (`brand` is its handle). */
  kind: "cheapest" | "brand";
  brand?: string;
}

/**
 * "Lowest price" cards, each a fact the catalogue backs: the cheapest product in stock
 * (`categoryPriceRows`, the category page's own price-row rule), then the cheapest in-stock
 * product of each of the brands with the most in-stock products. A brand whose cheapest is the
 * overall cheapest is skipped: it would repeat the first card. There is no "best for …" pick:
 * nothing in the catalogue ranks products by use.
 */
export function priceListPicks(products: readonly PickInput[]): PriceListPick[] {
  const buyable = products.filter((p) => p.stock !== "out_of_stock");
  const [first] = categoryPriceRows(buyable, 1);
  if (!first) return [];
  const byBrand = new Map<string, PickInput[]>();
  for (const p of buyable) {
    if (!p.brand || p.price === null) continue;
    byBrand.set(p.brand, [...(byBrand.get(p.brand) ?? []), p]);
  }
  const brands = [...byBrand.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([brand, list]) => ({ brand, row: categoryPriceRows(list, 1)[0] }))
    .filter((b): b is { brand: string; row: PriceRow } => !!b.row && b.row.path !== first.path)
    .slice(0, PRICE_LIST_BRAND_PICKS);
  return [
    { kind: "cheapest", ...first },
    ...brands.map(({ brand, row }) => ({ kind: "brand" as const, brand, ...row })),
  ];
}

/** ItemList JSON-LD of the table rows on this page (technical-seo-spec §4). */
export function priceListItemList(
  rows: readonly Pick<CardProduct, "path" | "title">[],
  from: number,
  total: number,
  locale: Locale,
  origin: string,
) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    numberOfItems: total,
    itemListElement: rows.map((row, i) => ({
      "@type": "ListItem",
      position: from + i,
      url: localeUrl(row.path, locale, origin),
      name: row.title,
    })),
  };
}

/** Labels that only repeat the row (its model, brand or kind): left out of the key specs. */
const REPEATS = new Set(["model", "model code", "model number", "brand", "type", "form"]);
const EMPTY = new Set(["none", "no", "n/a", "na", "-", ""]);

/**
 * The key specs column (T-09 198:9056: one short line per product): each card spec ("Label:
 * value") keeps its label, so a value like "None" is never shown alone, but only the value's
 * first clause (up to a comma or a bracket). Specs that repeat the row or say nothing are left
 * out. Card specs without a label are kept as they are.
 */
export function shortSpecs(specs: readonly string[]): string[] {
  return specs.flatMap((s) => {
    const at = s.indexOf(":");
    if (at < 0) return [s.trim()].filter(Boolean);
    const label = s.slice(0, at).trim();
    const value = s
      .slice(at + 1)
      .split(/,|\s\(/)[0]!
      .trim();
    if (REPEATS.has(label.toLowerCase()) || EMPTY.has(value.toLowerCase())) return [];
    return [`${label}: ${value}`];
  });
}
