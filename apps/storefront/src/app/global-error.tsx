"use client";

import "./globals.css";
import "client-theme.css";
import { buttonClasses } from "@technova/ui";
import en from "../../messages/en.json";
import { StatusPage, statusSecondaryLink } from "../components/status/StatusPage.tsx";
import { CAMERA_PATH, RECORDER_PATH, statusLinks } from "../components/status/links.ts";
import { site } from "../lib/site.ts";

const n = en.notFound;
const e = en.error;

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
            {
              cameras: n.cameras,
              recorders: n.recorders,
              builder: n.builder,
              track: n.track,
              help: n.help,
            },
            { cameras: CAMERA_PATH, recorders: RECORDER_PATH },
          )}
        />
      </body>
    </html>
  );
}
