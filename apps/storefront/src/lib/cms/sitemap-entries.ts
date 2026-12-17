import type { Locale } from "next-intl";
import { localeUrl } from "../../i18n/alternates.ts";
import type { SitemapUrl } from "../sitemap.ts";
import { authorPath, guidePath, guidesListPath } from "./paths.ts";
import { postTranslated } from "./present.ts";
import type { CmsCatalogue } from "./types.ts";
import type { LocaleCode } from "./types.ts";

/**
 * Guide URLs for the existing pages sitemap (issue 519). An empty list leaves the
 * XML unchanged, so the CMS being off does not add a child sitemap or a `/guides` URL.
 * Type filters and page 2+ are self-canonical and are not listed. An author is listed
 * only in a language where they have a published post.
 */
export function guideSitemapEntries(
  catalogue: CmsCatalogue | null,
  origin: string,
  locales: readonly LocaleCode[],
): SitemapUrl[] {
  if (!catalogue) return [];
  const entries: SitemapUrl[] = [];
  const hubLocales = locales.filter((locale) =>
    catalogue.posts.some((post) => postTranslated(post, locale)),
  );
  if (hubLocales.length > 0) {
    entries.push(...urlsFor(guidesListPath("all", 1), origin, hubLocales));
  }
  const posts = [...catalogue.posts].sort((a, b) => a.slug.localeCompare(b.slug));
  for (const post of posts) {
    const translated = locales.filter((locale) => postTranslated(post, locale));
    if (translated.length === 0) continue;
    const lastmod = Number.isNaN(Date.parse(post.updatedAt)) ? undefined : post.updatedAt;
    entries.push(...urlsFor(guidePath(post.slug), origin, translated, lastmod));
  }
  const authors = [...catalogue.authors].sort((a, b) => a.slug.localeCompare(b.slug));
  for (const author of authors) {
    const translated = locales.filter((locale) =>
      catalogue.posts.some(
        (post) => post.authorSlug === author.slug && postTranslated(post, locale),
      ),
    );
    if (translated.length === 0) continue;
    const lastmod = catalogue.posts
      .filter((post) => post.authorSlug === author.slug)
      .map((post) => post.updatedAt)
      .filter((stamp) => !Number.isNaN(Date.parse(stamp)))
      .sort()
      .at(-1);
    entries.push(...urlsFor(authorPath(author.slug), origin, translated, lastmod));
  }
  return entries;
}

function urlsFor(
  path: string,
  origin: string,
  locales: readonly Locale[],
  lastmod?: string,
): SitemapUrl[] {
  const alternates = alternatesFor(path, origin, locales);
  return locales.map((locale) => ({
    loc: localeUrl(path, locale, origin),
    ...(lastmod ? { lastmod } : {}),
    ...(alternates ? { alternates } : {}),
  }));
}

/** hreflang only when two languages qualify. x-default is English, and only then. */
function alternatesFor(
  path: string,
  origin: string,
  locales: readonly Locale[],
): Record<string, string> | undefined {
  if (locales.length < 2) return undefined;
  const out: Record<string, string> = {};
  for (const locale of locales) out[locale] = localeUrl(path, locale, origin);
  if (locales.includes("en")) out["x-default"] = localeUrl(path, "en", origin);
  return out;
}
