import type { StockState } from "@technova/ui";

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
   * counts. `low_stock_qty` is set only when low (1-3). Until the backend sends these, the state
   * falls back to `variants.inventory_quantity` (drop that field from the reads once it does).
   */
  stock_state?: "in" | "low" | "out" | null;
  low_stock_qty?: number | null;
  variants?:
    | {
        id?: string;
        inventory_quantity?: number | null;
        manage_inventory?: boolean | null;
        calculated_price?: {
          calculated_amount?: number | null;
          original_amount?: number | null;
        } | null;
        /** pricing_extras link (issue 301): call for price hides the price and Add to cart. */
        price_info?: { call_for_price?: boolean | null } | null;
      }[]
    | null;
}

/** What a product card shows. */
export interface CardProduct {
  id: string;
  /** First variant (launch products have one), for one-tap Add in lists. */
  variantId?: string;
  /** Locale-free product URL: "/{handle}" (technical-seo-spec §2, one URL per product). */
  path: string;
  title: string;
  /** null = no photo yet (`metadata.needs_photo`): the card shows the placeholder. */
  image: string | null;
  /** Lowest cash price; null = call for price (`price_info.call_for_price`): no Add to cart. */
  price: number | null;
  /** Former price, only when higher than the price (no strike-through otherwise). */
  compareAt?: number;
  stock: StockState;
  /** Units left, only when low (for "Only N left"); shoppers never see other counts. */
  quantity?: number;
  specs: string[];
  /** `metadata.seo_noindex`: kept out of indexable lists such as home Featured. */
  noindex: boolean;
  /** `metadata.featured`: picked for home Featured in admin. */
  featured: boolean;
  createdAt: string;
}

/** Low stock = 1–3 units (S-01 stock states; threshold becomes a backend setting, issue 181). */
export const LOW_STOCK_MAX = 3;

export function stockState(quantity: number | undefined): StockState {
  if (quantity === undefined) return "in_stock";
  if (quantity <= 0) return "out_of_stock";
  return quantity <= LOW_STOCK_MAX ? "low_stock" : "in_stock";
}

const API_STATE: Record<"in" | "low" | "out", StockState> = {
  in: "in_stock",
  low: "low_stock",
  out: "out_of_stock",
};

/**
 * Stock state and the count to show ("Only N left", low stock only). Prefers the backend's
 * computed `stock_state`; the fallback sums tracked variants (an untracked one never runs out).
 */
export function productStock(p: ProductRecord): { stock: StockState; quantity?: number } {
  if (p.stock_state && p.stock_state in API_STATE) {
    const stock = API_STATE[p.stock_state];
    return stock === "low_stock" && typeof p.low_stock_qty === "number"
      ? { stock, quantity: p.low_stock_qty }
      : { stock };
  }
  const variants = p.variants ?? [];
  if (!variants.every((v) => v.manage_inventory !== false)) return { stock: "in_stock" };
  const total = variants.reduce((n, v) => n + Math.max(0, v.inventory_quantity ?? 0), 0);
  const stock = stockState(total);
  // Only a low count is ever shown, so only that one is kept.
  return stock === "low_stock" ? { stock, quantity: total } : { stock };
}

export function toCardProduct(p: ProductRecord): CardProduct {
  const variants = p.variants ?? [];
  const priced = variants
    .map((v) => v.calculated_price)
    .filter(
      (c): c is { calculated_amount: number; original_amount?: number | null } =>
        typeof c?.calculated_amount === "number",
    )
    .sort((a, b) => a.calculated_amount - b.calculated_amount);
  const cheapest = priced[0];
  const { stock, quantity } = productStock(p);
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
    ...(variants[0]?.id ? { variantId: variants[0].id } : {}),
    path: `/${p.handle}`,
    title: p.title,
    image: meta.needs_photo === true || !p.thumbnail ? null : p.thumbnail,
    price: callForPrice || !cheapest ? null : cheapest.calculated_amount,
    ...(!callForPrice && cheapest && original && original > cheapest.calculated_amount
      ? { compareAt: original }
      : {}),
    stock,
    ...(quantity !== undefined ? { quantity } : {}),
    specs,
    noindex: meta.seo_noindex === true,
    featured: meta.featured === true,
    createdAt: p.created_at ?? "",
  };
}

const STOCK_ORDER: Record<StockState, number> = { in_stock: 0, low_stock: 0, out_of_stock: 1 };

/** Out-of-stock products last, never hidden (HANDOFF §2); otherwise keeps the given order. */
export function inStockFirst<T extends { stock: StockState }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => STOCK_ORDER[a.stock] - STOCK_ORDER[b.stock]);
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
