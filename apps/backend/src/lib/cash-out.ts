// The cash of an order whose total changed while a parcel was out with it (issue 1845). No imports:
// the order page and the server read it the same way.

export type PaymentWithCash = {
  amount: unknown;
  captures?: { amount: unknown }[] | null;
  payment_session?: { metadata?: Record<string, unknown> | null } | null;
};

/** What is not recorded yet of a payment. */
export const openAmount = (p: PaymentWithCash) =>
  Number(p.amount) - (p.captures ?? []).reduce((sum, c) => sum + Number(c.amount), 0);

/**
 * How much of an open payment is cash that a parcel already left to collect: `keepCashOpen` saves
 * it (`cash_out`) when the order changes after that. What was recorded since is taken off. null =
 * the order did not change while a parcel was out.
 */
export function cashOut(p: PaymentWithCash): number | null {
  const out = p.payment_session?.metadata?.cash_out;
  if (typeof out !== "number") return null;
  return Math.max(0, out - (Number(p.amount) - openAmount(p)));
}

/** The next amount to record on an open payment: the cash that was collected, before the rest. */
export const amountToRecord = (p: PaymentWithCash) =>
  Math.min(cashOut(p) || Infinity, openAmount(p));
