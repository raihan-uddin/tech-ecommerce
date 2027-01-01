import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { checkBody, forward, refuse } from "../../../../lib/admin-api.ts";
import { medusaOrigin } from "../../../../lib/medusa-auth.ts";
import { clientIp, requestHttps } from "../../../../lib/request.ts";
import { SESSION_COOKIE, sessionCookie } from "../../../../lib/session-cookie.ts";
import { isSessionToken } from "../../../../lib/token.ts";

/** `/api/admin/<path>` → the shop's `/admin/<path>`, with the staff token (issue 2310). */
async function pass(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const length = request.headers.get("content-length");
  const req = {
    method: request.method,
    // The raw path, as the browser sent it: what is checked is what is forwarded.
    path: url.pathname.slice("/api".length),
    search: url.search,
    site: request.headers.get("sec-fetch-site"),
    contentType: request.headers.get("content-type"),
    contentLength: length !== null && /^\d{1,12}$/.test(length) ? Number(length) : null,
  };
  const refusal = refuse(req);
  if (refusal) return answer({ error: refusal.error }, refusal.status);

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || !isSessionToken(token)) return ended(request);
  const origin = medusaOrigin(process.env.MEDUSA_BACKEND_URL);
  if (!origin) return answer({ error: "unavailable" }, 503);

  const body =
    request.method === "GET" || request.method === "DELETE" ? null : await request.arrayBuffer();
  // Content-Length is what the limit was checked against; a body that differs is not forwarded.
  if (body && body.byteLength !== req.contentLength) return answer({ error: "size" }, 413);
  const checked = body ? checkBody(req, body) : null;
  if (checked && "error" in checked) return answer({ error: checked.error }, checked.status);
  const result = await forward(
    fetch,
    origin,
    token,
    checked ? { ...req, contentType: checked.contentType } : req,
    checked ? checked.body : null,
    clientIp(request.headers),
  );
  if (result.status === 401) return ended(request);
  return answer(result.body, result.status);
}

function answer(body: unknown, status: number): Response {
  const headers = { "cache-control": "no-store" };
  if (status === 204 || body === null) return new Response(null, { status, headers });
  return NextResponse.json(body, { status, headers });
}

/** The API no longer takes the token: the cookie goes, and the page opens the sign-in page. */
function ended(request: Request): Response {
  const response = NextResponse.json(
    { error: "session" },
    { status: 401, headers: { "cache-control": "no-store" } },
  );
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookie(requestHttps(request)), maxAge: 0 });
  return response;
}

export const GET = pass;
export const POST = pass;
export const DELETE = pass;
