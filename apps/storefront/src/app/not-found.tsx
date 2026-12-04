import "./globals.css";
import "client-theme.css";
import en from "../../messages/en.json";
import {
  StatusPage,
  statusPrimaryLink,
  statusSecondaryLink,
} from "../components/status/StatusPage.tsx";
import { CAMERA_PATH, RECORDER_PATH, statusLinks } from "../components/status/links.ts";
import { site } from "../lib/site.ts";

const t = en.notFound;

// Paths the proxy does not route to a locale. Same layout as the localised 404, in English.
export default function GlobalNotFound() {
  return (
    <html lang="en" data-theme={site.theme}>
      <body className="min-h-dvh bg-surface-page text-fg-primary">
        <StatusPage
          code={t.code}
          title={t.title}
          titleMobile={t.titleMobile}
          body={t.body}
          bodyMobile={t.bodyMobile}
          searchAction="/search"
          searchLabel={t.searchLabel}
          searchPlaceholder={t.searchPlaceholder}
          primary={statusPrimaryLink("/", t.home)}
          secondary={statusSecondaryLink("/offers", t.offers)}
          links={statusLinks(
            "en",
            {
              cameras: t.cameras,
              recorders: t.recorders,
              builder: t.builder,
              track: t.track,
              help: t.help,
            },
            { cameras: CAMERA_PATH, recorders: RECORDER_PATH },
          )}
        />
      </body>
    </html>
  );
}
