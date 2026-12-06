import "server-only";
import type { Locale } from "next-intl";
import { cache } from "react";
import { getBusinessSettings } from "./data/settings.ts";
import { outletsFromSettings } from "./showrooms.ts";

/** Business-settings showrooms for this request. Cached so metadata and the page share one clock. */
export const loadShowrooms = cache(async (locale: Locale) => {
  const settings = await getBusinessSettings();
  return {
    settings,
    outlets: outletsFromSettings(settings, locale),
    now: new Date(),
  };
});
