// The checkout's district list (`@technova/ui/geo`, 64 districts). TypeScript ESM: Node loads
// it with require(esm) + type stripping, and Jest transforms it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const geo = require("@technova/ui/geo") as typeof import("@technova/ui/geo", {
  with: { "resolution-mode": "import" },
});

const byName = new Map(
  geo.BD_DIVISIONS.flatMap((d) => d.districts).map((d) => [d.en.toLowerCase(), d.id]),
);

/**
 * The district id of a cart address. The storefront saves the district's English name as the
 * address `city` (lib/checkout.ts toShippingAddress); anything else is null.
 */
export const districtIdOf = (city: string | null | undefined): string | null =>
  (city && byName.get(city.trim().toLowerCase())) || null;
