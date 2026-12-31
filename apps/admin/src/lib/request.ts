import { requestIsHttps } from "./session-cookie.ts";

// clientIp and sameOriginJson follow apps/storefront/src/lib/backend-headers.ts: both apps sit
// behind the same proxy. Change them together.

type HeaderReader = Pick<Headers, "get">;

/** Only IP characters: nothing else is ever copied into an outgoing header. */
const IP = /^[0-9a-fA-F:.]{2,45}$/;

/**
 * The staff member's address. Cloudflare sets `cf-connecting-ip` (Caddy passes it on). Otherwise
 * the last `x-forwarded-for` entry, the one our own proxy added.
 */
export function clientIp(h: HeaderReader): string | undefined {
  const cf = h.get("cf-connecting-ip")?.trim();
  if (cf && IP.test(cf)) return cf;
  const last = h.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return last && IP.test(last) ? last : undefined;
}

/** True for JSON sent by one of this app's own pages. Every route that changes something asks it. */
export function sameOriginJson(h: HeaderReader): boolean {
  return (
    h.get("sec-fetch-site") === "same-origin" &&
    h.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json"
  );
}

export function requestHttps(request: Request): boolean {
  return requestIsHttps({
    protocol: new URL(request.url).protocol,
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
}
