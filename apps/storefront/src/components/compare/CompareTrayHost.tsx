import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import { COMPARE_MAX } from "../../lib/compare.ts";
import { routes } from "../../lib/routes.ts";
import { themeFlags } from "../../lib/theme-preview.ts";
import { CompareTray } from "./CompareTray.tsx";

/**
 * The docked compare tray (issue 152) for a listing page: put it last in the page's `<main>`.
 * Nothing when the shop switched compare off (Theme & layout, issue 1426).
 */
export async function CompareTrayHost({ locale }: { locale: Locale }) {
  if (!(await themeFlags()).compare) return null;
  const t = await getTranslations({ locale, namespace: "compare" });
  return (
    <CompareTray
      comparePrefix={href(routes.compare, locale)}
      labels={{
        region: t("trayLabel"),
        // {n} is filled in the browser, where the list lives.
        title: t("trayTitle", { n: "{n}", max: String(COMPARE_MAX) }),
        compareNow: t("compareNow"),
        clear: t("clear"),
        add: t("trayAdd"),
        mixed: t("trayMixed"),
        remove: t("remove", { title: "{title}" }),
      }}
    />
  );
}
