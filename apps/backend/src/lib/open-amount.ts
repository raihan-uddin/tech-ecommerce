// No imports: the admin's order page reads it too.

export type PaymentWithCash = {
  amount: unknown;
  captures?: { amount: unknown }[] | null;
  payment_session?: { metadata?: Record<string, unknown> | null } | null;
};

/** What is not recorded yet of a payment. */
export const openAmount = (p: PaymentWithCash) =>
  Number(p.amount) - (p.captures ?? []).reduce((sum, c) => sum + Number(c.amount), 0);
