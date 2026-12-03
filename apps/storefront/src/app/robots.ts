import type { MetadataRoute } from "next";
import { siteUrl } from "../lib/site.ts";

// Stub (Day 1). The real robots.txt comes from admin settings with AI-crawler switches
// (technical-seo-spec §6) and the pre-launch lock (N5).
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/"] }],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
