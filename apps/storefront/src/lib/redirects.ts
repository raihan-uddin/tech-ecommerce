import { serverEnv } from "./env.ts";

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
 * The `Location` for a request path, or null. A rule is written without a locale and covers the
 * same page under every locale prefix: /bn/old → /bn/new. A trailing slash is ignored.
 */
export function redirectLocation(
  rules: RedirectRules,
  pathname: string,
  locales: readonly string[],
  defaultLocale: string,
): string | null {
  if (!rules.size) return null;
  let decoded: string;
  try {
    decoded = decodeURI(pathname);
  } catch {
    return null;
  }
  const clean = decoded.length > 1 ? decoded.replace(/\/+$/, "") || "/" : decoded;
  const first = clean.split("/")[1];
  const locale = locales.find((l) => l !== defaultLocale && l === first);
  const target = redirectTarget(rules, locale ? clean.slice(locale.length + 1) || "/" : clean);
  if (target === null) return null;
  return encodeURI(locale ? `/${locale}${target === "/" ? "" : target}` : target);
}

const TTL_MS = 60_000;
const TIMEOUT_MS = 2000;
const NONE: RedirectRules = new Map();

let cached: { at: number; rules: RedirectRules } | undefined;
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
    cached = { at: Date.now(), rules: res.ok ? toRedirectRules(await res.json()) : NONE };
  } catch (err) {
    // Backend down or slow: keep the list we have and try again after the usual minute.
    console.error("redirects: could not load the list", err);
    cached = { at: Date.now(), rules: cached?.rules ?? NONE };
  }
}

/**
 * The current rules. Only the very first request waits for the backend (at most 2 s); later
 * refreshes happen in the background while the list in memory keeps answering.
 */
export async function getRedirectRules(): Promise<RedirectRules> {
  if (!cached || Date.now() - cached.at >= TTL_MS) {
    loading ??= load().finally(() => {
      loading = undefined;
    });
    if (!cached) await loading;
  }
  return cached?.rules ?? NONE;
}
