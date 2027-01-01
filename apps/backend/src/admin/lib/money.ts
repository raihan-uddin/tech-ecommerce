import { formatPrice, formatPriceExact } from "@technova/ui/format";

/**
 * Whole taka with Bangladeshi grouping: 118500 → "৳1,18,500" (#278). The one shared formatter
 * (`formatPrice`, same as storefront and emails); a dash when there is no amount.
 */
export function formatTaka(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return "—";
  return formatPrice(amount);
}

/** For refunds and payments staff settle: with the paisa when there are any, "৳100.50". */
export const formatTakaExact = formatPriceExact;
