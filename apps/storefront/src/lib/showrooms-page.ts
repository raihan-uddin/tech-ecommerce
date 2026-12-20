import "server-only";
import type { Locale } from "next-intl";
import { cache } from "react";
import { routing } from "../i18n/routing.ts";
import { getBusinessSettings } from "./data/settings.ts";
import { setKnownStores } from "./known-slugs.ts";
import { showroomFromSettings } from "./showrooms.ts";

/** The business-settings showroom for this request. Cached so metadata and the page share one clock. */
export const loadShowroom = cache(async (locale: Locale) => {
  const settings = await getBusinessSettings();
  // The proxy's known showroom slugs (issue 1484); kept as they were while settings cannot load.
  if (settings) {
    setKnownStores(
      routing.locales.flatMap((code) => showroomFromSettings(settings, code)?.slug || []),
    );
  }
  return { settings, outlet: showroomFromSettings(settings, locale), now: new Date() };
});
