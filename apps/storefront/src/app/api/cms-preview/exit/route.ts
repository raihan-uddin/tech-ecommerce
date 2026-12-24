import { cookies, draftMode } from "next/headers";
import { CMS_PREVIEW_COOKIE } from "../../../../lib/cms/preview-core.ts";
import { PREVIEW_COOKIE, PREVIEW_HEADERS } from "../../../../lib/theme-preview-core.ts";

// GET /api/cms-preview/exit (issue 580): ends the CMS draft preview in this browser (the preview
// bar's "Exit preview"): the session cookie removed, draft mode off, back to the live shop.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const jar = await cookies();
  // A theme preview in the same browser (issue 358) keeps draft mode.
  if (!jar.has(PREVIEW_COOKIE)) (await draftMode()).disable();
  // Same path as when it was set, or the browser keeps it.
  jar.set({
    name: CMS_PREVIEW_COOKIE,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV !== "development",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  const to = new URL(request.url).searchParams.get("to") === "bn" ? "/bn" : "/";
  return new Response(null, { status: 303, headers: { Location: to, ...PREVIEW_HEADERS } });
}
