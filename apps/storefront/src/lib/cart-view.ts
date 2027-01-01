import type { HttpTypes } from "@medusajs/types";
import { byMetre } from "./builder/state.ts";
import { discountLines, typedCoupon, type DiscountLine } from "@technova/clients/discount-lines";
import { withoutPaymentFee } from "@technova/clients/payment-fee";
import { packageMeta, type CartPackageMeta } from "./builder/cart-package.ts";
import { saleRule, type SaleUnitRecord } from "./catalog/sale-unit.ts";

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
  /** Sold by the metre (the backend's `sale_unit` on the line): the quantity is a length. */
  perMetre?: true;
  /** The least the line can hold and the stepper's step, only when above 1. */
  minQuantity?: number;
  quantityStep?: number;
  /** Part of a builder package (issue 594): changed or removed only with the whole package. */
  pkg?: CartPackageMeta;
}

/**
 * How many items a line counts as: a length (cable sold by the metre, or a package's cable or
 * conduit) is one item, not one per metre (issue 1379: 100 m of cable made "Your cart (108)").
 */
export function lineUnits(l: Pick<CartLineView, "quantity" | "perMetre" | "pkg">): number {
  return l.perMetre || (l.pkg && byMetre(l.pkg.role)) ? 1 : l.quantity;
}

/** A cart or order line as the backend sends it (issue 840). */
type LineWithUnit = { sale_unit?: SaleUnitRecord | null };

export interface CartView {
  id: string;
  /** Units, not lines: "Your cart (4)" counts 2 × camera as 2. */
  count: number;
  /** Items only (VAT included), after any discount, before delivery. */
  subtotal: number;
  /** What promotions took off the items (issue 912); 0 when none. `subtotal` is after it. */
  discount: number;
  /** The coupon code on the cart (a promotion the shopper typed), if any. */
  coupon?: string;
  /** `discount` as the lines to show (issue 2045). */
  discounts: DiscountLine[];
  /** Delivery fee; null until a delivery method is chosen. */
  shipping: number | null;
  /** The chosen delivery or pickup option, if any. */
  shippingOption?: string;
  total: number;
  items: CartLineView[];
}

/**
 * Whether `subtotal` qualifies for free delivery under the shop's `storefront.delivery.free_over`
 * setting (issue 964: the backend waives the fee on the same number, the cart's item total).
 * False when the setting is missing or not positive, so a shop without the offer never shows it.
 */
export function isFreeDelivery(subtotal: number, freeOver: unknown): boolean {
  return typeof freeOver === "number" && freeOver > 0 && subtotal >= freeOver;
}

export interface FreeDeliveryProgress {
  /** Shop's free-delivery threshold in taka (always > 0). */
  threshold: number;
  /** True when `isFreeDelivery(subtotal, threshold)` is true. */
  unlocked: boolean;
  /** Taka still needed to reach `threshold`; 0 when unlocked. */
  remaining: number;
  /** Clamped 0–100 bar fill percentage (stays at most 99 while still below the threshold). */
  percent: number;
}

/**
 * Progress towards free home delivery (issue 1028), or null when the shop has no threshold.
 * Delegates the threshold check to `isFreeDelivery` so the drawer, cart page and checkout agree.
 */
export function freeDeliveryProgress(
  subtotal: number,
  freeOver: unknown,
): FreeDeliveryProgress | null {
  if (typeof freeOver !== "number" || freeOver <= 0) return null;
  const unlocked = isFreeDelivery(subtotal, freeOver);
  const clamped = Math.max(0, subtotal);
  return {
    threshold: freeOver,
    unlocked,
    remaining: unlocked ? 0 : Math.max(0, freeOver - clamped),
    percent: unlocked ? 100 : Math.min(99, Math.round((clamped / freeOver) * 100)),
  };
}

