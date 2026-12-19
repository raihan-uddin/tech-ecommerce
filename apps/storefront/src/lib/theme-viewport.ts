import "server-only";
import type { Viewport } from "next";
import { themeColor } from "./brand-image.ts";
import { getStorefrontSettings } from "./data/settings.ts";
import { site } from "./site.ts";
import { currentTheme } from "./theme-preview.ts";
import { viewportThemeColor } from "./web-manifest.ts";

/** The palette this request shows: the published one, or an admin's draft while previewing. */
const shownPalette = async () =>
  (await currentTheme((await getStorefrontSettings())?.theme)).palette;

/**
 * The page's `theme-color` (issues 1263, 1448) from the palette it shows. The root layout runs
 * it for every route, the CMS admin too, so it never fails: any error reading the settings or the
 * preview gives the client's default palette.
 */
export async function themeViewport(read: () => Promise<string> = shownPalette): Promise<Viewport> {
  const palette = await read().catch(() => site.theme);
  return {
    themeColor: viewportThemeColor({
      light: themeColor("brand-primary", "light", palette),
      dark: themeColor("brand-primary", "dark", palette),
    }),
  };
}
