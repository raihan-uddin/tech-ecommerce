"use client";

import "./globals.css";
import "client-theme.css";
import { buttonClasses } from "@technova/ui";
import en from "../../messages/en.json";
import { StatusPage, statusSecondaryLink } from "../components/status/StatusPage.tsx";
import { statusLinks } from "../components/status/links.ts";
import { withOverrides } from "../i18n/message-overrides.ts";
import { site } from "../lib/site.ts";

const { notFound: n, error: e } = withOverrides("en", en);

// Last-resort boundary when the locale layout itself fails. Same layout as the 404.
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" data-theme={site.theme}>
      <body className="min-h-dvh bg-surface-page text-fg-primary">
        <StatusPage
          code="500"
          title={e.title}
          body={e.body}
          searchAction="/search"
          searchLabel={n.searchLabel}
          searchPlaceholder={n.searchPlaceholder}
          actionsOnMobile
          primary={
            <button type="button" onClick={reset} className={buttonClasses({ size: "lg" })}>
              {e.retry}
            </button>
          }
          secondary={statusSecondaryLink("/", n.home)}
          links={statusLinks(
            "en",
            { builder: n.builder, track: n.track, help: n.help },
            // No Help pill: a client boundary cannot check the content pages.
            { builder: site.features.packageBuilder },
          )}
        />
      </body>
    </html>
  );
}
