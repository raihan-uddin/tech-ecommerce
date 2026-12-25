import type { StockState } from "@technova/ui";
import { saleRule, type SaleUnitRecord } from "./sale-unit.ts";
import { expectedDateOf } from "./expected-date.ts";

/** The product fields the storefront reads from the Store API (see lib/data/products.ts). */
export interface ProductRecord {
  id: string;
  handle: string;
  title: string;
  thumbnail?: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
  /**
   * Computed by the backend (#182, product-owner decision 3 Dec): shoppers never get exact
   * counts. `low_stock_qty` is set only when low (1-3).
   */
  stock_state?: ApiStockState | null;
  low_stock_qty?: number | null;
  /** `YYYY-MM-DD`, only while out of stock with a restock expected (issue 319). */
  expected_date?: string | null;
  /** Only when asked for (`withBrand`): the brand link's handle. */
  brand?: { handle?: string | null } | null;
  /** Only when asked for (`withAttributes`): the product's spec values. */
  attribute_values?:
    | {
        value_text?: string | null;
        value_list?: string[] | null;
        value_number?: unknown;
        value_bool?: boolean | null;
        attribute?: { key?: string | null } | null;
      }[]
    | null;
  variants?:
    | {
        id?: string;
        calculated_price?: {
          calculated_amount?: number | null;
          original_amount?: number | null;
          /** The price behind the amount; a flash deal checks which price list it is from. */
          calculated_price?: { price_list_id?: string | null } | null;
        } | null;
        /** pricing_extras link (issue 301): call for price hides the price and Add to cart. */
        price_info?: { call_for_price?: boolean | null } | null;
        /** Added by the backend to every variant (issue 840). */
        sale_unit?: SaleUnitRecord | null;
      }[]
    | null;
}

/** What a product card shows. */
export interface CardProduct {
  id: string;
  /** The variant, only when the product has exactly one: one-tap Add in lists never guesses. */
  variantId?: string;
  /** Several variants: the card links to the product page ("Choose Options") instead of adding. */
  hasOptions?: boolean;
  /** Locale-free product URL: "/{handle}" (technical-seo-spec §2, one URL per product). */
  path: string;
  title: string;
  /** The Bangla name, when staff wrote one (`metadata.title_bn`); shown through `inLocale`. */
  titleBn?: string;
  /** The English name, only when `title` is the Bangla one (`inLocale`): for analytics. */
  titleEn?: string;
  /** null = no photo yet (`metadata.needs_photo`): the card shows the placeholder. */
  image: string | null;
  /** Lowest cash price; null = call for price (`price_info.call_for_price`): no Add to cart. */
  price: number | null;
  /** Former price, only when higher than the price (no strike-through otherwise). */
  compareAt?: number;
  /** null = unknown (the backend sent no stock_state): no badge, still sellable. */
  stock: StockState | null;
  /** Units left, only when low (for "Only N left"); shoppers never see other counts. */
  quantity?: number;
  /**
   * `YYYY-MM-DD`, only when out of stock with a restock expected (issue 319). It may have passed
   * (a search document keeps it until the next reindex): show it through `isExpected` only.
   */
  expectedDate?: string;
  specs: string[];
  /** `metadata.seo_noindex`: kept out of indexable lists such as home Featured. */
  noindex: boolean;
  /**
   * The variant whose price the card shows is sold by the metre (issue 840): the price is per
   * metre, as on the product page.
   */
  perMetre: boolean;
  /** The least that variant sells (metres), only when above 1: one-tap Add adds this much. */
  minQuantity?: number;
  /** What the quantity stepper adds per press, only when above 1. */
  quantityStep?: number;
  /** Has a warranty (`metadata.warranty` months > 0): the card says "In stock · official warranty". */
  warranty?: boolean;
  /** `metadata.featured`: picked for home Featured in admin. */
  featured: boolean;
  /**
   * `metadata.manufacturer_discontinued` (issue 314), or the index document's `discontinued`:
   * not restocked, so no Notify me.
   */
  discontinued?: boolean;
  createdAt: string;
}

