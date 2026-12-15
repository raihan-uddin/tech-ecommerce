import type { Viewport } from "next";
import type { ReactNode } from "react";
import { themeColor } from "../lib/brand-image.ts";
import { viewportThemeColor } from "../lib/web-manifest.ts";

// <meta name="theme-color"> on every page (issue 1263), the same token as the manifest's theme_color.
export const viewport: Viewport = {
  themeColor: viewportThemeColor({
    light: themeColor("brand-primary"),
    dark: themeColor("brand-primary", "dark"),
  }),
};

// <html> and <body> live in [locale]/layout.tsx so lang is set per locale. This pass-through
// root layout exists only so app/not-found.tsx can render for paths outside the locale routes.
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
