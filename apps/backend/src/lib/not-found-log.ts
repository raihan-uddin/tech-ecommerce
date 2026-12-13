// The 404 log (issue 517): which missing addresses visitors ask for, and a guess where each one
// should go. Pure rules; the routes are api/store/not-found and api/admin/redirects/not-found.

import { hasLocalePrefix, normalizeRedirectPath } from "./redirects";

/** Days a log row is kept. */
export const NOT_FOUND_RETENTION_DAYS = 90;
/** Most different paths the log takes in one day: a scanner cannot fill the table. */
export const MAX_PATHS_PER_DAY = 3000;
const MAX_LOG_PATH = 200;
/** Never logged: the shop's own machinery. */
const SKIP = /^\/(?:api|_next|_vercel|sitemaps|feeds)(?:\/|$)|^\/(?:sitemap\.xml|robots\.txt)$/;

/**
 * The path to log for a missing page, or null when it is not worth a row: not a page address, a
 * file name (images, `.php` probes: the proxy does not run for those, so no redirect could fix
 * them), the shop's own machinery, or too long. A language prefix is dropped (a rule covers every
 * language) and the case is folded, as the proxy does.
 */
export function normalizeHitPath(input: unknown, locales: readonly string[]): string | null {
  const p = normalizeRedirectPath(input);
  if (!p || p === "/" || p.length > MAX_LOG_PATH) return null;
  const segments = p.split("/");
  const rest = locales.includes((segments[1] ?? "").toLowerCase())
    ? `/${segments.slice(2).join("/")}`
    : p;
  const folded = rest.toLowerCase();
  if (folded === "/" || hasLocalePrefix(folded, locales)) return null;
  if (SKIP.test(folded) || folded.split("/").at(-1)!.includes(".")) return null;
  return folded;
}

/** The host of a referrer URL, lower case, or null. Never a path or a query string. */
export function referrerHost(input: unknown): string | null {
  if (typeof input !== "string" || !input.trim() || input.length > 2000) return null;
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const host = url.hostname.toLowerCase();
    return /^[a-z0-9.-]{1,100}$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const bigrams = (s: string) => {
  const t = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const grams = new Map<string, number>();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  return { grams, total: Math.max(0, t.length - 1) };
};

/** Sørensen-Dice on letter pairs: 1 = same letters in the same order, 0 = nothing shared. */
function dice(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  if (!x.total || !y.total) return 0;
  let shared = 0;
  for (const [g, n] of x.grams) shared += Math.min(n, y.grams.get(g) ?? 0);
  return (2 * shared) / (x.total + y.total);
}

/** Share of the words of the shorter handle that the longer one has too. */
function wordOverlap(a: string, b: string): number {
  const x = new Set(words(a));
  const y = new Set(words(b));
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / Math.min(x.size, y.size);
}

/** 0..1: how alike two handles are (letter pairs, and several words in common). */
export function handleSimilarity(a: string, b: string): number {
  const d = dice(a, b);
  // A single shared word ("camera") is not enough on its own: two or more words must overlap.
  const shortest = Math.min(words(a).length, words(b).length);
  const o = shortest >= 2 ? wordOverlap(a, b) : 0;
  return Math.max(d, o >= 0.75 ? 0.7 * o + 0.3 * d : 0);
}

export type SuggestionCandidate = { path: string; handle: string; kind: "category" | "product" };
export type Suggestion = { path: string; kind: "category" | "product"; score: number };

/** The closest category or product to a missing path, by its last segment; null below `min`. */
export function suggestTarget(
  missingPath: string,
  candidates: readonly SuggestionCandidate[],
  min = 0.6,
): Suggestion | null {
  const slug = missingPath.split("/").filter(Boolean).at(-1) ?? "";
  if (!slug) return null;
  let best: Suggestion | null = null;
  for (const c of candidates) {
    if (c.path === missingPath) continue;
    const score = handleSimilarity(slug, c.handle);
    // On a tie a category wins: a shopper who lost a product page still lands somewhere useful.
    const better =
      !best ||
      score > best.score ||
      (score === best.score && c.kind === "category" && best.kind !== "category");
    if (better) best = { path: c.path, kind: c.kind, score };
  }
  return best && best.score >= min ? { ...best, score: Math.round(best.score * 100) / 100 } : null;
}
