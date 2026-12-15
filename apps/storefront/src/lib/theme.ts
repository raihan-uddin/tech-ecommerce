import "server-only";
import type { HeroVariant, ThemeSettings } from "@technova/clients/settings";
import { site } from "./site.ts";

// Theme & Layout (issue 353): the look the shop published in admin, applied on the server so
// cached pages are the same for every visitor. With nothing published (or nothing changed) the
// result is the build-time look and no extra CSS at all.

/** The client's other palettes, id → CSS (next.config.ts). The default one is in the bundle. */
const PALETTES: Record<string, string> = JSON.parse(process.env.TN_PALETTES ?? "{}");

export interface SiteTheme {
  /** `data-theme` on <html>. */
  palette: string;
  /** Inline CSS of a non-default palette; "" for the default one (it is in the bundle). */
  css: string;
  /** Home hero version (issue 138); hero A unless the shop published B or C. */
  hero: HeroVariant;
  /** Feature flags (registry: `FEATURE_FLAGS` in @technova/clients). */
  flags: Required<ThemeSettings["flags"]>;
}

/**
 * `saved` is `storefront.theme` from the Store API. Every value is checked again here: anything
 * this build does not know (a palette from a newer release, a missing field) keeps the default.
 */
export function siteTheme(
  saved: unknown,
  palettes: Record<string, string> = PALETTES,
  defaults = {
    palette: site.theme,
    installation: site.features.installation,
    packageBuilder: site.features.packageBuilder,
  },
): SiteTheme {
  const s = (saved && typeof saved === "object" ? saved : {}) as Partial<ThemeSettings>;
  const palette =
    typeof s.palette === "string" && Object.hasOwn(palettes, s.palette)
      ? s.palette
      : defaults.palette;
  const flag = (value: unknown, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback;
  return {
    palette,
    css: palette === defaults.palette ? "" : palettes[palette]!,
    hero: s.hero === "b" || s.hero === "c" ? s.hero : "a",
    flags: {
      installation: flag(s.flags?.installation, defaults.installation),
      shopper_dark_mode: flag(s.flags?.shopper_dark_mode, false),
      package_builder: flag(s.flags?.package_builder, defaults.packageBuilder),
    },
  };
}
