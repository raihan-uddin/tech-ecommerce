import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { endRemoteSession, medusaOrigin } from "../../../../lib/medusa-auth.ts";
import { SIGN_IN_ERRORS } from "../../../../lib/messages.ts";
import { clientIp, requestHttps, sameOriginJson } from "../../../../lib/request.ts";
import { SESSION_COOKIE, sessionCookie } from "../../../../lib/session-cookie.ts";
import { isSessionToken } from "../../../../lib/token.ts";

/** Ends the staff session at the shop API and drops the cookie. */
export async function POST(request: Request) {
  if (!sameOriginJson(request.headers)) {
    return NextResponse.json({ error: SIGN_IN_ERRORS.refused }, { status: 403 });
  }
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const origin = medusaOrigin(process.env.MEDUSA_BACKEND_URL);
  if (token && isSessionToken(token)) {
    const ended =
      origin !== null && (await endRemoteSession(fetch, origin, token, clientIp(request.headers)));
    // The cookie goes either way; the session then lasts until its idle limit.
    if (!ended) console.error("sign-out: the shop API did not end the staff session");
  }
  const response = NextResponse.json({ next: "/login" });
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookie(requestHttps(request)), maxAge: 0 });
  return response;
}
