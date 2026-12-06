import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { isProductionHost } from "../lib/hosts.ts";
import { site, siteUrl } from "../lib/site.ts";

// Stub (Day 1). The real robots.txt comes from admin settings with AI-crawler switches
// (technical-seo-spec §6) and the pre-launch lock (N5, issue 628). Any host that is not a production
// domain (staging, previews) disallows everything.
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get("host");
  if (!isProductionHost(host, site.domains)) {
    return { rules: [{ userAgent: "*", disallow: "/" }] };
  }
  const origin = siteUrl();
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/"] }],
    sitemap: [`${origin}/sitemap.xml`, `${origin}/sitemaps/bn.xml`],
  };
}
