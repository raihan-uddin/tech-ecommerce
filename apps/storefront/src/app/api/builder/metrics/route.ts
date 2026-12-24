import { clientIp, sameOriginJson } from "../../../../lib/backend-headers.ts";
import { builderMetric } from "../../../../lib/builder/metrics.ts";
import { serverEnv } from "../../../../lib/env.ts";

const MAX_BODY = 200;

/**
 * POST /api/builder/metrics {kind, event} (issue 569): the builder page reports that a build
 * started or reached a step; this passes it to the backend's anonymous daily counter over the
 * private network, with the visitor's IP only so the backend can rate limit (it is not stored).
 * No cookie is read or passed on. Only JSON from one of our own pages is passed on (issue 1637,
 * `sameOriginJson`). Best effort: always answers 204, never an error, so a slow or
 * down backend cannot affect the builder.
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
      const raw = (await request.json()) as { kind?: unknown; event?: unknown } | null;
      const body = builderMetric(raw?.kind, raw?.event);
      if (body) {
        const ip = clientIp(request.headers);
        await fetch(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/builder/metrics`, {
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
