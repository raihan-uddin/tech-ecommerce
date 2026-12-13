import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";
import { loadClient } from "./client";

/**
 * IndexNow (issue 523, technical-seo-spec §6): tells Bing, Yandex and the other IndexNow engines
 * that indexable pages changed, so they re-crawl them within minutes. Google does not use it
 * (it reads the sitemaps).
 *
 * The URLs come from the storefront revalidation (lib/storefront-revalidate.ts: products, their
 * category pages) and are sent in batches like the Cloudflare purge: once no new URL arrived for
 * QUIET_MS, at the latest MAX_WAIT_MS after the first. One URL is sent at most once per
 * COOLDOWN_MS, so a busy product (stock reservations at checkout) is not pinged on every order.
 * Best effort: a failure is logged and recorded for the SEO Center, never thrown.
 *
 * Env: INDEXNOW_KEY (8–128 letters, digits or "-"); the storefront serves it at `/<key>.txt` on
 * the production host only. Unset = off. Pings go out only when STOREFRONT_URL's host is a
 * production domain of the client (client.json `domains`, bare or www., as the storefront's
 * `isProductionHost`), so a staging installation never pings even with the key set. URLs go to
 * STOREFRONT_URL's host only.
 */

export const ENDPOINT = "https://api.indexnow.org/indexnow";
/** The protocol's limit on URLs per request. */
export const URLS_PER_CALL = 10_000;
export const QUIET_MS = 10_000;
export const MAX_WAIT_MS = 60_000;
export const COOLDOWN_MS = 60 * 60 * 1000;
/** shop_setting key with today's count and the last answer, for the SEO Center. */
export const LOG_KEY = "indexnow_log";

export type IndexNowLog = {
  /** Bangladesh calendar day of `count`, YYYY-MM-DD. */
  day: string;
  count: number;
  last_at: string;
  last_status: number | null;
  last_urls: number;
  /** When "submit all" last ran (it is allowed once per SUBMIT_ALL_EVERY_MS). */
  last_submit_all_at?: string;
};

export const SUBMIT_ALL_EVERY_MS = 60 * 60 * 1000;

/** The configured key, or null when IndexNow is off (unset or not a valid key). */
export function indexNowKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = env.INDEXNOW_KEY?.trim();
  return key && /^[A-Za-z0-9-]{8,128}$/.test(key) ? key : null;
}

function origin(env: NodeJS.ProcessEnv): URL | null {
  try {
    return env.STOREFRONT_URL ? new URL(env.STOREFRONT_URL) : null;
  } catch {
    return null;
  }
}

