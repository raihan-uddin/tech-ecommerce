import type { HttpTypes } from "@medusajs/types";

// The parts of a Medusa cart the cart page, drawer and checkout show. Plain data, so a server
// action can return it to the drawer. Amounts are in taka (Medusa v2 major units).

export interface CartLineView {
  id: string;
  variantId: string;
  productId: string;
  title: string;
  /** Variant name; omitted when it only repeats the product (single-variant products). */
  variantTitle?: string;
  handle?: string;
  thumbnail?: string;
  unitPrice: number;
  quantity: number;
  total: number;
}

export interface CartView {
  id: string;
  /** Units, not lines: "Your cart (4)" counts 2 × camera as 2. */
  count: number;
  /** Items only (VAT included), before delivery. */
  subtotal: number;
  /** Delivery fee; null until a delivery method is chosen. */
  shipping: number | null;
  total: number;
  items: CartLineView[];
}

/**
 * Whether `subtotal` qualifies for free delivery under the shop's `storefront.delivery.free_over`
 * setting. False when the setting is missing or not positive, so unconfirmed promises never show.
 */
export function isFreeDelivery(subtotal: number, freeOver: unknown): boolean {
  return typeof freeOver === "number" && freeOver > 0 && subtotal >= freeOver;
}

export interface FreeDeliveryProgress {
  unlocked: boolean;
  remaining: number;
  percent: number;
}

/** Progress toward `storefront.delivery.free_over`, or null when the shop has no threshold. */
export function freeDeliveryProgress(
  subtotal: number,
  freeOver: unknown,
): FreeDeliveryProgress | null {
  if (typeof freeOver !== "number" || freeOver <= 0) return null;
  const remaining = Math.max(0, freeOver - subtotal);
  return {
    unlocked: remaining === 0,
    remaining,
    percent: Math.min(100, Math.max(0, Math.round((subtotal / freeOver) * 100))),
  };
}

/** Why a cart line cannot be ordered as it is: nothing left, or fewer left than the line asks. */
export type LineStockIssue = { kind: "out" } | { kind: "short"; left: number };

/**
 * A cart line against the product's current stock (`stock_state`, and `low_stock_qty` when low:
 * shoppers get no other counts), e.g. after the last unit sold while the shopper was at checkout
 * (issue 800). Unknown stock (no state) is no issue: the backend still refuses at checkout.
 */
export function lineStockIssue(
  quantity: number,
  stock: { stock_state?: string | null; low_stock_qty?: number | null } | undefined,
): LineStockIssue | null {
  if (stock?.stock_state === "out") return { kind: "out" };
  const left = stock?.stock_state === "low" ? stock.low_stock_qty : null;
  return typeof left === "number" && left < quantity ? { kind: "short", left } : null;
}

export function toCartView(cart: HttpTypes.StoreCart): CartView {
  const items = (cart.items ?? []).map((i): CartLineView => {
    const variantTitle =
      i.variant_title && i.variant_title !== "Default" && i.variant_title !== i.product_title
        ? i.variant_title
        : undefined;
    return {
      id: i.id,
      variantId: i.variant_id ?? "",
      productId: i.product_id ?? "",
      title: i.product_title ?? i.title,
      ...(variantTitle ? { variantTitle } : {}),
      ...(i.product_handle ? { handle: i.product_handle } : {}),
      ...(i.thumbnail ? { thumbnail: i.thumbnail } : {}),
      unitPrice: i.unit_price,
      quantity: i.quantity,
      total: i.total ?? i.unit_price * i.quantity,
    };
  });
  const subtotal = cart.item_total ?? items.reduce((s, i) => s + i.total, 0);
  return {
    id: cart.id,
    count: items.reduce((n, i) => n + i.quantity, 0),
    subtotal,
    shipping: cart.shipping_methods?.length ? (cart.shipping_total ?? 0) : null,
    total: cart.total ?? subtotal,
    items,
  };
}
