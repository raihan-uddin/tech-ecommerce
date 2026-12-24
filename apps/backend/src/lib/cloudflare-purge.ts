import type { Logger } from "@medusajs/framework/types";
import { inFlight } from "./in-flight";
import { redisClient } from "./redis-check";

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
 * However long a burst takes (issue 1823), sends are PURGE_MAX_WAIT_MS apart, so there are at most
 * three a minute from one process. That keeps host purges, of which the Free plan allows 5 a
 * minute, within the limit; a slow import goes on by URL and does not empty the whole shop. A
 * single change still goes after PURGE_QUIET_MS.
 *
 * Env: CF_ZONE_ID and CF_PURGE_TOKEN (Zone → Cache Purge on this one zone). Unset = do nothing.
 * The queue lives in the process that revalidates: bulk changes (stock count, imports, price
 * lists) all arrive through event subscribers in the worker, so one burst is one queue. What is
 * still waiting when the process stops is sent then (`sendWaitingChanges`, storefront-revalidate.ts).
 */

/** Cloudflare's limit on URLs per purge request (every plan below Enterprise, checked Dec 2026). */
export const URLS_PER_CALL = 100;
/** More URL requests than this in one flush purge the host instead. */
export const MAX_URL_CALLS = 3;
/** Send once no new URL arrived for this long … */
export const PURGE_QUIET_MS = 3000;
/**
 * … or at the latest this long after the first one (inside the 60 s in which a change should
 * show). Also the shortest time between two sends.
 */
export const PURGE_MAX_WAIT_MS = 20_000;
/** The times in use. Only tests change them. */
export const purgeTiming = { quietMs: PURGE_QUIET_MS, maxWaitMs: PURGE_MAX_WAIT_MS };

/** Wait before the one retry of a failed purge. */
export const RETRY_MS = 2000;
/**
 * After a 429 the retry waits as long as Cloudflare's `Retry-After` says, up to the maximum.
 * Without one: 12 s, in which a limit of 5 a minute frees a place.
 */
export const RETRY_429_MS = 12_000;
export const RETRY_MAX_MS = 60_000;

const API = "https://api.cloudflare.com/client/v4";

const urls = new Set<string>();
let host = false;
let firstAt = 0;
let lastSent = -Infinity;
let timer: NodeJS.Timeout | null = null;
let log: Logger | null = null;

const configured = (env: NodeJS.ProcessEnv) => Boolean(env.CF_ZONE_ID && env.CF_PURGE_TOKEN);

/** Whether pages are purged at Cloudflare at all. */
export const purgeConfigured = () => configured(process.env);

/** ISO times of the last purge that ended, and of the last one of which a request failed twice. */
export type LastPurge = { at: string | null; failed_at: string | null };
/** Kept in Redis: the worker purges, the server shows it (Settings → System status). */
const LAST_KEY = "cloudflare-purge:last";
let lastHere: LastPurge = { at: null, failed_at: null };

/** Throws while Redis is not reachable. */
export async function lastPurge(): Promise<LastPurge> {
  const url = process.env.REDIS_URL;
  if (!url) return lastHere;
  const [at, failedAt] = await redisClient(url).hmget(LAST_KEY, "at", "failed_at");
  return { at: at ?? null, failed_at: failedAt ?? null };
}

/** A note for staff only: a purge never waits for it or fails with it. */
function noteLast(failed: boolean) {
  const at = new Date().toISOString();
  lastHere = { at, failed_at: failed ? at : lastHere.failed_at };
  const url = process.env.REDIS_URL;
  if (!url) return;
  void redisClient(url)
    .hset(LAST_KEY, failed ? { at, failed_at: at } : { at })
    .catch(() => undefined);
}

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
  const { quietMs, maxWaitMs } = purgeTiming;
  const at = Math.max(Math.min(now + quietMs, firstAt + maxWaitMs), lastSent + maxWaitMs);
  timer = setTimeout(() => void flushPurge(), Math.max(0, at - now));
}

const purges = inFlight();
/** Resolves when the purges already under way, with their retry, have ended. */
export const purgesSettled = purges.settled;

/** Sends what is queued now (also used by tests). Returns the number of purges (a retry is not counted). */
export function flushPurge(
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  return purges.track(sendQueued(env, fetchFn));
}

async function sendQueued(env: NodeJS.ProcessEnv, fetchFn: typeof fetch): Promise<number> {
  if (timer) clearTimeout(timer);
  timer = null;
  const list = [...urls];
  const wholeHost = host || list.length > URLS_PER_CALL * MAX_URL_CALLS;
  urls.clear();
  host = false;
  if ((!list.length && !wholeHost) || !log || !configured(env)) return 0;
  lastSent = Date.now();

  if (wholeHost) {
    const hostname = storefrontHost(env, list);
    if (!hostname) {
      log.warn("[purge] STOREFRONT_URL not set: host purge skipped");
      return 0;
    }
    noteLast(!(await send({ hosts: [hostname] }, env, fetchFn, log)));
    return 1;
  }
  const logger = log;
  const calls: Promise<boolean>[] = [];
  for (let i = 0; i < list.length; i += URLS_PER_CALL) {
    calls.push(send({ files: list.slice(i, i + URLS_PER_CALL) }, env, fetchFn, logger));
  }
  // Together: one that is refused and waits does not hold up the others.
  const done = await Promise.all(calls);
  noteLast(!done.every(Boolean));
  return calls.length;
}

function storefrontHost(env: NodeJS.ProcessEnv, list: string[]): string | null {
  try {
    return new URL(env.STOREFRONT_URL || list[0]!).hostname;
  } catch {
    return null;
  }
}

/** False when it failed twice. */
async function send(
  body: { files: string[] } | { hosts: string[] },
  env: NodeJS.ProcessEnv,
  fetchFn: typeof fetch,
  logger: Logger,
): Promise<boolean> {
  const problem = await attempt(body, env, fetchFn);
  if (!problem) return true;
  await new Promise((r) => setTimeout(r, problem.retryMs));
  const again = await attempt(body, env, fetchFn);
  if (again) logger.warn(`[purge] ${again.text} (tried twice)`);
  return !again;
}

/** How long to wait after a 429; `Retry-After` holds seconds. */
function retryAfterMs(res: Response) {
  const seconds = Number(res.headers.get("retry-after"));
  return seconds > 0 ? Math.min(seconds * 1000, RETRY_MAX_MS) : RETRY_429_MS;
}

/** One request. Returns what went wrong and when to try again, or null. */
async function attempt(
  body: { files: string[] } | { hosts: string[] },
  env: NodeJS.ProcessEnv,
  fetchFn: typeof fetch,
): Promise<{ text: string; retryMs: number } | null> {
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
    if (res.ok) return null;
    return {
      text: `Cloudflare answered ${res.status}`,
      retryMs: res.status === 429 ? retryAfterMs(res) : RETRY_MS,
    };
  } catch (err) {
    return { text: `failed: ${(err as Error).name}`, retryMs: RETRY_MS };
  }
}
