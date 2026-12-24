import { serverEnv } from "./env.ts";
import { waitAtMost } from "./wait-at-most.ts";

// 301 redirects from the admin's Redirects list (technical-seo-spec §2; issue 261), applied in
// the proxy before a page is looked up. The whole list (GET /store/redirects) is kept in this
// server's memory for a minute, so a request costs one Map lookup and a change in the admin
// reaches the shop within a minute. The same rules answer every visitor.

export type RedirectRules = ReadonlyMap<string, string>;

/** Most rules followed for one request (a → b → c is answered as a → c). */
export const MAX_REDIRECT_HOPS = 5;

/** An internal path only ("/x"): never "//host", "/\host" or a URL, whatever the feed says. */
const SITE_PATH = /^\/(?![/\\])[^\s\\]*$/;

/** The feed as a lookup table; anything that is not a pair of site paths is dropped. */
export function toRedirectRules(feed: unknown): RedirectRules {
  const rows = (feed as { redirects?: unknown } | null)?.redirects;
  const rules = new Map<string, string>();
  for (const r of Array.isArray(rows) ? rows : []) {
    const { from_path: from, to_path: to } = (r ?? {}) as Record<string, unknown>;
    if (typeof from !== "string" || typeof to !== "string") continue;
    if (SITE_PATH.test(from) && SITE_PATH.test(to) && from !== "/") rules.set(from, to);
  }
  return rules;
}

/**
 * The paths the admin marked "gone" (rules of type 410, issue 517). Same safety as the 301 table:
 * only site paths, never the home page.
 */
export function toGonePaths(feed: unknown): ReadonlySet<string> {
  const rows = (feed as { redirects?: unknown } | null)?.redirects;
  const gone = new Set<string>();
  for (const r of Array.isArray(rows) ? rows : []) {
    const { from_path: from, type } = (r ?? {}) as Record<string, unknown>;
    if (type === "410" && typeof from === "string" && SITE_PATH.test(from) && from !== "/") {
      gone.add(from);
    }
  }
  return gone;
}

/**
 * Whether a request path is on the gone list. Like the 301 rules, a rule is written without a
 * locale and covers `/bn/…` (and an explicit default-locale prefix) too; a trailing slash and the
 * letter case of the request are ignored.
 */
export function isGone(
  gone: ReadonlySet<string>,
  pathname: string,
  locales: readonly string[],
  defaultLocale: string,
): boolean {
  if (!gone.size) return false;
  let decoded: string;
  try {
    decoded = decodeURI(pathname.length > 1 ? pathname.replace(/\/+$/, "") || "/" : pathname);
  } catch {
    return false;
  }
  const first = (decoded.split("/")[1] ?? "").toLowerCase();
  const prefixed =
    first === defaultLocale || locales.some((l) => l !== defaultLocale && l === first);
  const rest = prefixed ? decoded.slice(first.length + 1) || "/" : decoded;
  return gone.has(rest) || gone.has(rest.toLowerCase());
}

/**
 * Where a locale-free `path` ends up: chains are followed, so the visitor gets one hop. null when
 * no rule applies, or when the rules loop (the admin refuses loops; this is the safety net).
 */
export function redirectTarget(rules: RedirectRules, path: string): string | null {
  const seen = new Set([path]);
  let at = path;
  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
    const next = rules.get(at);
    if (next === undefined) break;
    if (seen.has(next)) return null;
    seen.add(next);
    at = next;
  }
  return at === path ? null : at;
}

/**
 * Routes whose dynamic segment carries a case-sensitive backend ID (Medusa ULID) or payment
 * callback; uppercase → lowercase folding must never alter their ID segment (issue 852). A shared
 * package code (`/b/{code}`, issue 600) is case-sensitive base64url too.
 */
const PRESERVE_CASE = /^\/(?:account\/orders\/[^/]+|checkout\/payment\/callback|b\/[^/]+)(?:\/|$)/i;

/**
 * Lowercase the raw pathname outside `%XX` percent-escapes, so reserved escapes (`%2F`, `%2B`)
 * and UTF-8 Bangla escapes (`%E0%A6…`) are never double-encoded or rewritten (PR 1040 review).
 */
function lowerRawPath(raw: string): string {
  return raw.replace(
    /(%[0-9A-Fa-f]{2})|([^%]+)/g,
    (_, esc: string | undefined, literal: string | undefined) => esc ?? literal!.toLowerCase(),
  );
}

/**
 * The `Location` for a request path, or null.
 * - A rule is written without a locale and covers the same page under every locale prefix:
 *   `/bn/old → /bn/new`, `/en/old → /new` (in one hop). A trailing slash is ignored.
 * - Uppercase paths 301 to lowercase in one hop (issue 852): if the lowercased path also matches
 *   a redirect rule (e.g. `/OLD-CAMERAS` or `/BN/OLD-CAMERAS`), the visitor goes straight to the
 *   rule's target in one hop. Reserved `%XX` escapes, case-sensitive order ID routes, and
 *   percent-encoded Bangla URLs are preserved untouched.
 */