/** A line the backend has too little stock for: `GET /store/carts/:id/stock` (issue 1775). */
export interface ShortLine {
  id: string;
  state: "out" | "short";
  /** How many there are, and how many this line can have; missing where the shop shows no count. */
  left?: number;
  max?: number;
  /** What else in the cart takes from the same stock. */
  shared?: "package" | "cart";
}

/** Why a cart line cannot be ordered as it is: nothing left, or fewer left than the line asks. */
export type LineStockIssue =
  | { kind: "out" }
  /** `max`: the most this line can hold, missing when it has to be removed. */
  | { kind: "short"; left?: number; max?: number; shared?: "package" | "cart" };

/**
 * The stock issue of every line, by line id, from the backend's answer: it knows the locations,
 * and that a set and a loose product can share a part. `max` is a quantity the line can hold (a
 * length sold in steps, issue 840). No answer is no issue: the backend still refuses at checkout.
 */
export function cartStockIssues(
  lines: readonly Pick<CartLineView, "id" | "minQuantity" | "quantityStep">[],
  short: readonly ShortLine[],
): Map<string, LineStockIssue> {
  const byId = new Map(short.map((s) => [s.id, s]));
  return new Map(
    lines.flatMap((l): [string, LineStockIssue][] => {
      const s = byId.get(l.id);
      if (!s) return [];
      if (s.state === "out") return [[l.id, { kind: "out" }]];
      const { min, step } = { min: l.minQuantity ?? 1, step: l.quantityStep ?? 1 };
      return [
        [
          l.id,
          {
            kind: "short",
            ...(s.left !== undefined && { left: s.left }),
            ...(s.max !== undefined &&
              s.max >= min && { max: min + Math.floor((s.max - min) / step) * step }),
            ...(s.shared && { shared: s.shared }),
          },
        ],
      ];
    }),
  );
}

export function toCartView(cart: HttpTypes.StoreCart): CartView {
  // The online-payment fee line (issue 494) only exists while a gateway payment is open. It is
  // no product: never a line, never counted, never part of the subtotal; checkout shows the fee.
  const { items: lines, fee } = withoutPaymentFee(cart.items);
  const items = lines.map((i): CartLineView => {
    const variantTitle =
      i.variant_title && i.variant_title !== "Default" && i.variant_title !== i.product_title
        ? i.variant_title
        : undefined;
    const rule = saleRule((i as LineWithUnit).sale_unit);
    const pkg = packageMeta(i.metadata);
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
      // Before any coupon (issue 912): the discount is its own line under the subtotal.
      total: i.original_total ?? i.total ?? i.unit_price * i.quantity,
      ...(rule.perMetre ? { perMetre: true as const } : {}),
      ...(rule.min > 1 ? { minQuantity: rule.min } : {}),
      ...(rule.step > 1 ? { quantityStep: rule.step } : {}),
      ...(pkg ? { pkg } : {}),
    };
  });
  const subtotal =
    typeof cart.item_total === "number"
      ? cart.item_total - fee
      : items.reduce((s, i) => s + i.total, 0);
  const shippingOption = cart.shipping_methods?.[0]?.shipping_option_id;
  const coupon = typedCoupon(cart.promotions);
  // In Medusa's default cart fields, but not in the SDK's `StoreCart` type.
  const discount = (cart as { item_discount_total?: number | null }).item_discount_total ?? 0;
  return {
    id: cart.id,
    count: items.reduce((n, i) => n + lineUnits(i), 0),
    subtotal,
    discount,
    ...(coupon ? { coupon } : {}),
    // What stands above and under them; delivery and the fee come on top at checkout.
    discounts: discountLines({
      lines,
      promotions: cart.promotions,
      discount,
      others: [subtotal + discount],
      total: subtotal,
    }),
    shipping: cart.shipping_methods?.length ? (cart.shipping_total ?? 0) : null,
    ...(shippingOption ? { shippingOption } : {}),
    total: typeof cart.total === "number" ? cart.total - fee : subtotal,
    items,
  };
}
