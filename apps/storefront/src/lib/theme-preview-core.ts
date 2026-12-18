// Admin-only theme preview (issue 358): the rules shared by the start/exit routes, the proxy and
// the layout. No Next.js server APIs here, so the proxy and tests can import it.
//
// How it works: Admin → Theme & layout → Preview draft asks the backend for a signed token
// (30 minutes, tied to that staff member) and opens `/api/theme-preview?token=…`. That route
// checks the token with the backend, switches on Next.js draft mode (pages render per request,
// never from or into the ISR/data cache) and keeps the token in an HttpOnly cookie. The layout
// then reads the draft from the backend on every render and shows the preview bar. Customers have
// neither cookie, so their pages and every cached copy are the live theme.

/** Our cookie: the signed preview token. */
export const PREVIEW_COOKIE = "tn_theme_preview";
/** Next.js draft-mode cookie (set by `draftMode().enable()`). */
export const BYPASS_COOKIE = "__prerender_bypass";
/** Header the backend reads the token from (`GET /store/theme/preview`). */
export const PREVIEW_TOKEN_HEADER = "x-theme-preview-token";
/** Where the bar's "Exit preview" goes. */
export const PREVIEW_EXIT_PATH = "/api/theme-preview/exit";

/** Headers on every response while a preview cookie is present: per browser, never indexed. */
export const PREVIEW_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

/** A token as the backend signs it: base64url payload "." base64url HMAC-SHA256 (43 chars). */
export function isPreviewTokenShape(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.length <= 512 &&
    /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)
  );
}

/**
 * The cookie that carries the token: HttpOnly (no script reads it), Secure outside local dev,
 * SameSite=Lax, whole site, gone when the token expires.
 */
export function previewCookie(
  token: string,
  expiresAt: string,
  secure: boolean,
  now = Date.now(),
): {
  name: string;
  value: string;
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
  maxAge: number;
} {
  const left = Math.floor((Date.parse(expiresAt) - now) / 1000);
  return {
    name: PREVIEW_COOKIE,
    value: token,
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: Number.isFinite(left) ? Math.max(0, Math.min(left, 30 * 60)) : 0,
  };
}

/**
 * Where to land after starting or ending a preview: a path on this site only (never another
 * host, a protocol-relative `//x` or `/\x`, or an API route); anything else is the home page.
 */
export function safeReturnPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 500) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  if (/^\/api(?:\/|$)/.test(raw) || raw.includes("\\")) return "/";
  // No control characters (a header split or a hidden redirect).
  if ([...raw].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)) return "/";
  // A Location header is ASCII only: a Bangla or "€" path is percent-encoded (it arrives decoded
  // from the query), else the Response constructor throws. A lone surrogate cannot be: home.
  try {
    return encodeURI(raw);
  } catch {
    return "/";
  }
}

/** Whether a request carries either preview cookie (the proxy then marks it private + noindex). */
export function hasPreviewCookie(cookies: { has(name: string): boolean }): boolean {
  return cookies.has(PREVIEW_COOKIE) || cookies.has(BYPASS_COOKIE);
}
