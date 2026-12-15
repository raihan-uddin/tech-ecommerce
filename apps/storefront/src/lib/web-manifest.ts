import type { MetadataRoute, Viewport } from "next";
import type { SiteConfig } from "./site-config.ts";

/** Sizes of the generated PNG icons served by /brand-icon/<size>.png. */
export const MANIFEST_ICON_SIZES = [192, 512];

/** The generated maskable icon, /brand-icon/<file> (issue 1263). */
export const MASKABLE_ICON = { file: "maskable-512.png", size: 512 };

/**
 * The web app manifest of one client (issue 705). Name from client.json, colours from the
 * client's theme tokens (passed in), icons from its brand folder and the generated PNG routes
 * (icon.tsx, apple-icon.tsx). Nothing here names a client.
 */
export function webManifest(
  site: Pick<SiteConfig, "name" | "logos">,
  colors: { theme: string; background: string },
): MetadataRoute.Manifest {
  return {
    name: site.name,
    short_name: site.name,
    start_url: "/",
    display: "standalone",
    theme_color: colors.theme,
    background_color: colors.background,
    icons: [
      { src: `/brand/${site.logos.favicon}`, type: "image/svg+xml", sizes: "any" },
      { src: "/favicon.ico", type: "image/png", sizes: "48x48" },
      { src: "/apple-icon", type: "image/png", sizes: "180x180" },
      ...MANIFEST_ICON_SIZES.map((size) => ({
        src: `/brand-icon/${size}.png`,
        type: "image/png",
        sizes: `${size}x${size}`,
        purpose: "any" as const,
      })),
      {
        src: `/brand-icon/${MASKABLE_ICON.file}`,
        type: "image/png",
        sizes: `${MASKABLE_ICON.size}x${MASKABLE_ICON.size}`,
        purpose: "maskable",
      },
    ],
  };
}

/**
 * `<meta name="theme-color">` (issue 1263): the manifest's theme colour, plus a
 * `prefers-color-scheme: dark` value only when the theme's dark colour differs.
 */
export function viewportThemeColor(colors: {
  light: string;
  dark: string;
}): Viewport["themeColor"] {
  if (colors.light === colors.dark) return colors.light;
  return [
    { media: "(prefers-color-scheme: light)", color: colors.light },
    { media: "(prefers-color-scheme: dark)", color: colors.dark },
  ];
}
