import { themeColor } from "../../lib/brand-image.ts";
import { ICON_CACHE_CONTROL } from "../../lib/icon-response.tsx";
import { site } from "../../lib/site.ts";
import { markVersion, publishedMark, publishedPalette } from "../../lib/theme-icons.ts";
import { webManifest } from "../../lib/web-manifest.ts";

// /manifest.webmanifest, built from the client's client.json and theme tokens; its icons follow
// the published square mark (issue 1423) and its colours the published palette (issue 1448). A
// route handler rather than app/manifest.ts so it can carry browser and edge caching (a publish
// purges the shop host at the edge). Read per request from the cached settings: a prerendered copy
// is not refreshed by the `settings` tag. The layouts link it (`manifest` in their metadata).
export const dynamic = "force-dynamic";

export async function GET() {
  const [mark, palette] = await Promise.all([publishedMark(), publishedPalette()]);
  const manifest = webManifest(
    site,
    {
      theme: themeColor("brand-primary", "light", palette),
      background: themeColor("surface-page", "light", palette),
    },
    markVersion(mark),
  );
  return new Response(JSON.stringify(manifest), {
    headers: {
      "Content-Type": "application/manifest+json",
      "Cache-Control": ICON_CACHE_CONTROL,
    },
  });
}
