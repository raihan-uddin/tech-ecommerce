import { iconResponse, type IconKind } from "../../../lib/icon-response.tsx";
import { MANIFEST_ICON_SIZES, MASKABLE_ICON } from "../../../lib/web-manifest.ts";

// 192 and 512 px PNG icons for the web app manifest (installable-app check) and maskable-512.png
// (issue 1263), from the published square mark (issue 1423), else the client's favicon.svg. The
// mark sits in the centre 60% so it survives a maskable crop. The .png in the path keeps the
// locale proxy off it (its matcher skips file extensions); /api is blocked by Caddy. Read per
// request (a prerendered copy is not refreshed by the `settings` tag), but drawn once per mark and
// cached; the query string is ignored (lib/icon-response.tsx).
export const dynamic = "force-dynamic";

const KINDS: Record<string, IconKind> = {
  ...Object.fromEntries(MANIFEST_ICON_SIZES.map((s) => [`${s}.png`, String(s) as IconKind])),
  [MASKABLE_ICON.file]: "maskable",
};

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const kind = KINDS[(await params).file];
  if (!kind) return new Response("Not found", { status: 404 });
  return iconResponse(kind, request.headers.get("if-none-match"));
}
