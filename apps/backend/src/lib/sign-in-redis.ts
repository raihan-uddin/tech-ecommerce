import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { checkRedis } from "./redis-check";

/** Shown to staff on the sign-in page. The storefront has its own text for a failed Google sign-in. */
export const SIGN_IN_UNAVAILABLE =
  "Sign-in is not possible right now. Please try again in a few minutes. / " +
  "এই মুহূর্তে সাইন-ইন করা যাচ্ছে না। কয়েক মিনিট পরে আবার চেষ্টা করুন।";

/**
 * Whether the cache remembers. It has its own connection, which can be back up to 2 seconds after
 * the one `checkRedis` uses, and answers "nothing there" until then. A read does not wait for the
 * connection but a write does (5 seconds at most), so the mark is written when it is not found.
 */
async function cacheRemembers(req: MedusaRequest): Promise<boolean> {
  const cache = req.scope.resolve(Modules.CACHING, { allowUnregistered: true });
  if (!cache) return true; // no Redis configured (tests)
  const key = "sign-in:ready";
  if (await cache.get({ key })) return true;
  await cache.set({ key, data: { ok: true }, ttl: 900, tags: [] });
  return !!(await cache.get({ key }));
}

/**
 * The sign-in steps that keep something in Redis: the admin's cookie session, two-step challenges
 * with their wrong-code counts, and Google's one-time `state`. Medusa's Redis cache does not fail
 * when Redis is down: it forgets what it is told and answers "nothing there", so a right code
 * would be refused as unknown and a Google sign-in would start that cannot end. Refused here
 * instead, before anything is checked, with a message that says what to do.
 */
export async function signInNeedsRedis(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if ((await checkRedis()) !== "down" && (await cacheRemembers(req))) return next();
  // Nothing to keep in the session: storing it would hold this answer back until Redis returns.
  delete (req as { session?: unknown }).session;
  res
    .status(503)
    .json({ type: "unexpected_state", code: "sign_in_unavailable", message: SIGN_IN_UNAVAILABLE });
}
