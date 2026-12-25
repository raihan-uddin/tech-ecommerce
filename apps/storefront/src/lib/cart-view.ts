import type { HttpTypes } from "@medusajs/types";
import { byMetre } from "./builder/state.ts";
import { couponPart, discountLines } from "@technova/clients/coupon-part";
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
  /** The coupon's part of `discount` (issue 2045); the rest is automatic. */
  couponDiscount: number;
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

/** Why a cart line cannot be ordered as it is: nothing left, or fewer left than the line asks. */
export type LineStockIssue =
  | { kind: "out" }
  /**
   * `max`: the most this line can hold, missing when it has to be removed. `shared`: a builder
   * package in the cart uses the same product, so `max` is what the package leaves over.
   */
  | { kind: "short"; left: number; max?: number; shared?: true };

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

/**
 * The stock issue of every line, by line id. A product on several lines (in a builder package and
 * on its own) is added up, as the backend does at checkout (issue 1775). The line the shopper can
 * change is the one that is named: a package's parts only when the packages alone need too many.
 */
export function cartStockIssues(
  lines: readonly Pick<
    CartLineView,
    "id" | "productId" | "variantId" | "quantity" | "minQuantity" | "quantityStep" | "pkg"
  >[],
  stock: ReadonlyMap<string, Parameters<typeof lineStockIssue>[1]>,
): Map<string, LineStockIssue | null> {
  const sum = (variantId: string, packaged?: true) =>
    lines
      .filter((l) => l.variantId === variantId && (!packaged || l.pkg))
      .reduce((n, l) => n + l.quantity, 0);
  return new Map(
    lines.map((l): [string, LineStockIssue | null] => {
      const inPackages = sum(l.variantId, true);
      const total = l.pkg ? inPackages : sum(l.variantId);
      const issue = lineStockIssue(total, stock.get(l.productId));
      if (issue?.kind !== "short" || l.pkg) return [l.id, issue];
      const { min, step } = { min: l.minQuantity ?? 1, step: l.quantityStep ?? 1 };
      const room = issue.left - (total - l.quantity);
      return [
        l.id,
        {
          ...issue,
          ...(room >= min && { max: min + Math.floor((room - min) / step) * step }),
          ...(inPackages > 0 && { shared: true as const }),
        },
      ];
    }),
  );
}

/**
 * The discount lines of a summary (issue 2045): first what automatic promotions gave (no code,
 * "Discount"), then the coupon with its code. For an order, `sum` holds its other lines and total.
 */
export function discountRows(
  d: { discount: number; coupon?: string | undefined; couponDiscount: number },
  sum?: Parameters<typeof discountLines>[2],
): { code?: string; amount: number }[] {
  const { automatic, coupon } = discountLines(d.discount, d.couponDiscount, sum);
  return [
    ...(automatic > 0 ? [{ amount: automatic }] : []),
    ...(d.coupon && coupon > 0 ? [{ code: d.coupon, amount: coupon }] : []),
  ];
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
  const coupon = cart.promotions?.find((p) => p.code && !p.is_automatic)?.code;
  // In Medusa's default cart fields, but not in the SDK's `StoreCart` type.
  const discount = (cart as { item_discount_total?: number | null }).item_discount_total ?? 0;
  return {
    id: cart.id,
    count: items.reduce((n, i) => n + lineUnits(i), 0),
    subtotal,
    discount,
    ...(coupon ? { coupon } : {}),
    couponDiscount: couponPart(lines, coupon, discount),
    shipping: cart.shipping_methods?.length ? (cart.shipping_total ?? 0) : null,
    ...(shippingOption ? { shippingOption } : {}),
    total: typeof cart.total === "number" ? cart.total - fee : subtotal,
    items,
  };
}
