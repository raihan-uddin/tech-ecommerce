import type { ReactNode } from "react";
import { Providers } from "../components/providers.tsx";
import { loadAdminTheme } from "../lib/theme.ts";
import "./globals.css";

export const metadata = { title: { default: "Admin", template: "%s · Admin" } };

export default function RootLayout({ children }: { children: ReactNode }) {
  const theme = loadAdminTheme();
  return (
    <html lang="en" data-theme={theme.palette || undefined} data-appearance={theme.appearance}>
      <body>
        {theme.css ? <style dangerouslySetInnerHTML={{ __html: theme.css }} /> : null}
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
