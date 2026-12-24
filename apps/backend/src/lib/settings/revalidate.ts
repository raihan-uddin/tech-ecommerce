import { createHmac } from "node:crypto";
import type { Logger } from "@medusajs/framework/types";
import { PURGE_MAX_WAIT_MS, queuePurge } from "../cloudflare-purge";
import { inFlight } from "../in-flight";

/**
 * How long after a theme revalidation the shop host is purged a second time (issue 1454). The first
 * purge can wait PURGE_MAX_WAIT_MS for its turn; asked for before that, the second would become
 * one with it.
 */
export const THEME_REPURGE_MS = PURGE_MAX_WAIT_MS + 10_000;

/**
 * A theme publish is served stale while the storefront refreshes (issue 1454): the first request
 * after it still gets the old page, and the edge could keep that copy for its TTL. A second
 * purge of the host, once the storefront has rendered the new look, drops it. Fire and forget;
 * nothing is scheduled when Cloudflare is not configured.
 */
function repurgeAfterTheme(logger: Logger, env: NodeJS.ProcessEnv) {
  if (!env.CF_ZONE_ID || !env.CF_PURGE_TOKEN) return;
  const t = setTimeout(() => {
    logger.info?.("[purge] second shop purge after a theme publish");
    queuePurge(logger, { everything: true }, env);
  }, THEME_REPURGE_MS);
  t.unref?.();
}

/**
 * Tells the storefront to drop cached data for `tags` (ADR 0006): `POST <storefront>/api/
 * revalidate` signed as apps/storefront/src/lib/revalidate.ts expects (HMAC-SHA256 of
 * "<timestamp>.<body>" with REVALIDATE_SECRET). Best effort: a failure is logged, never thrown;
 * the storefront's own cache lifetime then applies.
 *
 * The call goes to STOREFRONT_INTERNAL_URL (production: http://storefront:3000 on the Docker
 * network; the public host does not serve /api). STOREFRONT_URL is the public address for
 * links in emails; it is used here only when no internal address is set (local development).
 *
 * `paths` are extra locale-free page paths to purge at the edge (a product's category pages).
 * The storefront answers with the full URLs to purge, in every locale, and they are queued for
 * the Cloudflare purge (#23); a `settings` or `theme` change purges the whole storefront host.
 */
export function revalidateStorefront(
  target: Target,
  logger: Logger,
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  return calls.track(tell(target, logger, env, fetchFn));
}

type Target = string[] | { tags: string[]; paths?: string[] };
const calls = inFlight();
/** Resolves when the calls to the storefront already under way have ended. */
export const revalidationsSettled = calls.settled;

async function tell(
  target: Target,
  logger: Logger,
  env: NodeJS.ProcessEnv,
  fetchFn: typeof fetch,
): Promise<boolean> {
  const base = env.STOREFRONT_INTERNAL_URL || env.STOREFRONT_URL;
  const secret = env.REVALIDATE_SECRET;
  if (!base || !secret) {
    logger.warn(
      "[revalidate] STOREFRONT_INTERNAL_URL (or STOREFRONT_URL) or REVALIDATE_SECRET not set: skipped",
    );
    return false;
  }
  const { tags, paths } = Array.isArray(target) ? { tags: target, paths: [] } : target;
  const body = JSON.stringify(paths?.length ? { tags, paths } : { tags });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature =
    "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  try {
    const res = await fetchFn(new URL("/api/revalidate", base), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature": signature,
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      logger.warn(`[revalidate] storefront answered ${res.status}`);
      return false;
    }
    const json = (await res.json().catch(() => ({}))) as { purge?: unknown };
    const urls = Array.isArray(json.purge)
      ? json.purge.filter((u): u is string => typeof u === "string")
      : [];
    queuePurge(
      logger,
      { urls, everything: tags.includes("settings") || tags.includes("theme") },
      env,
    );
    if (tags.includes("theme")) repurgeAfterTheme(logger, env);
    return true;
  } catch (err) {
    logger.warn(`[revalidate] failed: ${(err as Error).name}`);
    return false;
  }
}
