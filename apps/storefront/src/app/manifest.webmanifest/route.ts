import type { MetadataRoute } from "next";
import { themeColor } from "../lib/brand-image.ts";
import { site } from "../lib/site.ts";
import { markVersion, publishedMark } from "../lib/theme-icons.ts";
import { webManifest } from "../lib/web-manifest.ts";

// /manifest.webmanifest, built from the client's client.json and theme tokens. Its icons follow
// the published theme's square mark (issue 1423). Rendered per request from the cached settings
// (`settings` tag): a prerendered copy is not refreshed by that tag, so a publish would not show.
export const dynamic = "force-dynamic";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  return webManifest(
    site,
    { theme: themeColor("brand-primary"), background: themeColor("surface-page") },
    markVersion(await publishedMark()),
  );
}
