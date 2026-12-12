import type { MetadataRoute } from "next";
import { themeColor } from "../lib/brand-image.ts";
import { site } from "../lib/site.ts";
import { webManifest } from "../lib/web-manifest.ts";

// /manifest.webmanifest, built from the client's client.json and theme tokens at build time.
export default function manifest(): MetadataRoute.Manifest {
  return webManifest(site, {
    theme: themeColor("brand-primary"),
    background: themeColor("surface-page"),
  });
}
