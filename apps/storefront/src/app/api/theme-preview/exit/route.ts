import { cookies, draftMode } from "next/headers";
import {
  PREVIEW_COOKIE,
  PREVIEW_HEADERS,
  safeReturnPath,
} from "../../../../lib/theme-preview-core.ts";

// GET /api/theme-preview/exit?to=/path (issue 358): ends the theme preview in this browser (the
// preview bar's "Exit preview"): draft mode off, the token cookie removed, back to the live shop.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const to = safeReturnPath(new URL(request.url).searchParams.get("to") ?? "/");
  (await draftMode()).disable();
  // Same path as when it was set, or the browser keeps it.
  (await cookies()).set({
    name: PREVIEW_COOKIE,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV !== "development",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return new Response(null, { status: 303, headers: { Location: to, ...PREVIEW_HEADERS } });
}
