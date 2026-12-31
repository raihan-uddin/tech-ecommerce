"use server";

import { hasLocale, type Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { HomeTabPanel } from "../../components/home/HomeTabPanel.tsx";
import { routing } from "../../i18n/routing.ts";
import { categoryTabs, homeTabRows } from "../home-tabs.ts";
import { READ_LIMIT_MS, withReadLimit } from "../read-limit.ts";

/**
 * The panel of the home category tab a shopper is about to open (issue 1449), rendered like the
 * page renders it: one tab per call. Only tabs the home page itself shows are served, from the
 * cached rows (`homeTabRows`): a request never reaches the backend on its own, whatever it asks
 * for. `locale` is bound by the page. Null when the request is refused or fails. If these POSTs
 * are ever abused, Cloudflare can rate-limit them (docs/runbooks/lighthouse-ci.md).
 */
export async function loadHomeTabs(
  locale: unknown,
  ids: unknown,
): Promise<Record<string, ReactNode> | null> {
  if (!hasLocale(routing.locales, locale)) return null;
  if (
    !Array.isArray(ids) ||
    ids.length !== 1 ||
    typeof ids[0] !== "string" ||
    !/^[a-z0-9-]{1,80}$/.test(ids[0])
  ) {
    return null;
  }
  try {
    const [rows, t, tProduct] = await Promise.all([
      withReadLimit(READ_LIMIT_MS, homeTabRows),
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
