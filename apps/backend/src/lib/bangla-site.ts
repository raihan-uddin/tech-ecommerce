import type { MedusaContainer } from "@medusajs/framework/types";
import { loadClient } from "./client";
import { themeFlagOn } from "./theme-flags";

/**
 * The Bangla site (/bn) is on (issue 1435): the client is built with Bangla (client.json
 * `features.bangla`) and the published theme leaves `bangla_site` on (a default-on switch: a theme
 * saved before it keeps Bangla). The storefront decides the same way; while it is off, /bn
 * answers 302 to English, so links the shop sends (emails) stay in English.
 */
export async function banglaSiteEnabled(container: MedusaContainer): Promise<boolean> {
  const client = (await loadClient()) as unknown as { features?: { bangla?: unknown } };
  if (client.features?.bangla === false) return false;
  return themeFlagOn(container, "bangla_site");
}

/** The locale of a storefront link for `locale`: English while the Bangla site is off. */
export async function linkLocale(
  container: MedusaContainer,
  locale: "en" | "bn",
): Promise<"en" | "bn"> {
  return locale === "bn" && (await banglaSiteEnabled(container)) ? "bn" : "en";
}
