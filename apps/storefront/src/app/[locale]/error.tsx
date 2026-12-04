"use client";

import { buttonClasses } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { StatusPage, statusSecondaryLink } from "../../components/status/StatusPage.tsx";
import { CAMERA_PATH, RECORDER_PATH, statusLinks } from "../../components/status/links.ts";
import { href } from "../../lib/catalog/categories.ts";
import { routes } from "../../lib/routes.ts";

// 500 for any page under a locale. No Figma frame: the 404 layout (issue 931).
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("error");
  const n = useTranslations("notFound");
  const locale = useLocale();
  return (
    <StatusPage
      code="500"
      title={t("title")}
      body={t("body")}
      searchAction={href(routes.search, locale)}
      searchLabel={n("searchLabel")}
      searchPlaceholder={n("searchPlaceholder")}
      actionsOnMobile
      primary={
        <button type="button" onClick={reset} className={buttonClasses({ size: "lg" })}>
          {t("retry")}
        </button>
      }
      secondary={statusSecondaryLink(href(routes.home, locale), n("home"))}
      links={statusLinks(
        locale,
        {
          cameras: n("cameras"),
          recorders: n("recorders"),
          builder: n("builder"),
          track: n("track"),
          help: n("help"),
        },
        { cameras: CAMERA_PATH, recorders: RECORDER_PATH },
      )}
    />
  );
}
