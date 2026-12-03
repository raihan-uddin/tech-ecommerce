import type { Metadata } from "next";
import type { Locale } from "next-intl";

/** Path of `path` in `locale`: English has no prefix, Bangla is under /bn. */
export function localePath(path: string, locale: Locale): string {
  const clean = path === "/" ? "" : path.replace(/\/$/, "");
  if (locale === "en") return clean || "/";
  return `/${locale}${clean}`;
}

/**
 * Absolute URL of `path` in `locale`. No trailing slash anywhere, the home page included
 * ("https://shop.test"), which is also how Next.js prints canonical and hreflang links.
 */
export function localeUrl(path: string, locale: Locale, origin: string): string {
  const p = localePath(path, locale);
  return p === "/" ? origin : origin + p;
}

/**
 * Absolute hreflang URLs for one page (technical-seo-spec §3): one per enabled locale plus
 * x-default (English). `path` is the locale-free path, e.g. "/cctv-camera".
 */
export function getAlternates(
  path: string,
  origin: string,
  locales: readonly Locale[],
): Record<Locale | "x-default", string> {
  const out = {} as Record<Locale | "x-default", string>;
  for (const l of locales) out[l] = localeUrl(path, l, origin);
  out["x-default"] = localeUrl(path, "en", origin);
  return out;
}

/**
 * Next.js metadata `alternates`: self canonical + hreflang set. `query` (e.g. "page=2") is added
 * to every URL, so a paginated page is self-canonical in each locale (technical-seo-spec §3).
 */
export function pageAlternates(
  path: string,
  locale: Locale,
  origin: string,
  locales: readonly Locale[],
  query = "",
): Metadata["alternates"] {
  const q = query ? `?${query}` : "";
  const languages =
    locales.length > 1
      ? Object.fromEntries(
          Object.entries(getAlternates(path, origin, locales)).map(([l, url]) => [l, url + q]),
        )
      : undefined;
  return { canonical: localeUrl(path, locale, origin) + q, languages };
}
