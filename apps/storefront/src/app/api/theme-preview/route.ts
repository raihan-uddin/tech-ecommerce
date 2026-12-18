import { cookies, draftMode } from "next/headers";
import { exchangePreviewLink } from "../../../lib/theme-preview.ts";
import { PREVIEW_HEADERS, previewCookie, safeReturnPath } from "../../../lib/theme-preview-core.ts";

// GET /api/theme-preview?token=…&to=/path (issue 358): starts an admin's theme preview. The
// link's token (from Admin → Theme & layout → Preview draft) works for 60 seconds; it is
// exchanged with the backend for a separate 30-minute session token before anything is set. Then:
// draft mode on (this browser's pages render per request, never from or into the cache) and the
// session token in an HttpOnly, SameSite=Lax cookie that ends with it. The answer is a redirect,
// so the link's token leaves the address bar at once; no referrer is sent.
export const dynamic = "force-dynamic";

const redirect = (to: string) =>
  new Response(null, {
    status: 303,
    headers: { Location: to, "Referrer-Policy": "no-referrer", ...PREVIEW_HEADERS },
  });

export async function GET(request: Request) {
  const url = new URL(request.url);
  const to = safeReturnPath(url.searchParams.get("to") ?? "/");
  const session = await exchangePreviewLink(url.searchParams.get("token"));
  if (!session) {
    // Expired (over a minute old), forged or revoked: the live shop, no preview.
    return new Response(
      "This preview link has expired or is not valid. Open it again from the admin.",
      {
        status: 401,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "Referrer-Policy": "no-referrer",
          ...PREVIEW_HEADERS,
        },
      },
    );
  }
  (await draftMode()).enable();
  (await cookies()).set(
    previewCookie(session.token, session.expires_at, process.env.NODE_ENV !== "development"),
  );
  return redirect(to);
}
