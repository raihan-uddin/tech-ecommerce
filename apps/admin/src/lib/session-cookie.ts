const PRODUCTION = process.env.NODE_ENV === "production";

/**
 * Our cookie on the admin host. Medusa's own session cookie lives on the API host. In production
 * it is a `__Host-` cookie: always Secure, path /, no Domain, so no sub-domain can set or shadow it
 * (security review of PR 2320, L2). `next dev` over plain http keeps the plain name, which a
 * browser accepts without Secure.
 */
export const SESSION_COOKIE = PRODUCTION ? "__Host-tn_admin" : "tn_admin";

/** Matches the longest staff session (absolute_hours max 10). A shorter shop limit is enforced by the API. */
export const SESSION_MAX_AGE = 10 * 60 * 60;

/**
 * Strict: a link or form from another site never carries the staff session (every request that
 * uses it is this app's own; the pass-through also asks Sec-Fetch-Site). Secure always in
 * production; outside it, when the request came over https.
 */
export function sessionCookie(secure: boolean) {
  return {
    httpOnly: true as const,
    sameSite: "strict" as const,
    secure: PRODUCTION || secure,
    path: "/",
    maxAge: SESSION_MAX_AGE,
  };
}

/**
 * Caddy sets X-Forwarded-Proto. The browser connection to `next start` in tests is plain http,
 * so Secure follows the forwarded protocol when it is present and the request URL otherwise.
 */
export function requestIsHttps(input: {
  protocol: string;
  forwardedProto: string | null;
}): boolean {
  const forwarded = input.forwardedProto?.split(",")[0]?.trim();
  if (forwarded === "https") return true;
  if (forwarded === "http") return false;
  return input.protocol === "https:";
}

/** Drop or replace one cookie pair. The value is a JWT and must not contain a semicolon. */
export function replaceCookie(existing: string | null, name: string, value: string | null): string {
  const parts = (existing ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !part.startsWith(`${name}=`));
  if (value) parts.push(`${name}=${value}`);
  return parts.join("; ");
}
