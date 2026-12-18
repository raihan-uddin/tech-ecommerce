import type { Viewport } from "next";
import type { ReactNode } from "react";
import { themeColor } from "../lib/brand-image.ts";
import { getStorefrontSettings } from "../lib/data/settings.ts";
import { currentTheme } from "../lib/theme-preview.ts";
import { viewportThemeColor } from "../lib/web-manifest.ts";

// <meta name="theme-color"> on every page (issue 1263), the same token as the manifest's
// theme_color, from the palette the page shows (issue 1448): the published one (cached with the
// settings, `settings` tag), or an admin's draft while previewing. Without settings: the default.
export async function generateViewport(): Promise<Viewport> {
  const { palette } = await currentTheme((await getStorefrontSettings())?.theme);
  return {
    themeColor: viewportThemeColor({
      light: themeColor("brand-primary", "light", palette),
      dark: themeColor("brand-primary", "dark", palette),
    }),
  };
}

// <html> and <body> live in [locale]/layout.tsx so lang is set per locale. This pass-through
// root layout exists only so app/not-found.tsx can render for paths outside the locale routes.
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