export function redirectLocation(
  rules: RedirectRules,
  pathname: string,
  locales: readonly string[],
  defaultLocale: string,
): string | null {
  const rawClean = pathname.length > 1 ? pathname.replace(/\/+$/, "") || "/" : pathname;
  let decoded: string;
  try {
    decoded = decodeURI(rawClean);
  } catch {
    return null;
  }
  const firstRaw = rawClean.split("/")[1] ?? "";
  const firstLower = firstRaw.toLowerCase();
  const locale = locales.find((l) => l !== defaultLocale && l === firstLower);
  const hasDefaultPrefix = firstLower === defaultLocale;
  const rawRest =
    locale || hasDefaultPrefix ? rawClean.slice(firstRaw.length + 1) || "/" : rawClean;
  const decodedRest =
    locale || hasDefaultPrefix ? decoded.slice(firstRaw.length + 1) || "/" : decoded;
  const decodedRestLower = decodedRest.toLowerCase();
  const rawRestLower = lowerRawPath(rawRest);

  if (rules.size) {
    // Prefer an exact rule match (for any legacy mixed-case admin rule), then the lowercase path
    // so `/OLD-CAMERAS` resolves directly to `/cctv-camera` in a single 301 hop.
    const target =
      redirectTarget(rules, decodedRest) ??
      (decodedRestLower !== decodedRest ? redirectTarget(rules, decodedRestLower) : null);
    if (target !== null) {
      return encodeURI(locale ? `/${locale}${target === "/" ? "" : target}` : target);
    }
  }

  // No redirect rule matched: fold uppercase page paths to lowercase in one hop, dropping an
  // explicit default-locale prefix (`/EN/Foo` → `/foo`) so next-intl doesn't add a second hop.
  if (PRESERVE_CASE.test(rawRest)) {
    if (locale && firstRaw !== locale) {
      const target = `/${locale}${rawRest}`;
      return SITE_PATH.test(target) ? target : null;
    }
    if (hasDefaultPrefix && firstRaw !== defaultLocale) {
      return SITE_PATH.test(rawRest) ? rawRest : null;
    }
    return null;
  }

  const rawLowered = lowerRawPath(rawClean);
  if (rawLowered === rawClean) return null;

  if (hasDefaultPrefix) {
    // `/EN/Old-Cameras` resolves straight to the redirect rule target in one hop if one exists.
    if (rules.size) {
      const target = redirectTarget(rules, decodedRestLower);
      if (target !== null) return encodeURI(target);
    }
    return SITE_PATH.test(rawRestLower) ? rawRestLower : null;
  }

  const lowered = locale ? `/${locale}${rawRestLower === "/" ? "" : rawRestLower}` : rawRestLower;
  return lowered !== rawClean && SITE_PATH.test(lowered) ? lowered : null;
}

const TTL_MS = 60_000;
const TIMEOUT_MS = 2000;
/** The most a request waits for the first list (issue 1306); it then goes on without rules. */
const WAIT_MS = 300;
const NONE: RedirectRules = new Map();
const NO_GONE: ReadonlySet<string> = new Set();

let cached: { at: number; rules: RedirectRules; gone: ReadonlySet<string> } | undefined;
let loading: Promise<void> | undefined;

async function load(): Promise<void> {
  const env = serverEnv();
  try {
    const res = await fetch(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/redirects`, {
      headers: env.MEDUSA_PUBLISHABLE_KEY
        ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
        : {},
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 404 = a backend without the route yet: no redirects.
    if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    const feed: unknown = res.ok ? await res.json() : null;
    cached = {
      at: Date.now(),
      rules: feed ? toRedirectRules(feed) : NONE,
      gone: feed ? toGonePaths(feed) : NO_GONE,
    };
  } catch (err) {
    // Backend down or slow: keep the list we have and try again after the usual minute.
    console.error("redirects: could not load the list", err);
    cached = {
      at: Date.now(),
      rules: cached?.rules ?? NONE,
      gone: cached?.gone ?? NO_GONE,
    };
  }
}

/**
 * The current rules. Only the very first request waits for the backend (at most WAIT_MS); later
 * refreshes happen in the background while the list in memory keeps answering.
 */
export async function getRedirectRules(): Promise<RedirectRules> {
  if (!cached || Date.now() - cached.at >= TTL_MS) {
    loading ??= load().finally(() => {
      loading = undefined;
    });
    if (!cached) await waitAtMost(loading, WAIT_MS);
  }
  return cached?.rules ?? NONE;
}

/** The "gone" paths (410), from the same list and the same minute of memory as the 301 rules. */
export async function getGonePaths(): Promise<ReadonlySet<string>> {
  await getRedirectRules();
  return cached?.gone ?? NO_GONE;
}
