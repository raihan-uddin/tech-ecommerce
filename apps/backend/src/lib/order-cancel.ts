import { milestonesOf } from "./order-tracking";
import { parcelState } from "./parcel-state";

/**
 * Customer self-cancel (issue 1554, owner 22 Dec 2026): a customer, or a guest through the order
 * lookup, may cancel their own order until staff have packed it. The rule lives here so the
 * cancel route, the tracking views (`can_cancel`) and the tests share it.
 */

/** Order fields `cancelBlock` reads (query.graph on "order"). */
export const CANCEL_FIELDS = [
  "status",
  "metadata",
  "fulfillments.canceled_at",
  "fulfillments.shipped_at",
  "payment_collections.payments.captured_at",
  // A partial capture leaves `captured_at` empty (security review M1).
  "payment_collections.payments.captures.id",
];

type CancelPayment = {
  captured_at?: unknown;
  captures?: unknown[] | null;
};

export type CancelRow = {
  status: string;
  metadata: Record<string, unknown> | null;
  fulfillments?: ({ canceled_at?: unknown; shipped_at?: unknown } | null)[] | null;
  payment_collections?: ({ payments?: (CancelPayment | null)[] | null } | null)[] | null;
};

/**
 * Why the customer can no longer cancel, or null when they can.
 * - `canceled`: already cancelled.
 * - `packed`: staff have started on it: the packed or out-for-delivery milestone, ready for
 *   pickup, any fulfilment that is not cancelled (shipped, delivered, picked up) or that came back
 *   or was lost on its way (issue 1965), or an order that is no longer pending (completed, archived).
 * - `paid_online`: a payment was captured, fully or in part. Online refunds are sent by hand (HANDOFF), so the
 *   customer cannot cancel it alone: staff are told and cancel and refund it themselves.
 */
export type CancelBlock = "canceled" | "packed" | "paid_online";

export function cancelBlock(order: CancelRow): CancelBlock | null {
  if (order.status === "canceled") return "canceled";
  const m = milestonesOf(order.metadata);
  if (
    order.status !== "pending" ||
    m.packed_at ||
    m.out_for_delivery_at ||
    order.metadata?.pickup_ready ||
    (order.fulfillments ?? []).some((f) => f && parcelState(f) !== "cancelled")
  ) {
    return "packed";
  }
  const captured = (order.payment_collections ?? [])
    .flatMap((c) => c?.payments ?? [])
    .some((p) => p && (p.captured_at || (p.captures?.length ?? 0) > 0));
  return captured ? "paid_online" : null;
}

/** Longest cancel reason kept, in characters. */
export const CANCEL_REASON_MAX = 500;

/**
 * `order.metadata.customer_cancel`, written by the cancel route only (under the order's metadata
 * lock). Staff read it in the order helper; the Store API never returns it (order-privacy.ts).
 * `outcome`: `cancelled`, or `requested` when a paid-online order needs staff to cancel and refund.
 */
export type CustomerCancel = {
  at: string;
  by: "customer" | "guest";
  reason: string | null;
  outcome: "cancelled" | "requested";
};

export function customerCancelOf(
  metadata: Record<string, unknown> | null | undefined,
): CustomerCancel | null {
  const v = metadata?.customer_cancel as Partial<CustomerCancel> | undefined;
  if (!v || typeof v !== "object" || typeof v.at !== "string") return null;
  return {
    at: v.at,
    by: v.by === "guest" ? "guest" : "customer",
    reason: typeof v.reason === "string" && v.reason.trim() ? v.reason : null,
    outcome: v.outcome === "requested" ? "requested" : "cancelled",
  };
}
