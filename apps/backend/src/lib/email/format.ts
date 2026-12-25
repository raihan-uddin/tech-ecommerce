// formatPrice / formatDate from @technova/ui: one formatter for the site and the emails (৳, lakh
// grouping, Latin digits on both locales). That package is TypeScript ESM; Node 26 loads it here
// with require(esm) + type stripping, and Jest transforms it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const format = require("@technova/ui/format") as typeof import("@technova/ui/format", {
  with: { "resolution-mode": "import" },
});

export const { formatPrice, formatPriceExact, formatDate } = format;
