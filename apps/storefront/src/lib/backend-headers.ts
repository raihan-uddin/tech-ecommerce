import "server-only";
import { cookies, headers } from "next/headers";

// Headers for server-to-server calls made on behalf of a shopper (server actions: demand forms,
// add to cart). Without them every shopper shares the storefront server's IP, so the backend's
// per-IP rate limit becomes one global bucket, and signed-in customers are not linked.
// Never used for cached catalogue reads (those are not per shopper).

/** Customer session token (Medusa JWT), set by the account pages (Day 4) as an httpOnly cookie. */
export const AUTH_COOKIE = "tn_auth";

/** Only IP characters: nothing else is ever copied into an outgoing header. */
const IP = /^[0-9a-fA-F:.]{2,45}$/;

/**
 * The shopper's IP. Cloudflare sets `cf-connecting-ip` (Caddy passes it on). Otherwise the LAST
 * `x-forwarded-for` entry, the one our proxy appended: earlier entries come from the client and
 * can be spoofed.
 */
export function clientIp(h: Pick<Headers, "get">): string | null {
  const cf = h.get("cf-connecting-ip")?.trim();
  if (cf && IP.test(cf)) return cf;
  const last = h.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return last && IP.test(last) ? last : null;
}

/**
 * True for JSON posted by one of our own pages (issue 1637). The anonymous beacons (404 log,
 * builder counter) are passed on only then, so another website cannot add to the counts through
 * its visitors. Our pages send them as an `application/json` Blob or fetch, and every current
 * browser adds `sec-fetch-site`; one that does not (Safari before 16.4) is not counted.
 */
export function sameOriginJson(h: Pick<Headers, "get">): boolean {
  return (
    h.get("sec-fetch-site") === "same-origin" &&
    h.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json"
  );
}

/** `x-forwarded-for` with the shopper's IP and, when signed in, the customer's bearer token. */
export async function backendClientHeaders(): Promise<Record<string, string>> {
  const [h, jar] = await Promise.all([headers(), cookies()]);
  const ip = clientIp(h);
  const token = jar.get(AUTH_COOKIE)?.value;
  return {
    ...(ip ? { "x-forwarded-for": ip } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}
