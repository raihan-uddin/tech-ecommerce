// "X vs Y" comparison pages (issue 194; technical-seo-spec §2): staff keep them in admin
// (`GET /store/comparisons`). Each lives at one canonical path, `/compare/{a}-vs-{b}`; the reverse
// order is sent there with a 301. Indexable only once staff wrote it and while both products' own
// pages are.

import { publicStaffName } from "@technova/clients/staff-name";

type L10n = { en: string; bn: string };
type L10nList = { en: string[]; bn: string[] };
export type ComparisonBadge = "best_value" | "best_performance";

/** One product's side of the page, as staff wrote it (F-49 252:60422). */
export interface ComparisonSide {
  pros: L10nList;
  cons: L10nList;
  bestFor: L10n;
  badge: ComparisonBadge | null;
}

/** The page's written content (issue 194): the staff's own words, not the products'. */
export interface ComparisonContent {
  a: ComparisonSide;
  b: ComparisonSide;
  ourVerdict: L10n;
  authorRole: L10n;
  authorBio: L10n;
}

export interface Comparison {
  /** Locale-free canonical path. */
  path: string;
  /** Product handles, in the page's order, and their names. */
  a: string;
  b: string;
  titles: [string, string];
  verdict: { en: string; bn: string };
  /** `name` null = the saved name cannot be shown (issue 1736): the page names the shop. */
  author: { name: string | null; url: string | null };
  /** null = not written yet: the page shows the products' own pros and cons, out of search. */
  content: ComparisonContent | null;
  updatedAt: string;
}

const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const rec = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const l10n = (v: unknown): L10n => ({ en: str(rec(v).en).trim(), bn: str(rec(v).bn).trim() });
const list = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => str(x).trim()).filter(Boolean);
const l10nList = (v: unknown): L10nList => ({ en: list(rec(v).en), bn: list(rec(v).bn) });

/** The written content from the Store API (shape checked again: a bad row never breaks a page). */
export function toComparisonContent(raw: unknown): ComparisonContent | null {
  if (!raw || typeof raw !== "object") return null;
  const c = rec(raw);
  const side = (v: unknown): ComparisonSide => {
    const sd = rec(v);
    return {
      pros: l10nList(sd.pros),
      cons: l10nList(sd.cons),
      bestFor: l10n(sd.best_for),
      badge: sd.badge === "best_value" || sd.badge === "best_performance" ? sd.badge : null,
    };
  };
  return {
    a: side(c.a),
    b: side(c.b),
    ourVerdict: l10n(c.our_verdict),
    authorRole: l10n(c.author_role),
    authorBio: l10n(c.author_bio),
  };
}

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
        author: {
          name: publicStaffName(row.author_name),
          url: url.startsWith("https://") ? url : null,
        },
        content: toComparisonContent(row.content),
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

/** Staff wrote the page: "Our verdict" in English (owner, 16 Dec: no written content, no search). */
export function hasWrittenContent(c: Pick<Comparison, "content">): boolean {
  return !!c.content?.ourVerdict.en;
}

/**
 * Indexable when staff wrote the page (`hasWrittenContent`) and both products' own pages are
 * indexable (`productNoindex` false for each): a comparison of a product the shop keeps out of
 * search would send searchers to it anyway. The same in both languages.
 */
export function comparisonIndexable(
  noindexA: boolean,
  noindexB: boolean,
  written: boolean,
): boolean {
  return written && !noindexA && !noindexB;
}

/** About 200 words a minute: the byline's "N min read" for the page's own words, at least 1. */
export function readMinutes(texts: readonly string[]): number {
  const words = texts.join(" ").split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

export interface VsRow {
  label: string;
  values: [string | null, string | null];
  /**
   * 0 or 1 when one side is better on a rule the shop can stand behind: a number attribute whose
   * admin rule says higher or lower is better (issue 194), or the lower price.
   */
  winner?: 0 | 1;
}

/** A spec as the page compares it: text, and for ruled number attributes the number and rule. */
export interface VsSpec {
  label: string;
  value: string;
  number?: number;
  better?: "higher" | "lower";
}

/** Which side wins on a ruled number: both numbers, the same rule, and different values. */
function numberWinner(a: VsSpec | undefined, b: VsSpec | undefined): 0 | 1 | undefined {
  if (a?.number === undefined || b?.number === undefined) return undefined;
  if (!a.better || a.better !== b.better || a.number === b.number) return undefined;
  const aWins = a.better === "higher" ? a.number > b.number : a.number < b.number;
  return aWins ? 0 : 1;
}

/**
 * Spec rows: every label either product has, in first-seen order, matched case-insensitively,
 * with the winner of each row that has a rule (no rule = no winner).
 */
export function vsSpecRows(a: readonly VsSpec[], b: readonly VsSpec[]): VsRow[] {
  const maps = [a, b].map((rows) => {
    const m = new Map<string, VsSpec>();
    for (const r of rows) if (!m.has(r.label.toLowerCase())) m.set(r.label.toLowerCase(), r);
    return m;
  });
  const labels: string[] = [];
  for (const r of [...a, ...b]) {
    if (!labels.some((l) => l.toLowerCase() === r.label.toLowerCase())) labels.push(r.label);
  }
  return labels.map((label) => {
    const [x, y] = maps.map((m) => m.get(label.toLowerCase()));
    const winner = numberWinner(x, y);
    return {
      label,
      values: [x?.value ?? null, y?.value ?? null],
      ...(winner === undefined ? {} : { winner }),
    };
  });
}

/** Which product is cheaper (the "Best value" badge and the price row's winner), if either. */
export function cheaper(priceA: number | null, priceB: number | null): 0 | 1 | undefined {
  if (priceA === null || priceB === null || priceA === priceB) return undefined;
  return priceA < priceB ? 0 : 1;
}
