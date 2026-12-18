import type { Metadata, MetadataRoute, Viewport } from "next";
import type { SiteConfig } from "./site-config.ts";

/** Sizes of the generated PNG icons served by /brand-icon/<size>.png. */
export const MANIFEST_ICON_SIZES = [192, 512];

/** The generated maskable icon, /brand-icon/<file> (issue 1263). */
export const MASKABLE_ICON = { file: "maskable-512.png", size: 512 };

/** `?v=<version>` on an icon address when the theme has an uploaded mark (issue 1423). */
const versioned = (src: string, version: string | null) => (version ? `${src}?v=${version}` : src);

/**
 * The web app manifest of one client (issue 705). Name from client.json, colours from the
 * client's theme tokens (passed in), icons from its brand folder and the generated PNG routes
 * (icon.tsx, apple-icon.tsx). Nothing here names a client. `markVersion` (issue 1423): the
 * published theme has an uploaded square mark; the PNG icons are drawn from it, their addresses
 * carry its version (so browsers and installed apps fetch them again) and the built-in SVG is
 * left out.
 */
export function webManifest(
  site: Pick<SiteConfig, "name" | "logos">,
  colors: { theme: string; background: string },
  markVersion: string | null = null,
): MetadataRoute.Manifest {
  const v = (src: string) => versioned(src, markVersion);
  return {
    name: site.name,
    short_name: site.name,
    start_url: "/",
    display: "standalone",
    theme_color: colors.theme,
    background_color: colors.background,
    icons: [
      ...(markVersion
        ? []
        : [{ src: `/brand/${site.logos.favicon}`, type: "image/svg+xml", sizes: "any" }]),
      { src: v("/favicon.ico"), type: "image/png", sizes: "48x48" },
      { src: v("/apple-icon"), type: "image/png", sizes: "180x180" },
      ...MANIFEST_ICON_SIZES.map((size) => ({
        src: v(`/brand-icon/${size}.png`),
        type: "image/png",
        sizes: `${size}x${size}`,
        purpose: "any" as const,
      })),
      {
        src: v(`/brand-icon/${MASKABLE_ICON.file}`),
        type: "image/png",
        sizes: `${MASKABLE_ICON.size}x${MASKABLE_ICON.size}`,
        purpose: "maskable",
      },
    ],
  };
}

/**
 * The page's icon links: the built-in SVG, the 48 px PNG (/favicon.ico, from icon.tsx) and the
 * apple-touch icon. With an uploaded mark (`markVersion`, issue 1423) the SVG is left out (a
 * browser would prefer it) and the PNG addresses carry the mark's version.
 */
export function siteIcons(
  site: Pick<SiteConfig, "logos">,
  markVersion: string | null,
): NonNullable<Metadata["icons"]> {
  const v = (src: string) => versioned(src, markVersion);
  return {
    icon: [
      ...(markVersion ? [] : [{ url: `/brand/${site.logos.favicon}`, type: "image/svg+xml" }]),
      { url: v("/favicon.ico"), sizes: "48x48", type: "image/png" },
    ],
    apple: { url: v("/apple-icon"), sizes: "180x180", type: "image/png" },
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
