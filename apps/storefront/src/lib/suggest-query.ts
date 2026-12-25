// The search-suggest query as the edge cache and the in-process memo see it (issue 1275). Pure,
// so the browser sends the same string the route keys on: one URL per query, whatever the
// spacing or case the shopper typed.

const MAX = 100;

/**
 * Composed Unicode (NFC), trimmed, spaces collapsed, lower-cased (the search ignores case), at
 * most 100 characters.
 */
export function normaliseSuggestQuery(raw: string | null | undefined): string {
  return (raw ?? "")
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX)
    .toLocaleLowerCase("en");
}
