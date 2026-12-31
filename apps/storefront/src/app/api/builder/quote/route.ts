import { NextResponse } from "next/server";
import { routing } from "../../../../i18n/routing.ts";
import { ipHeaders } from "../../../../lib/auth-session.ts";
import { decodeSecurity, securityRequest } from "../../../../lib/builder/security-state.ts";
import { decodeState } from "../../../../lib/builder/state.ts";
import { serverEnv } from "../../../../lib/env.ts";
import { previewTokenHeaders } from "../../../../lib/theme-preview.ts";

// GET /api/builder/quote?p=<builder state>&locale=en|bn (issue 597): the package's PDF
// quotation. The backend prices the package again from the answers and picks (never prices
// from here), names it and draws the PDF; this route adds the shopper's IP (the backend's per-IP
// limits) and streams the PDF back as a download. 404 while the builder is off; 409 when the
// package cannot be ordered as it is; 429 / 503 (busy) are passed on; a timeout is a 504.

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const asked = url.searchParams.get("locale") ?? "";
  const locale = (routing.locales as readonly string[]).includes(asked)
    ? (asked as "en" | "bn")
    : (routing.defaultLocale as "en" | "bn");
  const p = url.searchParams.get("p");
  const { answers, picks } = decodeState(p);
  // A Security package (issue 609) says so in its state. Its fire and escape door question is
  // answered beside it, never in it; not answered: 400, nothing is assumed.
  const security = decodeSecurity(p);
  const door = url.searchParams.get("escape_door");
  const body = security
    ? securityRequest(security, door === "no" ? false : door === "yes" ? true : undefined)
    : { answers, ...(Object.keys(picks).length ? { picks } : {}) };
  if (!body) return new NextResponse(null, { status: 400, headers: NO_STORE });

  const env = serverEnv();
  let upstream: Response;
  try {
    upstream = await fetch(
      `${env.MEDUSA_BACKEND_URL}/store/builder/${security ? "security" : "cctv"}/quote`,
      {
        method: "POST",
        headers: {
          // The shopper's IP only (per-IP limits); never their session: a quote is not personal.
          ...(await ipHeaders()),
          // In an admin's draft preview the builder may be on for them only (issue 1423).
          ...(await previewTokenHeaders()),
          "content-type": "application/json",
          ...(env.MEDUSA_PUBLISHABLE_KEY
            ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
            : {}),
        },
        body: JSON.stringify({
          request: body,
          locale,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    // The backend took longer than 15 s (or is down).
    return new NextResponse(null, { status: 504, headers: NO_STORE });
  }
  if (!upstream.ok || !upstream.body) {
    const status = [404, 409, 429, 503].includes(upstream.status) ? upstream.status : 502;
    const retry = upstream.headers.get("retry-after");
    return new NextResponse(null, {
      status,
      headers: {
        ...NO_STORE,
        ...(retry && /^\d{1,4}$/.test(retry) ? { "Retry-After": retry } : {}),
      },
    });
  }
  const disposition = upstream.headers.get("content-disposition") ?? "";
  return new NextResponse(upstream.body, {
    headers: {
      ...NO_STORE,
      "Content-Type": "application/pdf",
      "Content-Disposition": disposition.replace(/^inline/, "attachment") || "attachment",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
