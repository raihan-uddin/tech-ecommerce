"use server";

import { hasLocale, type Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { HomeTabPanel } from "../../components/home/HomeTabPanel.tsx";
import { routing } from "../../i18n/routing.ts";
import { CATEGORY_TABS, categoryTabs, homeTabRows } from "../home-tabs.ts";

/**
 * The panels of home category tabs a shopper is about to open (issue 1449), rendered like the
 * page renders them. Only tabs the home page itself shows are served, from the cached rows
 * (`homeTabRows`): a request never reaches the backend on its own, whatever it asks for.
 * `locale` is bound by the page. Null when the request is refused or fails.
 */
export async function loadHomeTabs(
  locale: unknown,
  ids: unknown,
): Promise<Record<string, ReactNode> | null> {
  if (!hasLocale(routing.locales, locale)) return null;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > CATEGORY_TABS ||
    !ids.every((id) => typeof id === "string" && /^[a-z0-9-]{1,80}$/.test(id))
  ) {
    return null;
  }
  try {
    const [rows, t, tProduct] = await Promise.all([
      homeTabRows(),
      getTranslations({ locale, namespace: "home" }),
      getTranslations({ locale, namespace: "product" }),
    ]);
    const out: Record<string, ReactNode> = {};
    for (const tab of categoryTabs(rows, locale, (category) => t("viewAllIn", { category }))) {
      if (ids.includes(tab.id)) {
        out[tab.id] = <HomeTabPanel tab={tab} locale={locale as Locale} t={tProduct} />;
      }
    }
    return out;
  } catch (err) {
    console.error(err);
    return null;
  }
}
