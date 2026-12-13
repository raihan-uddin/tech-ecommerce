// "X vs Y" comparison pages (issue 194; technical-seo-spec §2): staff keep them in admin
// (`GET /store/comparisons`). Each lives at one canonical path, `/compare/{a}-vs-{b}`; the reverse
// order is sent there with a 301. Indexable only while both products' own pages are.

export interface Comparison {
  /** Locale-free canonical path. */
  path: string;
  /** Product handles, in the page's order, and their names. */
  a: string;
  b: string;
  titles: [string, string];
  verdict: { en: string; bn: string };
  author: { name: string; url: string | null };
  updatedAt: string;
}

const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** The Store API list, keeping only well-formed entries (a bad row never breaks a page). */
export function toComparisons(raw: unknown): Comparison[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r): Comparison[] => {
    const row = (r ?? {}) as Record<string, unknown>;
    const a = str(row.product_a);
    const b = str(row.product_b);
    const verdict = (row.verdict ?? {}) as Record<string, unknown>;
    if (!HANDLE.test(a) || !HANDLE.test(b) || a === b || !str(verdict.en)) return [];
    const url = str(row.author_url);
    return [
      {
        path: comparisonPath(a, b),
        a,
        b,
        titles: [str(row.title_a) || a, str(row.title_b) || b],
        verdict: { en: str(verdict.en), bn: str(verdict.bn) || str(verdict.en) },
        author: { name: str(row.author_name), url: url.startsWith("https://") ? url : null },
        updatedAt: str(row.updated_at),
      },
    ];
  });
}

export const comparisonPath = (a: string, b: string) => `/compare/${a}-vs-${b}`;

/**
 * The page for a `/compare/{slug}` address: `{comparison}` at its canonical path, `{redirect}`
 * (the canonical path) for the reverse order, or null.
 */
export function matchComparison(
  list: readonly Comparison[],
  slug: string,
): { comparison: Comparison } | { redirect: string } | null {
  for (const c of list) {
    if (slug === `${c.a}-vs-${c.b}`) return { comparison: c };
    if (slug === `${c.b}-vs-${c.a}`) return { redirect: c.path };
  }
  return null;
}

/** The other comparisons that share a product with this one (the "Related comparisons" row). */
export function relatedComparisons(
  list: readonly Comparison[],
  c: Comparison,
  limit = 4,
): Comparison[] {
  return list
    .filter((x) => x.path !== c.path && [x.a, x.b].some((h) => h === c.a || h === c.b))
    .slice(0, limit);
}

/**
 * Indexable when both products' own pages are (`productNoindex` false for each): a comparison of a
 * product the shop keeps out of search would send searchers to it anyway. The verdict and labels
 * are translated, so the rule is the same in both languages.
 */
export function comparisonIndexable(noindexA: boolean, noindexB: boolean): boolean {
  return !noindexA && !noindexB;
}

export interface VsRow {
  label: string;
  values: [string | null, string | null];
  /** 0 or 1 when one side is better on a rule the shop can stand behind (price only). */
  winner?: 0 | 1;
}

/** Spec rows: every label either product has, in first-seen order, matched case-insensitively. */
export function vsSpecRows(
  a: readonly { label: string; value: string }[],
  b: readonly { label: string; value: string }[],
): VsRow[] {
  const maps = [a, b].map((rows) => {
    const m = new Map<string, string>();
    for (const r of rows) if (!m.has(r.label.toLowerCase())) m.set(r.label.toLowerCase(), r.value);
    return m;
  });
  const labels: string[] = [];
  for (const r of [...a, ...b]) {
    if (!labels.some((l) => l.toLowerCase() === r.label.toLowerCase())) labels.push(r.label);
  }
  return labels.map((label) => ({
    label,
    values: [maps[0]!.get(label.toLowerCase()) ?? null, maps[1]!.get(label.toLowerCase()) ?? null],
  }));
}

/** Which product is cheaper (the "Best value" badge and the price row's winner), if either. */
export function cheaper(priceA: number | null, priceB: number | null): 0 | 1 | undefined {
  if (priceA === null || priceB === null || priceA === priceB) return undefined;
  return priceA < priceB ? 0 : 1;
}
