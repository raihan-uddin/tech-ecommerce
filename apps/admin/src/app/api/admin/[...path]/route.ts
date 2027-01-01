import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  allowedRoute,
  checkBody,
  forward,
  forwardFile,
  refuse,
} from "../../../../lib/admin-api.ts";
import { sessionEndedPath } from "../../../../lib/admin-fetch.ts";
import { FILE_FAILED, SHIPMENTS } from "../../../../lib/messages.ts";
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
  // A file tab opened again (a reload has no same-origin mark): a sentence, not JSON.
  if (refusal && allowedRoute(req.method, req.path)?.file) {
    return plain(failedText(req.path).refused, refusal.status);
  }
  if (refusal) return answer({ error: refusal.error }, refusal.status);

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || !isSessionToken(token)) return ended(request);
  const origin = medusaOrigin(process.env.MEDUSA_BACKEND_URL);
  if (!origin) return answer({ error: "unavailable" }, 503);

  const file = allowedRoute(req.method, req.path)?.file;
  if (file) return passFile(request, req, origin, token, file);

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

/**
 * A file route (issue 2406), opened in its own tab: the file as it came, or one plain sentence.
 * A session that ended goes to the sign-in page, as a page of this app would.
 */
async function passFile(
  request: Request,
  req: { path: string; search: string },
  origin: string,
  token: string,
  type: string,
): Promise<Response> {
  const result = await forwardFile(fetch, origin, token, req, type, clientIp(request.headers));
  if (result.status === 401) {
    const response = NextResponse.redirect(new URL(sessionEndedPath(`/orders`), request.url), 303);
    response.cookies.set(SESSION_COOKIE, "", {
      ...sessionCookie(requestHttps(request)),
      maxAge: 0,
    });
    return response;
  }
  if ("bytes" in result) {
    return new Response(result.bytes, {
      status: 200,
      headers: {
        "content-type": type,
        "content-disposition": `inline; filename="${result.name}"`,
        "cache-control": "private, no-store",
      },
    });
  }
  const T = failedText(req.path);
  const text = result.status === 403 ? T.forbidden : result.status === 404 ? T.notFound : T.other;
  return plain(text, result.status);
}

/** What the tab says instead of the file: the invoice's words, or the labels' (issue 581). */
const failedText = (path: string) =>
  path === "/admin/parcel-labels" ? SHIPMENTS.labelsFailed : FILE_FAILED;

function plain(text: string, status: number): Response {
  return new Response(text, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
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
