import type { Metadata } from "next";
import type { Locale } from "next-intl";

/** Path of `path` in `locale`: English has no prefix, Bangla is under /bn. */
export function localePath(path: string, locale: Locale): string {
  const clean = path === "/" ? "" : path.replace(/\/$/, "");
  if (locale === "en") return clean || "/";
  return `/${locale}${clean}`;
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
  for (const l of locales) out[l] = origin + localePath(path, l);
  out["x-default"] = origin + localePath(path, "en");
  return out;
}

/** Next.js metadata `alternates`: self canonical + hreflang set. */
export function pageAlternates(
  path: string,
  locale: Locale,
  origin: string,
  locales: readonly Locale[],
): Metadata["alternates"] {
  return {
    canonical: origin + localePath(path, locale),
    languages: locales.length > 1 ? getAlternates(path, origin, locales) : undefined,
  };
}
