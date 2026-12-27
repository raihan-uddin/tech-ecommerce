/**
 * The store status of an order (#341): the seven statuses of the admin order screens
 * (Figma A02, B05) worked out from Medusa's order, payment and fulfilment state. The table is in
 * docs/architecture/order-statuses.md; change both together.
 *
 * Pure: no Medusa calls. Feed it an order read with `status`, `canceled_at`, `payment_status`,
 * `fulfillment_status` and `returns.status`.
 */
export const STORE_STATUSES = [
  "new",
  "paid",
  "packed",
  "shipped",
  "delivered",
  "cancelled",
  "returns",
] as const;
export type StoreStatus = (typeof STORE_STATUSES)[number];

export type StatusSource = {
  status?: string | null;
  canceled_at?: unknown;
  payment_status?: string | null;
  fulfillment_status?: string | null;
  returns?: { status?: string | null; canceled_at?: unknown }[] | null;
};

/** A return counts as open until it is received or cancelled. */
const OPEN_RETURN = new Set(["open", "requested", "partially_received"]);
const PAID = new Set(["captured", "partially_captured", "partially_refunded", "refunded"]);
const PACKED = new Set(["fulfilled", "partially_fulfilled"]);
const SHIPPED = new Set(["shipped", "partially_shipped"]);
const DELIVERED = new Set(["delivered", "partially_delivered"]);

/**
 * Furthest step the order has reached, in this order of precedence:
 * cancelled, returns (an open return), delivered, shipped, packed, paid, new.
 * Cash on delivery is "new" until staff capture the payment, but a shipped or delivered
 * COD order shows as shipped or delivered whether or not the cash is in yet.
 *
 * Only the order itself can be cancelled (issue 2086). Medusa's `fulfillment_status` is "canceled"
 * when every parcel was cancelled, which staff do to pack again: that order is open, and is back
 * at paid or new. `canceled_at` too: a cancelled order that was archived has the status `archived`.
 */
export function getStoreStatus(order: StatusSource): StoreStatus {
  if (order.status === "canceled" || order.canceled_at) return "cancelled";
  if ((order.returns ?? []).some((r) => !r.canceled_at && OPEN_RETURN.has(r.status ?? ""))) {
    return "returns";
  }
  const f = order.fulfillment_status ?? "";
  if (DELIVERED.has(f)) return "delivered";
  if (SHIPPED.has(f)) return "shipped";
  if (PACKED.has(f)) return "packed";
  return PAID.has(order.payment_status ?? "") ? "paid" : "new";
}
