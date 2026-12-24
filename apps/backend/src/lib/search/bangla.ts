/**
 * The shared rules for searchable Bangla text from `@technova/clients/bangla-search` (issue 1714;
 * TypeScript ESM, required by a non-literal specifier like lib/sale-unit.ts). The storefront
 * prepares its queries with the same module.
 */
const specifier: string = "@technova/clients/bangla-search";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require(specifier) as {
  BANGLA_NUMBER_SYNONYMS: Readonly<Record<string, string[]>>;
  banglaWords(title: string): string | undefined;
  banglaQuery(q: string): string;
};

export const { BANGLA_NUMBER_SYNONYMS, banglaWords, banglaQuery } = pkg;
