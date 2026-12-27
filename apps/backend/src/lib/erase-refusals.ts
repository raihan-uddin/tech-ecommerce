// Why an erase is refused, with the order's number (lib/personal-data.ts). No imports: the admin's
// unit tests read them too.

/** With the order's number; বাংলা in admin/lib/sdk.ts. `listed`: false = not in that list yet. */
export const moneyOfOrder = (n: number, listed = true) =>
  `Nothing was erased. The shop still holds online money of order #${n} that is not settled. Go to Orders → Order queue and settle it in the list at the top. After that you can erase.${listed ? "" : " A new payment can take 15 minutes to appear."}`;
export const refundOpen = (n: number | null) =>
  `Nothing was erased. A refund of ${n === null ? "an online payment without an order" : `order #${n}`} is not finished, or it is not known whether it was sent. Go to Orders → Order queue and settle that in the list at the top. After that you can erase. A new refund can take 10 minutes to appear there. If it finishes by itself, it does not appear: then just try again.`;
/** Nobody could say whether it was paid (issue 521). It may be older than 24 hours. */
export const PAYMENT_UNCLEAR =
  "Nothing was erased. It is not known whether an online payment of this customer was made. Look it up in the merchant panel. Then go to Orders → Order queue and settle it in the list at the top, until it is no longer there. After that you can erase.";