/** `stock_state` as the Store API and the search index send it (#182, #712). */
export type ApiStockState = "in" | "low" | "out";

const API_STATE: Record<ApiStockState, StockState> = {
  in: "in_stock",
  low: "low_stock",
  out: "out_of_stock",
};

/**
 * The UI stock state and the count to show ("Only N left", low stock only), from the backend's
 * computed `stock_state` and `low_stock_qty`. A missing state (the backend's lookup failed and
 * it returned the product without one) is unknown (null): no stock badge, and Add to cart stays
 * available because the backend still refuses out-of-stock items (lead, 3 Dec).
 */
export function productStock(p: {
  stock_state?: ApiStockState | string | null;
  low_stock_qty?: number | null;
  expected_date?: string | null;
}): { stock: StockState | null; quantity?: number; expectedDate?: string } {
  const stock = API_STATE[p.stock_state as ApiStockState] ?? null;
  const expectedDate = stock === "out_of_stock" ? expectedDateOf(p.expected_date) : undefined;
  if (expectedDate) return { stock, expectedDate };
  return stock === "low_stock" && typeof p.low_stock_qty === "number"
    ? { stock, quantity: p.low_stock_qty }
    : { stock };
}

/** The photo the cards and the product page show, or null (`needs_photo`, or no thumbnail). */
function productPhoto(p: Pick<ProductRecord, "thumbnail" | "metadata">): string | null {
  return p.metadata?.needs_photo === true || !p.thumbnail ? null : p.thumbnail;
}

/**
 * Whether a discontinued product is configured to permanently redirect to a successor (issue 179).
 * Redirected products are excluded from `sitemaps/products.xml` and marked noindex.
 */
export function isRedirectedToSuccessor(p: Pick<ProductRecord, "metadata">): boolean {
  const m = p.metadata;
  return (
    m?.manufacturer_discontinued === true &&
    m?.redirect_to_successor === true &&
    typeof m?.successor_id === "string" &&
    m.successor_id.trim().length > 0
  );
}

/**
 * The one rule for "this product page is noindex" (issue 798): flagged `seo_noindex` (unchecked
 * copy, or staff), no photo even when the flag was not set (HANDOFF §2), or permanently
 * redirected to a successor (issue 179). The product page's robots tag and the products sitemap
 * both use it, so they cannot disagree.
 */
export function productNoindex(p: Pick<ProductRecord, "thumbnail" | "metadata">): boolean {
  return p.metadata?.seo_noindex === true || productPhoto(p) === null || isRedirectedToSuccessor(p);
}

/**
 * Whether a product page is indexable in `locale`: /bn shows English product text with a notice
 * and stays noindex until translated (HANDOFF §2); `noindex` products (`productNoindex`) are
 * noindex in every locale. The page's robots tag and the sitemap use this.
 */
export function productIndexable(noindex: boolean, locale: string): boolean {
  return !noindex && locale === "en";
}

/** The locales a product page is indexable in; its hreflang set and the sitemap use these. */
export function indexableLocales<L extends string>(noindex: boolean, locales: readonly L[]): L[] {
  return locales.filter((l) => productIndexable(noindex, l));
}

