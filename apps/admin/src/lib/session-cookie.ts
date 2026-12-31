/** Our cookie on the admin host. Medusa's own session cookie lives on the API host. */
export const SESSION_COOKIE = "tn_admin";

/** Matches the longest staff session (absolute_hours max 10). A shorter shop limit is enforced by the API. */
export const SESSION_MAX_AGE = 10 * 60 * 60;

export function sessionCookie(secure: boolean) {
  return {
    httpOnly: true as const,
    sameSite: "lax" as const,
    secure,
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
