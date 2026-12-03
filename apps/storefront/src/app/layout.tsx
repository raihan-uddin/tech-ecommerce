import type { ReactNode } from "react";

// <html> and <body> live in [locale]/layout.tsx so lang is set per locale. This pass-through
// root layout exists only so app/not-found.tsx can render for paths outside the locale routes.
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
