import { banglaSiteOn } from "../../lib/bangla-site.ts";
import { siteUrl } from "../../lib/site.ts";
import { SITEMAPS, sitemapIndexXml } from "../../lib/sitemap.ts";

// Sitemap index (technical-seo-spec §6); robots.txt points here. Children: app/sitemaps/[file].
// bn.xml is left out while the Bangla site is off (issue 1435). Per request, like the children:
// a prerendered route handler keeps no fetch tags, so a theme publish could not refresh it. The
// theme itself comes from the tagged data cache.
export const dynamic = "force-dynamic";

export async function GET() {
  const origin = siteUrl();
  const bangla = await banglaSiteOn();
  const names = SITEMAPS.filter((name) => name !== "bn" || bangla);
  return new Response(sitemapIndexXml(names.map((name) => `${origin}/sitemaps/${name}.xml`)), {
    headers: { "content-type": "application/xml; charset=utf-8" },
  });
}