export function toCardProduct(p: ProductRecord): CardProduct {
  const variants = p.variants ?? [];
  const priced = variants
    .filter((v) => typeof v.calculated_price?.calculated_amount === "number")
    .sort(
      (a, b) => a.calculated_price!.calculated_amount! - b.calculated_price!.calculated_amount!,
    );
  const cheapest = priced[0]?.calculated_price as
    { calculated_amount: number; original_amount?: number | null } | undefined;
  // The unit of the variant whose price the card shows; without any price, the first variant.
  const rule = saleRule((priced[0] ?? variants[0])?.sale_unit, p.metadata);
  const { stock, quantity, expectedDate } = productStock(p);
  const meta = p.metadata ?? {};
  const keySpecs = meta.key_specs;
  const specs =
    keySpecs && typeof keySpecs === "object"
      ? Object.entries(keySpecs as Record<string, unknown>)
          .filter(([, v]) => typeof v === "string" || typeof v === "number")
          .slice(0, 3)
          .map(([k, v]) => `${k}: ${v}`)
      : [];
  const original = cheapest?.original_amount ?? undefined;
  // Call for price is the admin flag; a variant without any price cannot show one either.
  const callForPrice = variants.some((v) => v.price_info?.call_for_price === true) || !cheapest;
  return {
    id: p.id,
    ...(variants.length === 1 && variants[0]!.id ? { variantId: variants[0]!.id } : {}),
    ...(variants.length > 1 ? { hasOptions: true } : {}),
    path: `/${p.handle}`,
    title: p.title,
    ...(typeof meta.title_bn === "string" && meta.title_bn ? { titleBn: meta.title_bn } : {}),
    image: productPhoto(p),
    price: callForPrice || !cheapest ? null : cheapest.calculated_amount,
    ...(!callForPrice && cheapest && original && original > cheapest.calculated_amount
      ? { compareAt: original }
      : {}),
    stock,
    ...(quantity !== undefined ? { quantity } : {}),
    ...(expectedDate ? { expectedDate } : {}),
    specs,
    noindex: meta.seo_noindex === true,
    perMetre: rule.perMetre,
    ...(rule.min > 1 ? { minQuantity: rule.min } : {}),
    ...(rule.step > 1 ? { quantityStep: rule.step } : {}),
    ...(Number(meta.warranty) > 0 ? { warranty: true } : {}),
    featured: meta.featured === true,
    ...(meta.manufacturer_discontinued === true ? { discontinued: true } : {}),
    createdAt: p.created_at ?? "",
  };
}

/** The card under the name for this language: on /bn the Bangla one, else the English (issue 1714). */
export function inLocale(p: CardProduct, locale: string): CardProduct {
  return locale === "bn" && p.titleBn ? { ...p, title: p.titleBn, titleEn: p.title } : p;
}

const STOCK_ORDER: Record<StockState, number> = { in_stock: 0, low_stock: 0, out_of_stock: 1 };

/** Out-of-stock products last, never hidden (HANDOFF §2); otherwise keeps the given order. */
export function inStockFirst<T extends { stock: StockState | null }>(list: readonly T[]): T[] {
  const rank = (s: StockState | null) => (s ? STOCK_ORDER[s] : 0);
  return [...list].sort((a, b) => rank(a.stock) - rank(b.stock));
}

/**
 * The home "Featured" row's candidates (issue 1118): the products flagged in admin, whatever
 * their age, then the newest products that are not among them.
 */
export function featuredPool<T extends { id: string }>(
  flagged: readonly T[],
  newest: readonly T[],
): T[] {
  const picked = new Set(flagged.map((p) => p.id));
  return [...flagged, ...newest.filter((p) => !picked.has(p.id))];
}

/**
 * Home "Featured" (product owner): products flagged `featured` in admin first, then the newest,
 * until `limit` cards; only indexable ones (published is implied by the Store API), in stock
 * first within the result. `list` is expected newest first (order=-created_at).
 */
export function featured(list: readonly CardProduct[], limit: number): CardProduct[] {
  const indexable = list.filter((p) => !p.noindex);
  const picked = [...indexable.filter((p) => p.featured), ...indexable.filter((p) => !p.featured)];
  return inStockFirst(picked.slice(0, limit));
}

/**
 * The featured row's subtitle (Figma 198:216, issue 881): only when a product in the row was
 * flagged `featured` by staff, so "hand-picked" is true. `preset` (client.json
 * `home.featuredSubtitle`) wins over the neutral `fallback`.
 */
export function featuredSubtitle(
  row: readonly CardProduct[],
  preset: string | undefined,
  fallback: string,
): string | undefined {
  return row.some((p) => p.featured) ? preset || fallback : undefined;
}

/** A home category tab: indexable products of the category, in stock first, given order kept. */
export function categoryRow(list: readonly CardProduct[], limit: number): CardProduct[] {
  return inStockFirst(list.filter((p) => !p.noindex)).slice(0, limit);
}
