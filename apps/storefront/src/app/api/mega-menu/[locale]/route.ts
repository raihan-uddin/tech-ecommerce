import { formatNumber } from "@technova/ui";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { MegaColumnsBody } from "../../../../components/shell/MegaColumns.tsx";
import { routing } from "../../../../i18n/routing.ts";
import { panelMenu } from "../../../../lib/catalog/mega-menu.ts";
import { getBusinessSettings } from "../../../../lib/data/settings.ts";
import { serverEnv } from "../../../../lib/env.ts";
import {
  loadCategories,
  loadFilterPages,
  loadMenuCatalog,
  loadRedirectRules,
  buildNavMenus,
} from "../../../../lib/nav-menus.ts";
import { prerenderLocales } from "../../../../lib/static-params.ts";
import { currentTheme } from "../../../../lib/theme-preview.ts";

// The desktop mega menu's columns (issue 1455): the long link lists of every panel, fetched by
// the browser when the pointer or focus first reaches the category bar (or when the page is idle
// on a desktop), instead of every page carrying them twice (HTML and RSC payload). The page keeps
// each panel's footer with the category's own link. Same data, cache tags and 10-minute safety
// net as the [locale] layout that renders the bar.

export const revalidate = 600;

export function generateStaticParams() {
  return prerenderLocales(routing.locales, serverEnv().MEDUSA_PUBLISHABLE_KEY);
}

export async function GET(_request: Request, { params }: RouteContext<"/api/mega-menu/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return new Response(null, { status: 404 });
  const [t, categories, menuCatalog, redirects, filterPages, settings, theme] = await Promise.all([
    getTranslations({ locale, namespace: "header" }),
    loadCategories(),
    loadMenuCatalog(),
    loadRedirectRules(),
    loadFilterPages(),
    getBusinessSettings(),
    currentTheme(),
  ]);
  const nav = await buildNavMenus({
    locale,
    categories,
    menuCatalog,
    redirects,
    filterPages,
    settings,
    theme,
  });
  const labels = {
    categories: t("megaCategories"),
    summarySubs: (count: number) => t("megaSummarySubs", { count: formatNumber(count) }),
  };
  const body: MegaColumnsBody = Object.fromEntries(
    nav.navCategories
      .filter((c) => c.children.length)
      .map((c) => [
        c.id,
        panelMenu(c, nav.navMenus, locale, labels).columns.map((col) => ({
          id: col.id,
          heading: col.heading,
          links: col.links.map((link) => ({
            label: link.label,
            href: link.href,
            ...(link.count === undefined
              ? {}
              : {
                  count: {
                    shown: formatNumber(link.count),
                    spoken: t("megaLinkCount", { count: link.count, n: formatNumber(link.count) }),
                  },
                }),
          })),
        })),
      ]),
  );
  // A browser reuses the answer for a minute (pages viewed in a row), and never past that: Next's
  // ISR default (no max-age, a year of stale-while-revalidate) lets a browser show stale columns
  // while it refetches. The edge and this server keep it as the layout's pages.
  return Response.json(body, { headers: { "Cache-Control": "public, max-age=60, s-maxage=600" } });
}
