import "server-only";
import type { ThemeSettings } from "@technova/clients/settings";
import {
  CARD_RADIUS_PRESETS,
  CARD_STYLE_PRESETS,
  HEADING_FONT_PRESETS,
  presetCss,
} from "@technova/tokens";
import { site } from "./site.ts";

// Theme & Layout (issue 353): the look the shop published in admin, applied on the server so
// cached pages are the same for every visitor. With nothing published (or nothing changed) the
// result is the build-time look and no extra CSS at all.

/** The client's other palettes, id → CSS (next.config.ts). The default one is in the bundle. */
const PALETTES: Record<string, string> = JSON.parse(process.env.TN_PALETTES ?? "{}");

export interface SiteTheme {
  /** `data-theme` on <html>. */
  palette: string;
  /** Inline CSS for a non-default palette or preset; "" when everything is the default. */
  css: string;
  /** Feature flags (registry: `FEATURE_FLAGS` in @technova/clients). */
  flags: ThemeSettings["flags"];
}

const pick = <T extends object>(options: T, value: unknown, fallback: keyof T): keyof T =>
  typeof value === "string" && Object.hasOwn(options, value) ? (value as keyof T) : fallback;

/**
 * `saved` is `storefront.theme` from the Store API. Every value is checked again here: anything
 * this build does not know (a palette from a newer release, a missing field) keeps the default.
 */
export function siteTheme(
  saved: unknown,
  palettes: Record<string, string> = PALETTES,
  defaults = { palette: site.theme, installation: site.features.installation },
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
    css:
      (palette === defaults.palette ? "" : palettes[palette]) +
      presetCss({
        radius: pick(CARD_RADIUS_PRESETS, s.radius, "rounded"),
        cardStyle: pick(CARD_STYLE_PRESETS, s.card_style, "elevated"),
        headingFont: pick(HEADING_FONT_PRESETS, s.heading_font, "inter"),
      }),
    flags: {
      installation: flag(s.flags?.installation, defaults.installation),
      shopper_dark_mode: flag(s.flags?.shopper_dark_mode, false),
    },
  };
}
