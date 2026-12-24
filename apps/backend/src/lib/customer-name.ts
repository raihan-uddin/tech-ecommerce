/**
 * The public name rule for customers (follow-up of issue 1736), shared with the storefront and the
 * admin in `@technova/clients/customer-name` (TypeScript ESM, required by a non-literal specifier
 * like lib/staff-name.ts). Null = the neutral word "Customer".
 */
type CustomerNamePackage = { publicCustomerName(name: unknown): string | null };
const specifier: string = "@technova/clients/customer-name";
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const { publicCustomerName } = require(specifier) as CustomerNamePackage;
