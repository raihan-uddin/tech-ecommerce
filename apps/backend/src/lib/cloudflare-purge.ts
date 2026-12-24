import type { Logger } from "@medusajs/framework/types";

/**
 * Cloudflare edge purge after a storefront revalidation (#23, ADR 0006 §2–3). The storefront's
 * `/api/revalidate` answers with the page URLs to purge (product pages, home, the product's
 * category pages, in every locale); they are queued here and sent in batches. Best effort: a
 * failure is tried once more, then logged, never thrown. The edge copy then runs out by itself:
 * after 60 s, or on the pages of `EDGE_STALE_PAGES` (issue 1098) after about 6 minutes.
 *
 * A purge by URL works only if the zone's cache rule matches the PURGE method too. With a rule for
 * GET alone Cloudflare answers success and removes nothing (docs/runbooks/cache-purge.md).
 *
 * Purge by URL, not by cache tag: tags would need a `Cache-Tag` header at the proxy and are
 * limited to 5 requests a minute on the Free plan, while URL purge allows 800 URLs a second.
 * A burst that would need more than MAX_URL_CALLS requests (a 500-row stock count) and a
 * settings change (header and footer on every page) purge the storefront host instead: one call.
 *
 * Env: CF_ZONE_ID and CF_PURGE_TOKEN (Zone → Cache Purge on this one zone). Unset = do nothing.
 * The queue lives in the process that revalidates: bulk changes (stock count, imports, price
 * lists) all arrive through event subscribers in the worker, so one burst is one queue.
 */

/** Cloudflare's limit on URLs per purge request (every plan below Enterprise, checked Dec 2026). */
export const URLS_PER_CALL = 100;
/** More URL requests than this in one flush purge the host instead (#23: ≤ 5 calls per burst). */
export const MAX_URL_CALLS = 5;
/** Send once no new URL arrived for this long … */
export const PURGE_QUIET_MS = 3000;
/** The quiet time in use. Only tests change it. */
export const purgeTiming = { quietMs: PURGE_QUIET_MS };
/** … or at the latest this long after the first one (inside the 60 s in which a change should show). */
export const PURGE_MAX_WAIT_MS = 20_000;

/** Wait before the one retry of a failed purge. */
export const RETRY_MS = 2000;

const API = "https://api.cloudflare.com/client/v4";

const urls = new Set<string>();
let host = false;
let firstAt = 0;
let timer: NodeJS.Timeout | null = null;
let log: Logger | null = null;

const configured = (env: NodeJS.ProcessEnv) => Boolean(env.CF_ZONE_ID && env.CF_PURGE_TOKEN);

/** Queues page URLs, or the whole storefront host (`everything`), for one batched purge. */
export function queuePurge(
  logger: Logger,
  items: { urls?: string[]; everything?: boolean },
  env: NodeJS.ProcessEnv = process.env,
) {
  if (!configured(env)) return;
  const before = urls.size;
  for (const u of items.urls ?? []) urls.add(u);
  if (items.everything) host = true;
  if (urls.size === before && !items.everything) return;
  log = logger;
  const now = Date.now();
  if (!timer) firstAt = now;
  else clearTimeout(timer);
  const delay = Math.min(purgeTiming.quietMs, firstAt + PURGE_MAX_WAIT_MS - now);
  timer = setTimeout(() => void flushPurge(), Math.max(0, delay));
}

/** Sends what is queued now (also used by tests). Returns the number of purges (a retry is not counted). */
export async function flushPurge(
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  if (timer) clearTimeout(timer);
  timer = null;
  const list = [...urls];
  const wholeHost = host || list.length > URLS_PER_CALL * MAX_URL_CALLS;
  urls.clear();
  host = false;
  if ((!list.length && !wholeHost) || !log || !configured(env)) return 0;

  if (wholeHost) {
    const hostname = storefrontHost(env, list);
    if (!hostname) {
      log.warn("[purge] STOREFRONT_URL not set: host purge skipped");
      return 0;
    }
    await send({ hosts: [hostname] }, env, fetchFn, log);
    return 1;
  }
  let calls = 0;
  for (let i = 0; i < list.length; i += URLS_PER_CALL) {
    await send({ files: list.slice(i, i + URLS_PER_CALL) }, env, fetchFn, log);
    calls++;
  }
  return calls;
}

function storefrontHost(env: NodeJS.ProcessEnv, list: string[]): string | null {
  try {
    return new URL(env.STOREFRONT_URL || list[0]!).hostname;
  } catch {
    return null;
  }
}

async function send(
  body: { files: string[] } | { hosts: string[] },
  env: NodeJS.ProcessEnv,
  fetchFn: typeof fetch,
  logger: Logger,
) {
  const problem = await attempt(body, env, fetchFn);
  if (!problem) return;
  await new Promise((r) => setTimeout(r, RETRY_MS));
  const again = await attempt(body, env, fetchFn);
  if (again) logger.warn(`[purge] ${again} (tried twice)`);
}

/** One request. Returns what went wrong, or null. */
async function attempt(
  body: { files: string[] } | { hosts: string[] },
  env: NodeJS.ProcessEnv,
  fetchFn: typeof fetch,
): Promise<string | null> {
  try {
    const res = await fetchFn(`${API}/zones/${encodeURIComponent(env.CF_ZONE_ID!)}/purge_cache`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.CF_PURGE_TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? null : `Cloudflare answered ${res.status}`;
  } catch (err) {
    return `failed: ${(err as Error).name}`;
  }
}
