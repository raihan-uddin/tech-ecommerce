import { NextResponse, type NextRequest } from "next/server";
import { gate, type TokenState } from "./lib/gate.ts";
import { medusaOrigin, refreshToken } from "./lib/medusa-auth.ts";
import { clientIp } from "./lib/request.ts";
import { contentSecurityPolicy, makeNonce } from "./lib/security-headers.ts";
import {
  replaceCookie,
  requestIsHttps,
  SESSION_COOKIE,
  sessionCookie,
} from "./lib/session-cookie.ts";
import { isSessionToken, readClaims, shouldRefresh } from "./lib/token.ts";

/**
 * Optimistic cookie check, plus a refresh when the bearer is near the staff idle limit.
 * The refresh has to set the cookie before the page reads it. The page still loads
 * permissions and clears the cookie if the API refuses the token.
 * Every answer gets a Content-Security-Policy with a fresh script nonce (issue 2322). The same
 * policy goes on the request, where Next reads the nonce for its own scripts.
 */
export async function proxy(request: NextRequest) {
  const policy = contentSecurityPolicy(
    makeNonce(),
    process.env.NODE_ENV !== "production",
    (process.env.TN_ADMIN_MEDIA_DOMAINS ?? "").split(","),
  );
  const raw = request.cookies.get(SESSION_COOKIE)?.value ?? null;
  const now = Math.floor(Date.now() / 1000);
  const decision = gate({
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    token: tokenState(raw, now),
  });

  let current = decision.clear ? null : raw;
  let clear = decision.clear;
  let redirectTo = decision.redirect;

  if (decision.refresh && current) {
    const origin = medusaOrigin(process.env.MEDUSA_BACKEND_URL);
    if (origin) {
      const refreshed = await refreshToken(fetch, origin, current, clientIp(request.headers));
      if (refreshed.ok) current = refreshed.token;
      else if (refreshed.gone) {
        current = null;
        clear = true;
        if (!request.nextUrl.pathname.startsWith("/api/")) redirectTo = "/login?error=expired";
      }
    }
  }

  const secure = requestIsHttps({
    protocol: request.nextUrl.protocol,
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });

  if (redirectTo) {
    const response = NextResponse.redirect(new URL(redirectTo, request.url));
    response.headers.set("content-security-policy", policy);
    writeCookie(response, secure, raw, current, clear);
    return response;
  }

  const headers = new Headers(request.headers);
  headers.set("cookie", replaceCookie(request.headers.get("cookie"), SESSION_COOKIE, current));
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  writeCookie(response, secure, raw, current, clear);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

function tokenState(token: string | null, now: number): TokenState {
  if (!token) return "missing";
  if (!isSessionToken(token)) return "bad";
  const claims = readClaims(token);
  if (!claims) return "bad";
  return shouldRefresh(claims, now) ? "stale" : "ok";
}

function writeCookie(
  response: NextResponse,
  secure: boolean,
  previous: string | null,
  current: string | null,
  clear: boolean,
) {
  if (clear || (previous && !current)) {
    response.cookies.set(SESSION_COOKIE, "", { ...sessionCookie(secure), maxAge: 0 });
  } else if (current && current !== previous) {
    response.cookies.set(SESSION_COOKIE, current, sessionCookie(secure));
  }
}
