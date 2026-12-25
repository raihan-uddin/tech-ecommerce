import { NextResponse } from "next/server";
import { backendClientHeaders } from "../../../../../../lib/backend-headers.ts";
import { backendUrl } from "../../../../../../lib/backend-path.ts";
import { serverEnv } from "../../../../../../lib/env.ts";
import { isId } from "../../../../../../lib/id.ts";
import { withReadLimit } from "../../../../../../lib/read-limit.ts";

// GET /api/account/quotations/:id/pdf (issue 925, F-33 "Download PDF"): the customer's own
// quotation PDF. The session token is an httpOnly cookie the browser cannot send to the backend,
// so this route adds it server-side and streams the file back (the backend answers 404 for
// anyone else's quotation). Never cached: the PDF is personal.

const NO_STORE = { "Cache-Control": "private, no-store" };
const TIMEOUT_MS = 15_000;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isId(id)) return new NextResponse(null, { status: 404, headers: NO_STORE });

  const headers = await backendClientHeaders();
  if (!headers.authorization) return new NextResponse(null, { status: 401, headers: NO_STORE });

  const env = serverEnv();
  let upstream: Response;
  try {
    upstream = await withReadLimit(null, () =>
      fetch(backendUrl(`/store/customers/me/quotations/${encodeURIComponent(id)}/pdf`), {
        headers: {
          ...headers,
          ...(env.MEDUSA_PUBLISHABLE_KEY
            ? { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }
            : {}),
        },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
    );
  } catch {
    return new NextResponse(null, { status: 504, headers: NO_STORE });
  }
  if (!upstream.ok || !upstream.body) {
    // 401 (session ended) and 404 (not this customer's quotation) pass through; else 502.
    const status = upstream.status === 401 || upstream.status === 404 ? upstream.status : 502;
    return new NextResponse(null, { status, headers: NO_STORE });
  }
  return new NextResponse(upstream.body, {
    headers: {
      ...NO_STORE,
      "Content-Type": "application/pdf",
      "Content-Disposition":
        upstream.headers.get("content-disposition")?.replace(/^inline/, "attachment") ||
        "attachment",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
