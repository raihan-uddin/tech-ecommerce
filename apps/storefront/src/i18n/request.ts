import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { formats } from "./formats.ts";
import { withOverrides } from "./message-overrides.ts";
import { routing } from "./routing.ts";

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  return {
    locale,
    messages: withOverrides(locale, (await import(`../../messages/${locale}.json`)).default),
    timeZone: "Asia/Dhaka",
    formats,
  };
});
