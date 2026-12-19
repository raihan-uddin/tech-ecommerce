import { defineRouting } from "next-intl/routing";
import { siteBrowser as site } from "../lib/site-browser.ts";

// English at "/", Bangla at "/bn/…" (technical-seo-spec §2). The locale comes from the path only:
// no redirect by Accept-Language or cookie (#53). hreflang is emitted by our metadata helper,
// not as Link headers.
export const routing = defineRouting({
  locales: site.locales,
  defaultLocale: site.defaultLocale,
  localePrefix: "as-needed",
  localeDetection: false,
  localeCookie: false,
  alternateLinks: false,
});
