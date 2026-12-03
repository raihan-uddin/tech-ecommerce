import { createHmac } from "node:crypto";
import type { Logger } from "@medusajs/framework/types";

/**
 * Tells the storefront to drop cached data for `tags` (ADR 0006): `POST <storefront>/api/
 * revalidate` signed as apps/storefront/src/lib/revalidate.ts expects (HMAC-SHA256 of
 * "<timestamp>.<body>" with REVALIDATE_SECRET). Best effort: a failure is logged, never thrown;
 * the storefront's own cache lifetime then applies.
 *
 * The call goes to STOREFRONT_INTERNAL_URL (production: http://storefront:3000 on the Docker
 * network; the public host does not serve /api). STOREFRONT_URL is the public address for
 * links in emails; it is used here only when no internal address is set (local development).
 */
export async function revalidateStorefront(
  tags: string[],
  logger: Logger,
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const base = env.STOREFRONT_INTERNAL_URL || env.STOREFRONT_URL;
  const secret = env.REVALIDATE_SECRET;
  if (!base || !secret) {
    logger.warn(
      "[revalidate] STOREFRONT_INTERNAL_URL (or STOREFRONT_URL) or REVALIDATE_SECRET not set: skipped",
    );
    return false;
  }
  const body = JSON.stringify({ tags });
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
    if (!res.ok) logger.warn(`[revalidate] storefront answered ${res.status}`);
    return res.ok;
  } catch (err) {
    logger.warn(`[revalidate] failed: ${(err as Error).name}`);
    return false;
  }
}
