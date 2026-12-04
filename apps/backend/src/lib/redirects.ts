// 301 redirects (technical-seo-spec §2; issue 261). Staff manage "old path → new path" pairs in
// the admin; the storefront proxy reads them from GET /store/redirects and answers 301. Pure
// rules here; the storefront keeps its own copy of the lookup (apps/storefront/src/lib/redirects.ts).

export const MAX_REDIRECT_PATH = 500;
/** Paths the storefront never redirects (its own machinery) or must never lose (the home page). */
const RESERVED = /^\/(?:api|_next|sitemaps|sitemap\.xml|robots\.txt)(?:\/|$)/;

/**
 * A site path as stored: starts with one "/", no host, query, fragment, spaces, control
 * characters or backslashes, no trailing slash. A percent-encoded path (a Bangla slug copied
 * from the address bar) is stored decoded, which is how the storefront compares it.
 * null = not acceptable.
 */
export function normalizeRedirectPath(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let p: string;
  try {
    p = decodeURI(input.trim());
  } catch {
    return null; // a broken %-escape
  }
  if (p.length > 1) p = p.replace(/\/+$/, "");
  if (!p || p.length > MAX_REDIRECT_PATH) return null;
  // Only an internal path: "/x", never "//host", "/\host" or a URL.
  if (!/^\/(?![/\\])[^\s\\?#\p{Cc}]*$/u.test(p)) return null;
  if (p.includes("//")) return null;
  return p;
}

/**
 * Whether `path` is under one of the shop's locale prefixes (/bn, /bn/…, and the default
 * locale's /en too). Rules are written without a locale: the storefront applies one rule under
 * every prefix, and a default-locale prefix would bounce against its own "/en/x → /x" redirect.
 */
export function hasLocalePrefix(path: string, locales: readonly string[]): boolean {
  return locales.includes(path.split("/")[1]!);
}

/** Whether staff may redirect *from* this path: not the home page, not a reserved path. */
export function canRedirectFrom(path: string): boolean {
  return path !== "/" && !RESERVED.test(path);
}

/**
 * Whether adding `from → to` to `existing` (which has no loop) would make one: a → b → a. A new
 * loop must pass through the new pair, so following the targets from `from` finds it.
 */
export function redirectLoops(
  existing: readonly { from_path: string; to_path: string }[],
  from: string,
  to: string,
): boolean {
  const next = new Map(existing.map((r) => [r.from_path, r.to_path]));
  next.set(from, to);
  let at = from;
  for (let hop = 0; hop <= existing.length + 1; hop++) {
    const target = next.get(at);
    if (target === undefined) return false;
    if (target === from) return true;
    at = target;
  }
  return true;
}
