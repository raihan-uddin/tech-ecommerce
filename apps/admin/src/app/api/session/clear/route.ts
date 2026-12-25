import { NextResponse } from "next/server";
import { requestHttps } from "../../../../lib/request.ts";
import { SESSION_COOKIE, sessionCookie } from "../../../../lib/session-cookie.ts";

/** Drops the local cookie only. Sign-out that also ends the shop session is POST /api/session/logout. */
export function GET(request: Request) {
  const response = NextResponse.redirect(new URL("/login?error=expired", request.url), 303);
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookie(requestHttps(request)), maxAge: 0 });
  return response;
}
