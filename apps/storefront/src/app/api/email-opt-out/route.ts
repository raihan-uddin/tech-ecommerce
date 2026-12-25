import { clientIp } from "../../../lib/backend-headers.ts";
import { BackendError, post } from "../../../lib/auth-session.ts";
import { routes } from "../../../lib/routes.ts";
import { isStopToken } from "../../../lib/email-opt-out.ts";

/**
 * POST /api/email-opt-out?token=… (issue 1738): a mail app's own unsubscribe button (RFC 8058).
 * The mail provider's server sends it, so there is no cookie, no Origin and no sign-in to ask
 * for; the signed token is the permission. Always "stop", never a redirect, and the body is not
 * read. The undo token stays here.
 * 200 stopped, 400 the link does not work, 429 or 503 try again later. Every answer is empty.
 */
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  const answer = (status: number) =>
    new Response(null, { status, headers: { "cache-control": "no-store" } });
  if (!isStopToken(token)) return answer(400);
  const ip = clientIp(request.headers);
  try {
    await post(
      "/store/email-opt-out",
      { token, action: "stop" },
      ip ? { "x-forwarded-for": ip } : {},
      { signal: AbortSignal.timeout(10_000) },
    );
    return answer(200);
  } catch (err) {
    const status = err instanceof BackendError ? err.status : 0;
    if (status === 400 || status === 429) return answer(status);
    // Never the token.
    console.error("one-click unsubscribe failed", status || "no answer");
    return answer(503);
  }
}

/**
 * A mail app without one-click opens the same address in a browser: it goes on to the page with
 * the button. Nothing changes here, so a scanner that opens the address stops nothing. The
 * no-referrer header comes from next.config.ts, which would replace one set here.
 */
export function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  // After `#`: it reaches no log and no referrer from here on. A cut-off token is not repeated.
  const hash = isStopToken(token) ? `#token=${token}` : "";
  return new Response(null, {
    status: 303,
    headers: {
      Location: `${routes.emailPreferences}${hash}`,
      "Cache-Control": "no-store",
    },
  });
}
