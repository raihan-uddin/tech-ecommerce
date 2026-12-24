import { NextResponse } from "next/server";
import { routing } from "../../../../../../i18n/routing.ts";
import { backendClientHeaders } from "../../../../../../lib/backend-headers.ts";
import { backendUrl } from "../../../../../../lib/backend-path.ts";
import { serverEnv } from "../../../../../../lib/env.ts";
import { isId } from "../../../../../../lib/id.ts";
import { SLOW_READ_LIMIT_MS, withReadLimit } from "../../../../../../lib/read-limit.ts";

// GET /api/account/orders/:id/invoice?locale=en|bn (issue 789): the customer's own invoice PDF.
// The session token is an httpOnly cookie the browser cannot send to the backend, so this route
// adds it server-side and streams the PDF back. The backend answers 404 for anyone else's order.
// Never cached: the PDF is personal.

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isId(id)) return new NextResponse(null, { status: 404, headers: NO_STORE });

  const asked = new URL(request.url).searchParams.get("locale") ?? "";
  const locale = (routing.locales as readonly string[]).includes(asked)
    ? asked
    : routing.defaultLocale;

  const headers = await backendClientHeaders();
  if (!headers.authorization) return new NextResponse(null, { status: 401, headers: NO_STORE });

  const env = serverEnv();
  const upstream = await withReadLimit(SLOW_READ_LIMIT_MS, () =>
    fetch(backendUrl(`/store/orders/${encodeURIComponent(id)}/invoice.pdf?locale=${locale}`), {
      headers: {
        ...headers,
        ...(env.MEDUSA_PUBLISHABLE_KEY
          ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
          : {}),
      },
      cache: "no-store",
    }),
  );
  if (!upstream.ok || !upstream.body) {
    // 401 (session ended) and 404 (not this customer's order) pass through; anything else is 502.
    const status = upstream.status === 401 || upstream.status === 404 ? upstream.status : 502;
    return new NextResponse(null, { status, headers: NO_STORE });
  }
  const disposition = upstream.headers.get("content-disposition") ?? "";
  return new NextResponse(upstream.body, {
    headers: {
      ...NO_STORE,
      "Content-Type": "application/pdf",
      // Save the file rather than open it in the tab.
      "Content-Disposition": disposition.replace(/^inline/, "attachment") || "attachment",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
