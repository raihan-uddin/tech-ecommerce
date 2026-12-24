import { cookies, draftMode } from "next/headers";
import { bilingual } from "../../../lib/cms/admin-text.ts";
import {
  CMS_PREVIEW_COOKIE,
  SESSION_SECONDS,
  previewPath,
  readPreview,
  signPreview,
} from "../../../lib/cms/preview-core.ts";
import { previewAllowed } from "../../../lib/cms/preview.ts";
import { PREVIEW_HEADERS } from "../../../lib/theme-preview-core.ts";
import { cmsEnabled } from "../../../payload/enabled.ts";

// GET /api/cms-preview?token=… (issue 580): starts a staff member's preview of one CMS draft.
// The link's token (from the CMS's Preview button) works for 60 seconds and names one document.
// Then: draft mode on (this browser's pages render per request, never from or into a cache) and a
// 30-minute session token for that document in an HttpOnly, SameSite=Lax cookie. The answer is a
// redirect to the preview page, so the link's token leaves the address bar at once.
export const dynamic = "force-dynamic";

const headers = { "Referrer-Policy": "no-referrer", ...PREVIEW_HEADERS };

const BAD_LINK = bilingual(
  "This preview link has expired or is not valid. Open it again from the CMS.",
  "প্রিভিউ লিংকটির মেয়াদ শেষ হয়ে গেছে, অথবা লিংকটি সঠিক নয়। CMS থেকে আবার খুলুন।",
);

export async function GET(request: Request) {
  if (!cmsEnabled()) return new Response(null, { status: 404, headers });
  const secret = process.env.PAYLOAD_SECRET;
  const link = readPreview(new URL(request.url).searchParams.get("token"), "link", secret);
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const session = link && signPreview({ ...link, use: "session", exp }, secret);
  if (!link || !session || !(await previewAllowed(link))) {
    // In both languages: the shop does not know which one this person uses the CMS in.
    return new Response(`${BAD_LINK.en}\n\n${BAD_LINK["bn-BD"]}`, {
      status: 401,
      headers: { "content-type": "text/plain; charset=utf-8", ...headers },
    });
  }
  (await draftMode()).enable();
  (await cookies()).set({
    name: CMS_PREVIEW_COOKIE,
    value: session,
    httpOnly: true,
    secure: process.env.NODE_ENV !== "development",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
  return new Response(null, { status: 303, headers: { Location: previewPath(link), ...headers } });
}
