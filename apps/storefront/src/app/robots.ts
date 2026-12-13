import type { MetadataRoute } from "next";
import { blockedUserAgents } from "@technova/clients/robots";
import { headers } from "next/headers";
import { routing } from "../i18n/routing.ts";
import { getStorefrontSettings } from "../lib/data/settings.ts";
import { isProductionHost } from "../lib/hosts.ts";
import { robotsRules } from "../lib/robots-rules.ts";
import { site, siteUrl } from "../lib/site.ts";

// robots.txt (technical-seo-spec §6, issue 520): private pages and filter/sort parameters
// disallowed, and the crawlers the shop switched off in admin → SEO Center blocked. Settings are
// read with the `settings` cache tag, so a change shows at once. Any host that is not a production
// domain (staging, previews) disallows everything.
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get("host");
  if (!isProductionHost(host, site.domains)) {
    return { rules: [{ userAgent: "*", disallow: "/" }] };
  }
  const origin = siteUrl();
  const settings = await getStorefrontSettings();
  return {
    rules: robotsRules({
      localePrefixes: routing.locales.map((l) => (l === routing.defaultLocale ? "" : `/${l}`)),
      blockedUserAgents: blockedUserAgents(settings?.robots?.blocked),
    }),
    sitemap: [`${origin}/sitemap.xml`, `${origin}/sitemaps/bn.xml`],
  };
}
