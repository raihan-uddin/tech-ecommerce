import type { HttpTypes } from "@medusajs/types";

// The parts of a Medusa cart the cart page, drawer and checkout show. Plain data, so a server
// action can return it to the drawer. Amounts are in taka (Medusa v2 major units).

export interface CartLineView {
  id: string;
  variantId: string;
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

export function toCartView(cart: HttpTypes.StoreCart): CartView {
  const items = (cart.items ?? []).map((i): CartLineView => {
    const variantTitle =
      i.variant_title && i.variant_title !== "Default" && i.variant_title !== i.product_title
        ? i.variant_title
        : undefined;
    return {
      id: i.id,
      variantId: i.variant_id ?? "",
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
