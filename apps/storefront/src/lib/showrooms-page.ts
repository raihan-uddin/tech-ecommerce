import "server-only";
import type { Locale } from "next-intl";
import { cache } from "react";
import { getBusinessSettings } from "./data/settings.ts";
import { showroomFromSettings } from "./showrooms.ts";

/** The business-settings showroom for this request. Cached so metadata and the page share one clock. */
export const loadShowroom = cache(async (locale: Locale) => {
  const settings = await getBusinessSettings();
  return { settings, outlet: showroomFromSettings(settings, locale), now: new Date() };
});
