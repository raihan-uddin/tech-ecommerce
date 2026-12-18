import type { MetadataRoute } from "next";
import { themeColor } from "../lib/brand-image.ts";
import { site } from "../lib/site.ts";
import { markVersion, publishedMark } from "../lib/theme-icons.ts";
import { webManifest } from "../lib/web-manifest.ts";

// /manifest.webmanifest, built from the client's client.json and theme tokens. Its icons follow
// the published theme's square mark (issue 1423): rebuilt when admin settings change (`settings`
// tag) and at least every 10 minutes.
export const revalidate = 600;

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  return webManifest(
    site,
    { theme: themeColor("brand-primary"), background: themeColor("surface-page") },
    markVersion(await publishedMark()),
  );
}
