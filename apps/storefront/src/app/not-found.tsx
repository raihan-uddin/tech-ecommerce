import "./globals.css";
import "client-theme.css";
import en from "../../messages/en.json";
import { NotFoundReporter } from "../components/status/NotFoundReporter.tsx";
import { StatusPage, statusPrimaryLink } from "../components/status/StatusPage.tsx";
import { statusLinks } from "../components/status/links.ts";
import { withOverrides } from "../i18n/message-overrides.ts";
import { hasContentPage } from "../lib/content.ts";
import { site } from "../lib/site.ts";

const t = withOverrides("en", en).notFound;

// Paths the proxy does not route to a locale. Same layout as the localised 404, in English.
export default function GlobalNotFound() {
  return (
    <html lang="en" data-theme={site.theme}>
      <body className="min-h-dvh bg-surface-page text-fg-primary">
        <NotFoundReporter />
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
          links={statusLinks(
            "en",
            { builder: t.builder, track: t.track, help: t.help },
            { builder: site.features.packageBuilder, help: hasContentPage("help", "en") },
          )}
        />
      </body>
    </html>
  );
}
