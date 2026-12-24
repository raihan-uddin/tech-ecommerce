import {
  canHoldCash,
  carriedBy,
  cashParcels,
  deliveredCash,
  sentCod,
  type FulfilmentRow,
} from "./courier-api/booking";
import { openAmount, type PaymentWithCash } from "./open-amount";

// The cash of an order whose total changed while a parcel was out with it (issue 1845): what the
// courier was told to collect, and which parcel that was.

type CashOrder = Parameters<typeof canHoldCash>[0];

/** What `keepCashOpen` saves on the open payment's session. */
export type CashOut = {
  cash_out: number;
  /** The parcels out with it, by fulfilment id: what each was sent to collect, and its booking. */
  cash_out_parcels: Record<string, { sent: number | null; booking: string | null }>;
};

export const cashOutOf = (order: CashOrder, cash_out: number): CashOut => ({
  cash_out,
  cash_out_parcels: Object.fromEntries(cashParcels(order).map((f) => [f.id, sentAs(f)])),
});

const sentAs = (f: FulfilmentRow) => ({
  sent: sentCod(f),
  booking: carriedBy(f)?.consignment_id ?? null,
});

/**
 * The amount saved on an open payment, less what was recorded since, and the parcels with cash that
 * it does not know. null = nothing was saved, or it counts no more: one of its parcels was cancelled,
 * is coming back, or was sent again.
 */
function savedOut(order: CashOrder, p: PaymentWithCash) {
  const { cash_out, cash_out_parcels: was } = (p.payment_session?.metadata ??
    {}) as Partial<CashOut>;
  if (typeof cash_out !== "number" || !was) return null;
  const now = cashParcels(order);
  for (const [id, then] of Object.entries(was)) {
    const parcel = now.find((f) => f.id === id);
    if (!parcel) return null;
    // A booking without an answer has no amount yet; it gets this one when the answer comes.
    const { sent, booking } = sentAs(parcel);
    const answered = then.sent === null && sent === cash_out;
    if (!answered && (sent !== then.sent || booking !== then.booking)) return null;
  }
  const recorded = Number(p.amount) - openAmount(p);
  return {
    amount: Math.max(0, cash_out - recorded),
    recorded,
    others: now.filter((f) => !(f.id in was)),
  };
}

export const hasSavedOut = (p: PaymentWithCash) =>
  typeof p.payment_session?.metadata?.cash_out === "number";

/**
 * How much of an open payment is cash that parcels are out with, or brought in. null = not known from
 * the payment: nothing was saved, or another parcel with cash left later.
 */
export function cashOut(order: CashOrder, p: PaymentWithCash): number | null {
  const saved = savedOut(order, p);
  return saved && !saved.others.length ? saved.amount : null;
}

/**
 * What to record next on an open payment, after a delivery:
 * - `first`: what was to be collected when the parcel left; the total went up later.
 * - `rest`: that is recorded; the rest was added later and no parcel is there to collect it.
 * - `ahead`: nothing yet. What is open is for a parcel that is still to come: recorded after that one
 *   is delivered, or before as an advance (issue 2100).
 * - `all`: everything that is open. Also when a parcel that left later is delivered: which of them
 *   brought how much is not known.
 */
export function nextToRecord(
  order: CashOrder,
  p: PaymentWithCash,
): { kind: "first" | "rest" | "ahead" | "all"; amount: number } {
  const all = openAmount(p);
  const brought = deliveredCash(order);
  if (brought === 0) return { kind: "ahead", amount: all };
  if (brought !== null && brought < all) return { kind: "first", amount: brought };
  const saved = savedOut(order, p);
  if (!saved || saved.others.some((f) => f.delivered_at)) return { kind: "all", amount: all };
  if (saved.amount > 0) return { kind: "first", amount: Math.min(saved.amount, all) };
  const known = (f: FulfilmentRow) =>
    f.id in (p.payment_session!.metadata!.cash_out_parcels as object);
  const another = (order.fulfillments ?? []).some(
    (f) => !known(f) && !f.canceled_at && sentCod(f) !== 0 && canHoldCash(order, f),
  );
  return { kind: saved.recorded > 0 && !another ? "rest" : "all", amount: all };
}
