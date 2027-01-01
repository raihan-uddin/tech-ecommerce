// The server's typecheck reads this file too, through specs that import sdk.ts, and there an ES module
// may not be imported like this. The admin build and Jest can.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore TS1479, only in that typecheck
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
