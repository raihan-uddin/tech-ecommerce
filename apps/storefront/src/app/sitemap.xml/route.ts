import { siteUrl } from "../../lib/site.ts";
import { SITEMAPS, sitemapIndexXml } from "../../lib/sitemap.ts";

// Sitemap index (technical-seo-spec §6); robots.txt points here. Children: app/sitemaps/[file].
export const dynamic = "force-static";

export function GET() {
  const origin = siteUrl();
  return new Response(sitemapIndexXml(SITEMAPS.map((name) => `${origin}/sitemaps/${name}.xml`)), {
    headers: { "content-type": "application/xml; charset=utf-8" },
  });
}
