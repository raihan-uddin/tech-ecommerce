// Relevance for the search fallback (no Meilisearch: the Store API's `q`, which matches any part
// of a word and returns its own order). The same order as the index (apps/backend
// src/lib/search/settings.ts): a match in the product's category first ("cc" and "cct" mean the
// CCTV cameras), then its model number, then its title; then in stock, then with a photo and a
// price. A short query (3 letters or fewer) only matches at the start of a word, so "cc" does not
// find "accessories".

export interface RankInput {
  title: string;
  /** Model number or SKU, if any. */
  model?: string | null | undefined;
  categoryNames: readonly string[];
  inStock: boolean;
  hasPhoto: boolean;
  hasPrice: boolean;
}

/** Up to this many letters a query only matches at the start of a word. */
export const SHORT_QUERY = 3;

const norm = (s: string) => s.toLowerCase().normalize("NFKC");
const compact = (s: string) => norm(s).replace(/[^\p{L}\p{M}\p{N}]/gu, "");
/**
 * How long a query is, in letters and digits: Bangla vowel signs and the virama (`\p{M}`) do not
 * count, so "সিসি" is 2 letters, like "cc". Word splitting keeps them (they belong to the word).
 */
export const queryLength = (s: string) => norm(s).replace(/[^\p{L}\p{N}]/gu, "").length;
/** The words of a text: letters and digits, split at anything else ("DS-1LN6UU/CCA" → 3 words). */
const words = (s: string) =>
  norm(s)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

/** Every query word starts a word of the text. */
function wordStarts(text: string, terms: readonly string[]): boolean {
  const w = words(text);
  return terms.every((t) => w.some((x) => x.startsWith(t)));
}

/**
 * 0 category, 1 model, 2 title (word starts), 3 anywhere else; null = no match a shopper would
 * expect (inside a word, for a short query).
 */
export function matchTier(p: RankInput, q: string): number | null {
  const terms = words(q);
  if (!terms.length) return 3;
  if (p.categoryNames.some((c) => wordStarts(c, terms))) return 0;
  const qc = compact(q);
  if (p.model && (wordStarts(p.model, terms) || (qc.length > 3 && compact(p.model).startsWith(qc))))
    return 1;
  if (wordStarts(p.title, terms)) return 2;
  // A short query (3 letters or fewer) is dropped when it only matches inside a word, on purpose:
  // the Store API's `q` also matches mid-word fragments ("cc" in "accessories", "143" inside a
  // model number such as "DS-2CD1143G0"), which are noise at that length. Longer ones are kept,
  // ranked last.
  return queryLength(q) <= SHORT_QUERY ? null : 3;
}

/** The matches in relevance order (stable within a tier and a quality). */
export function rankMatches<T>(items: readonly T[], q: string, view: (item: T) => RankInput): T[] {
  return items
    .map((item, i) => ({ item, i, p: view(item) }))
    .map((x) => ({ ...x, tier: matchTier(x.p, q) }))
    .filter((x): x is typeof x & { tier: number } => x.tier !== null)
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        Number(b.p.inStock) - Number(a.p.inStock) ||
        Number(b.p.hasPhoto) + Number(b.p.hasPrice) - Number(a.p.hasPhoto) - Number(a.p.hasPrice) ||
        a.i - b.i,
    )
    .map((x) => x.item);
}
