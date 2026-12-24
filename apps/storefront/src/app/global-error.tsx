"use client";

import "./globals.css";
import { buttonClasses } from "@technova/ui";
import type en from "../../messages/en.json";
import { StatusPage, statusSecondaryLink } from "../components/status/StatusPage.tsx";
import { statusLinks } from "../components/status/links.ts";
import { siteBrowser as site } from "../lib/site-browser.ts";
import { isUnavailable } from "../lib/unavailable.ts";

// Built into next.config.ts (TN_GLOBAL_ERROR) with the client's overrides: importing en.json here
// shipped the whole catalogue to every page (issue 1098).
const { notFound: n, error: e }: Pick<typeof en, "notFound" | "error"> = JSON.parse(
  process.env.TN_GLOBAL_ERROR!,
);

// Last-resort boundary when the locale layout itself fails. Same layout as the 404, in the client's
// default palette (app/palette.css). A link, not a CSS import: an import here is preloaded on
// every page, and a palette inlined here would be in every page's JS (issue 359). The browser
// fetches it only when this page shows.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const away = isUnavailable(error);
  return (
    <html lang="en" data-theme={site.theme}>
      <link rel="stylesheet" href="/palette.css" precedence="high" />
      <body className="min-h-dvh bg-surface-page text-fg-primary">
        <StatusPage
          code="500"
          title={away ? e.awayTitle : e.title}
          body={away ? e.awayBody : e.body}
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