function hostnameOf(host: string): string {
  return host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

/** A production domain or its www. form (the storefront's `isProductionHost`). */
export function isProductionHost(host: string, domains: readonly string[]): boolean {
  const h = hostnameOf(host);
  return domains.some((d) => h === d || h === `www.${d}`);
}

let domains: Promise<readonly string[]> | null = null;
/** The client's production domains (client.json), read once per process. Tests set them. */
export function productionDomains(): Promise<readonly string[]> {
  domains ??= loadClient().then((c) => (c as { domains?: string[] }).domains ?? []);
  return domains;
}
export function setProductionDomains(list: readonly string[] | null) {
  domains = list ? Promise.resolve(list) : null;
}

/** IndexNow is on: a valid key and STOREFRONT_URL on a production domain. Never throws. */
export async function indexNowReady(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const site = origin(env);
  if (!indexNowKey(env) || !site) return false;
  try {
    return isProductionHost(site.host, await productionDomains());
  } catch {
    return false;
  }
}

const queued = new Set<string>();
const lastSent = new Map<string, number>();
let firstAt = 0;
let timer: NodeJS.Timeout | null = null;
let container: MedusaContainer | null = null;
let submitting = false;

/** Queues page URLs for one batched ping. Off without INDEXNOW_KEY. Never throws. */
export function queueIndexNow(
  scope: MedusaContainer,
  urls: string[],
  env: NodeJS.ProcessEnv = process.env,
  now = Date.now(),
) {
  if (!indexNowKey(env) || !urls.length) return;
  const before = queued.size;
  for (const u of urls) if (now - (lastSent.get(u) ?? -Infinity) >= COOLDOWN_MS) queued.add(u);
  if (queued.size === before) return;
  container = scope;
  if (!timer) firstAt = now;
  else clearTimeout(timer);
  const delay = Math.min(QUIET_MS, firstAt + MAX_WAIT_MS - now);
  timer = setTimeout(() => void flushIndexNow(), Math.max(0, delay));
}

/** Sends what is queued now (also used by tests). Returns the number of requests made. */
export async function flushIndexNow(
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: typeof fetch = fetch,
  now = Date.now(),
): Promise<number> {
  if (timer) clearTimeout(timer);
  timer = null;
  const list = [...queued];
  queued.clear();
  if (!list.length || !container) return 0;
  for (const u of list) lastSent.set(u, now);
  const { calls } = await submitIndexNow(container, list, env, fetchFn);
  return calls;
}

/**
 * Sends `urls` now, in requests of at most URLS_PER_CALL, and records the result for the SEO
 * Center. Used by the queue and by the launch-day "submit all" action. URLs on another host are
 * dropped (the engines refuse the whole request otherwise).
 */
export async function submitIndexNow(
  scope: MedusaContainer,
  urls: string[],
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: typeof fetch = fetch,
  opts: { submitAll?: boolean } = {},
): Promise<{ calls: number; sent: number; status: number | null }> {
  const key = indexNowKey(env);
  const site = origin(env);
  const logger = scope.resolve<Logger>(ContainerRegistrationKeys.LOGGER);
  if (!key || !site || !(await indexNowReady(env))) return { calls: 0, sent: 0, status: null };
  const list = [...new Set(urls)].filter((u) => {
    try {
      return new URL(u).host === site.host;
    } catch {
      return false;
    }
  });
  let calls = 0;
  let sent = 0;
  let status: number | null = null;
  for (let i = 0; i < list.length; i += URLS_PER_CALL) {
    const urlList = list.slice(i, i + URLS_PER_CALL);
    try {
      const res = await fetchFn(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          host: site.host,
          key,
          keyLocation: `${site.origin}/${key}.txt`,
          urlList,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      status = res.status;
      // 200 and 202 (accepted, key check pending) are both fine.
      if (res.ok) sent += urlList.length;
      else logger.warn(`[indexnow] answered ${res.status}`);
    } catch (err) {
      status = null;
      logger.warn(`[indexnow] failed: ${(err as Error).name}`);
    }
    calls++;
  }
  if (calls || opts.submitAll) await recordPings(scope, sent, status, logger, opts.submitAll);
  return { calls, sent, status };
}

/** Today's date in Bangladesh, YYYY-MM-DD. */
export const dhakaDay = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(d);

/** The log after a ping: today's count grows, a new day starts from zero. */
export function nextLog(
  prev: IndexNowLog | null,
  sent: number,
  status: number | null,
  at = new Date(),
  submitAll = false,
): IndexNowLog {
  const day = dhakaDay(at);
  return {
    ...(prev?.last_submit_all_at ? { last_submit_all_at: prev.last_submit_all_at } : {}),
    ...(submitAll ? { last_submit_all_at: at.toISOString() } : {}),
    day,
    count: (prev?.day === day ? prev.count : 0) + sent,
    last_at: at.toISOString(),
    last_status: status,
    last_urls: sent,
  };
}

async function recordPings(
  scope: MedusaContainer,
  sent: number,
  status: number | null,
  logger: Logger,
  submitAll = false,
) {
  try {
    const settings = scope.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
    const [row] = await settings.listShopSettings({ key: LOG_KEY }, { take: 1 });
    const value = nextLog(
      (row?.value as IndexNowLog | undefined) ?? null,
      sent,
      status,
      new Date(),
      submitAll,
    );
    if (row) await settings.updateShopSettings({ id: row.id, value });
    else await settings.createShopSettings({ key: LOG_KEY, value });
  } catch (err) {
    logger.warn(`[indexnow] could not record the ping: ${(err as Error).message}`);
  }
}

/** Test helper: forget the cooldown memory. */
export function resetIndexNow() {
  if (timer) clearTimeout(timer);
  timer = null;
  queued.clear();
  lastSent.clear();
  container = null;
  submitting = false;
}

/**
 * The "submit all" lock (one at a time per process): `run` is called only when no other submit
 * is running; otherwise null is returned at once.
 */
export async function withSubmitLock<T>(run: () => Promise<T>): Promise<T | null> {
  if (submitting) return null;
  submitting = true;
  try {
    return await run();
  } finally {
    submitting = false;
  }
}

const locs = (xml: string) =>
  [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));

/**
 * Every URL in the storefront's sitemaps (the canonical, indexable pages: the sitemap builder
 * applies the noindex rules), for the launch-day "submit all". Read over `base` (the internal
 * storefront address); the child sitemaps named in the index are fetched there too.
 */
export async function sitemapUrls(base: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const get = async (url: string) => {
    // No redirects: the list must come from the storefront itself.
    const res = await fetchFn(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`sitemap ${new URL(url).pathname} answered ${res.status}`);
    return res.text();
  };
  const children = locs(await get(new URL("/sitemap.xml", base).href));
  const out = new Set<string>();
  for (const child of children) {
    const own = new URL(new URL(child).pathname, base).href;
    for (const u of locs(await get(own))) out.add(u);
  }
  return [...out];
}
