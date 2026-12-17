/**
 * Read the storefront's own feed counts (issues 504 and 510).
 * The shop's address only. No Merchant Center or Meta call.
 */

export const FEED_STATUS_PATH = "/feeds/status";

export type FeedShipping = "shown" | "missing";

export type FeedCounts = {
  included: number;
  excluded: Record<string, number>;
  shipping: FeedShipping;
  inside: number | null;
  outside: number | null;
};

export type FeedStatusBody =
  | { available: false; site_url: string | null }
  | ({ available: true; site_url: string | null } & FeedCounts);

/** http(s) origin only. Drops any userinfo and path. */
export function httpOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return null;
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Where to read `/feeds/status`. The internal address wins, same as IndexNow's submit-all. */
export function feedReadBase(env: NodeJS.ProcessEnv): string | null {
  return httpOrigin(env.STOREFRONT_INTERNAL_URL) ?? httpOrigin(env.STOREFRONT_URL);
}

/** The public address staff can open. Never the internal one. */
export function publicSiteUrl(env: NodeJS.ProcessEnv): string | null {
  return httpOrigin(env.STOREFRONT_URL);
}

const count = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const REASON_KEY = /^[a-z_]{1,40}$/;

/** The status JSON, or null when it is not the counts we publish. */
export function parseFeedStatus(value: unknown): FeedCounts | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (!count(row.included)) return null;
  if (row.shipping !== "shown" && row.shipping !== "missing") return null;
  if (!row.excluded || typeof row.excluded !== "object" || Array.isArray(row.excluded)) return null;
  const entries = Object.entries(row.excluded as Record<string, unknown>);
  if (entries.length > 20) return null;
  const excluded: Record<string, number> = {};
  for (const [key, amount] of entries) {
    if (!REASON_KEY.test(key) || !count(amount)) return null;
    excluded[key] = Math.floor(amount);
  }
  const inside =
    row.inside === null ? null : count(row.inside) ? Math.floor(row.inside) : undefined;
  const outside =
    row.outside === null ? null : count(row.outside) ? Math.floor(row.outside) : undefined;
  if (inside === undefined || outside === undefined) return null;
  if (row.shipping === "shown" && (inside === null || outside === null)) return null;
  return {
    included: Math.floor(row.included),
    excluded,
    shipping: row.shipping,
    inside: row.shipping === "shown" ? inside : null,
    outside: row.shipping === "shown" ? outside : null,
  };
}

export async function readFeedStatus(
  base: string,
  fetchFn: typeof fetch,
): Promise<FeedCounts | null> {
  const res = await fetchFn(new URL(FEED_STATUS_PATH, base).href, {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  try {
    return parseFeedStatus(await res.json());
  } catch {
    return null;
  }
}

/**
 * Counts when the storefront answers, otherwise `{ available: false }`.
 * A missing address, a non-200 (including 404 before this route is deployed), a bad body,
 * or a network error are all "not available". Never throws.
 */
export async function loadFeedStatus(
  env: NodeJS.ProcessEnv,
  fetchFn: typeof fetch,
): Promise<FeedStatusBody> {
  const site_url = publicSiteUrl(env);
  const base = feedReadBase(env);
  if (!base) return { available: false, site_url };
  try {
    const status = await readFeedStatus(base, fetchFn);
    if (!status) return { available: false, site_url };
    return { available: true, site_url, ...status };
  } catch {
    return { available: false, site_url };
  }
}
