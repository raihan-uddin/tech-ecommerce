import { siteTheme } from "../../lib/theme.ts";

// The client's default palette as a stylesheet, for the last-resort error page only
// (app/global-error.tsx, issue 359). Every other page inlines its palette, so no page links this.
export const dynamic = "force-static";

export function GET() {
  return new Response(siteTheme(null).css, {
    headers: {
      "content-type": "text/css; charset=utf-8",
      "cache-control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
