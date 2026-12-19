import "server-only";
import type { Locale } from "next-intl";
import { pageAlternates } from "../i18n/alternates.ts";
import { routing } from "../i18n/routing.ts";
import { currentTheme } from "./theme-preview.ts";

// Bangla site switch (issue 1435): Theme & layout's `bangla_site`. Off: no language switch, no
// hreflang, no /bn sitemap entries, no link to /bn; the proxy answers /bn/… with a temporary 302
// to the English page (lib/bangla-site-proxy.ts). Canonical URLs of English pages do not change.

/** The Bangla site is on: the published theme's switch (an admin's draft while previewing). */
export async function banglaSiteOn(): Promise<boolean> {
  return (await currentTheme()).flags.bangla_site;
}

/** `locales` without Bangla while the Bangla site is off. */
export async function shownLocales<L extends Locale>(locales: readonly L[]): Promise<readonly L[]> {
  return (await banglaSiteOn()) ? locales : locales.filter((l) => l === routing.defaultLocale);
}

/** `pageAlternates` with the hreflang set of the locales the shop shows. */
export async function siteAlternates(...args: Parameters<typeof pageAlternates>) {
  const [path, locale, origin, locales, query] = args;
  return pageAlternates(path, locale, origin, await shownLocales(locales), query);
}
