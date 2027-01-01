import { NextResponse } from "next/server";
import { SIGN_IN_ERRORS } from "../../../../lib/messages.ts";
import { requestHttps, sameOriginJson } from "../../../../lib/request.ts";
import { SESSION_COOKIE, sessionCookie } from "../../../../lib/session-cookie.ts";

/**
 * Drops the local cookie only, after the shop API refused the session (`SessionEnded`). Sign-out
 * that also ends the shop session is POST /api/session/logout. Only this app's own pages may ask
 * (issue 2322): another site cannot sign staff out.
 */
export function POST(request: Request) {
  if (!sameOriginJson(request.headers)) {
    return NextResponse.json({ error: SIGN_IN_ERRORS.refused }, { status: 403 });
  }
  const response = NextResponse.json({ next: "/login?error=expired" });
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookie(requestHttps(request)), maxAge: 0 });
  return response;
}
