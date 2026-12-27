import { NextResponse } from "next/server";
import { medusaOrigin, signIn } from "../../../lib/medusa-auth.ts";
import { SIGN_IN_ERRORS, type SignInError } from "../../../lib/messages.ts";
import { safeNext } from "../../../lib/paths.ts";
import { clientIp, requestHttps, sameOriginJson } from "../../../lib/request.ts";
import { SESSION_COOKIE, sessionCookie } from "../../../lib/session-cookie.ts";

const STATUS: Record<SignInError, number> = {
  missing: 400,
  refused: 403,
  credentials: 401,
  rate: 429,
  incomplete: 409,
  unavailable: 503,
  expired: 401,
};

export async function POST(request: Request) {
  if (!sameOriginJson(request.headers)) {
    return NextResponse.json({ error: SIGN_IN_ERRORS.refused }, { status: STATUS.refused });
  }
  const body = await readLogin(request);
  if (!body) return NextResponse.json({ error: SIGN_IN_ERRORS.missing }, { status: 400 });
  const origin = medusaOrigin(process.env.MEDUSA_BACKEND_URL);
  if (!origin) {
    return NextResponse.json({ error: SIGN_IN_ERRORS.unavailable }, { status: 503 });
  }
  const result = await signIn(fetch, origin, body.email, body.password, clientIp(request.headers));
  if (!result.ok) {
    return NextResponse.json(
      { error: SIGN_IN_ERRORS[result.error] },
      { status: STATUS[result.error] },
    );
  }
  const response = NextResponse.json({ next: safeNext(body.next) });
  response.cookies.set(SESSION_COOKIE, result.token, sessionCookie(requestHttps(request)));
  return response;
}

async function readLogin(
  request: Request,
): Promise<{ email: string; password: string; next?: string } | null> {
  const text = await request.text();
  if (text.length > 8_000) return null;
  try {
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== "object") return null;
    const rec = body as Record<string, unknown>;
    if (typeof rec.email !== "string" || typeof rec.password !== "string") return null;
    return {
      email: rec.email,
      password: rec.password,
      next: typeof rec.next === "string" ? rec.next : undefined,
    };
  } catch {
    return null;
  }
}
