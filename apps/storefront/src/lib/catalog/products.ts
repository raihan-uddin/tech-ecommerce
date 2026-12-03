import type { StockState } from "@technova/ui";

/** The product fields the storefront reads from the Store API (see lib/data/products.ts). */
export interface ProductRecord {
  id: string;
  handle: string;
  title: string;
  thumbnail?: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
  variants?:
    | {
        inventory_quantity?: number | null;
        manage_inventory?: boolean | null;
        calculated_price?: {
          calculated_amount?: number | null;
          original_amount?: number | null;
        } | null;
      }[]
    | null;
}

/** What a product card shows. */
export interface CardProduct {
  id: string;
  /** Locale-free product URL: "/{handle}" (technical-seo-spec §2, one URL per product). */
  path: string;
  title: string;
  /** null = no photo yet (`metadata.needs_photo`): the card shows the placeholder. */
  image: string | null;
  /** Lowest cash price; null = call for price (no price in Medusa): no Add to cart. */
  price: number | null;
  /** Former price, only when higher than the price (no strike-through otherwise). */
  compareAt?: number;
  stock: StockState;
  /** Units on hand (for "Only N left"); undefined when stock is not tracked. */
  quantity?: number;
  specs: string[];
  /** `metadata.seo_noindex`: kept out of indexable lists such as home Featured. */
  noindex: boolean;
  createdAt: string;
}

/** Low stock = 1–3 units (S-01 stock states; threshold becomes a backend setting, issue 181). */
export const LOW_STOCK_MAX = 3;

export function stockState(quantity: number | undefined): StockState {
  if (quantity === undefined) return "in_stock";
  if (quantity <= 0) return "out_of_stock";
  return quantity <= LOW_STOCK_MAX ? "low_stock" : "in_stock";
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
  // Stock is the sum over tracked variants; a product with an untracked variant never runs out.
  const tracked = variants.every((v) => v.manage_inventory !== false);
  const quantity = tracked
    ? variants.reduce((n, v) => n + Math.max(0, v.inventory_quantity ?? 0), 0)
    : undefined;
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
  return {
    id: p.id,
    path: `/${p.handle}`,
    title: p.title,
    image: meta.needs_photo === true || !p.thumbnail ? null : p.thumbnail,
    price: cheapest?.calculated_amount ?? null,
    ...(cheapest && original && original > cheapest.calculated_amount
      ? { compareAt: original }
      : {}),
    stock: stockState(quantity),
    ...(quantity !== undefined ? { quantity } : {}),
    specs,
    noindex: meta.seo_noindex === true,
    createdAt: p.created_at ?? "",
  };
}

const STOCK_ORDER: Record<StockState, number> = { in_stock: 0, low_stock: 0, out_of_stock: 1 };

/** Out-of-stock products last, never hidden (HANDOFF §2); otherwise keeps the given order. */
export function inStockFirst<T extends { stock: StockState }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => STOCK_ORDER[a.stock] - STOCK_ORDER[b.stock]);
}

/**
 * Home "Featured": published (the Store API returns only published products) and indexable,
 * in stock first, newest first within each group.
 */
export function featured(list: readonly CardProduct[], limit: number): CardProduct[] {
  const newest = [...list]
    .filter((p) => !p.noindex)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return inStockFirst(newest).slice(0, limit);
}
