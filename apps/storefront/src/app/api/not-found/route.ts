import { clientIp, sameOriginJson } from "../../../lib/backend-headers.ts";
import { serverEnv } from "../../../lib/env.ts";
import { notFoundReport } from "../../../lib/not-found-report.ts";

const MAX_BODY = 4 * 1024;

/**
 * POST /api/not-found {path, referrer?} (issue 517): the 404 page reports a missing address; this
 * passes it to the backend's 404 log over the private network, with the visitor's IP only so the
 * backend can rate limit (it is not stored). Only JSON from one of our own pages is passed on
 * (issue 1637, `sameOriginJson`). Best effort: always answers 204, never an error, so
 * a slow or down backend cannot affect a page view.
 */
export async function POST(request: Request) {
  const env = serverEnv();
  const length = Number(request.headers.get("content-length") ?? "0");
  if (
    env.MEDUSA_PUBLISHABLE_KEY &&
    sameOriginJson(request.headers) &&
    length > 0 &&
    length <= MAX_BODY
  ) {
    try {
      const raw = (await request.json()) as { path?: unknown; referrer?: unknown };
      const body =
        typeof raw.path === "string"
          ? notFoundReport(raw.path, typeof raw.referrer === "string" ? raw.referrer : "")
          : null;
      if (body) {
        const ip = clientIp(request.headers);
        await fetch(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/not-found`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY,
            ...(ip ? { "x-forwarded-for": ip } : {}),
          },
          body: JSON.stringify(body),
          cache: "no-store",
          signal: AbortSignal.timeout(2000),
        });
      }
    } catch {
      // Best effort.
    }
  }
  return new Response(null, { status: 204 });
}
