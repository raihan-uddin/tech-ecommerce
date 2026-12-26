/**
 * The minimum margin (issues 753, 2167). The formula is shared with the admin and the Package
 * Builder in `@technova/clients/pricing-guard` (TypeScript ESM, required by a non-literal specifier
 * like lib/staff-name.ts).
 */
type PricingGuardPackage = {
  belowMinMargin(
    price: number | null | undefined,
    cost: number | null | undefined,
    minMarginPct: number | null | undefined,
  ): boolean;
  lowestAllowedPrice(cost: number, minMarginPct: number | null | undefined): number;
};
const specifier: string = "@technova/clients/pricing-guard";
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const { belowMinMargin, lowestAllowedPrice } = require(specifier) as PricingGuardPackage;
