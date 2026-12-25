import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requestHttps } from "../../../../lib/https.ts";
import { clientAddress, endRemoteSession, medusaOrigin } from "../../../../lib/medusa-auth.ts";
import { SESSION_COOKIE, sessionCookie } from "../../../../lib/session-cookie.ts";
import { isSessionToken } from "../../../../lib/token.ts";

export async function POST(request: Request) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const origin = medusaOrigin(process.env.MEDUSA_BACKEND_URL);
  if (token && origin && isSessionToken(token)) {
    await endRemoteSession(
      fetch,
      origin,
      token,
      clientAddress(request.headers.get("x-forwarded-for")),
    );
  }
  const response = NextResponse.redirect(new URL("/login", request.url), 303);
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookie(requestHttps(request)), maxAge: 0 });
  return response;
}
