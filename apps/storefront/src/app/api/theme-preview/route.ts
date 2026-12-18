import { cookies, draftMode } from "next/headers";
import { fetchPreviewDraft } from "../../../lib/theme-preview.ts";
import { PREVIEW_HEADERS, previewCookie, safeReturnPath } from "../../../lib/theme-preview-core.ts";

// GET /api/theme-preview?token=…&to=/path (issue 358): starts an admin's theme preview. The
// token comes from Admin → Theme & layout → Preview draft and is checked with the backend before
// anything is set. Then: draft mode on (this browser's pages render per request, never from or
// into the cache) and the token in an HttpOnly, SameSite=Lax cookie that ends with the token.
// The answer is a redirect, so the token leaves the address bar at once; no referrer is sent.
export const dynamic = "force-dynamic";

const redirect = (to: string) =>
  new Response(null, {
    status: 303,
    headers: { Location: to, "Referrer-Policy": "no-referrer", ...PREVIEW_HEADERS },
  });

export async function GET(request: Request) {
  const url = new URL(request.url);
  const to = safeReturnPath(url.searchParams.get("to") ?? "/");
  const token = url.searchParams.get("token");
  const draft = await fetchPreviewDraft(token);
  if (!draft || !token) {
    // Expired, forged or revoked: the live shop, no preview.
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
    previewCookie(token, draft.expires_at, process.env.NODE_ENV !== "development"),
  );
  return redirect(to);
}
