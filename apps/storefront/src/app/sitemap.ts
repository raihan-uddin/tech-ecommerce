import type { MetadataRoute } from "next";
import { getAlternates, localeUrl } from "../i18n/alternates.ts";
import { routing } from "../i18n/routing.ts";
import { siteUrl } from "../lib/site.ts";

// Stub (Day 1): the home page in every locale with its hreflang set. The sitemap index with
// product, category, brand and Bangla child sitemaps follows with those pages (technical-seo-spec §6).
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteUrl();
  const languages =
    routing.locales.length > 1 ? getAlternates("/", origin, routing.locales) : undefined;
  return routing.locales.map((locale) => ({
    url: localeUrl("/", locale, origin),
    alternates: languages ? { languages } : undefined,
  }));
}
