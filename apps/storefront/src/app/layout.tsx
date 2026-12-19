import type { ReactNode } from "react";
import { themeViewport } from "../lib/theme-viewport.ts";

// <meta name="theme-color"> on every page (issue 1263), the same token as the manifest's
// theme_color, from the palette the page shows (issue 1448): the published one (cached with the
// settings, `settings` tag), or an admin's draft while previewing. Never fails (lib/theme-viewport).
export function generateViewport() {
  return themeViewport();
}

// <html> and <body> live in [locale]/layout.tsx so lang is set per locale. This pass-through
// root layout exists only so app/not-found.tsx can render for paths outside the locale routes.
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
