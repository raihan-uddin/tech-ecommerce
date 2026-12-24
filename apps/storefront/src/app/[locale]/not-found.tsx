import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "next-intl";
import { NotFoundReporter } from "../../components/status/NotFoundReporter.tsx";
import { StatusPage, statusPrimaryLink } from "../../components/status/StatusPage.tsx";
import { statusLinks } from "../../components/status/links.ts";
import { buildCategoryTree, href } from "../../lib/catalog/categories.ts";
import { linkablePages } from "../../lib/data/cms-pages.ts";
import { listCategories } from "../../lib/data/categories.ts";
import { MedusaUnavailableError } from "../../lib/data/store.ts";
import { routes } from "../../lib/routes.ts";
import { site } from "../../lib/site.ts";

async function categoryTree(locale: Locale) {
  try {
    return buildCategoryTree(await listCategories(), locale);
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) console.error(err);
    return [];
  }
}

export default async function NotFound() {
  const locale = await getLocale();
  const [t, tree, linkable] = await Promise.all([
    getTranslations("notFound"),
    categoryTree(locale),
    linkablePages(locale),
  ]);
  return (
    <>
      <NotFoundReporter />
      <StatusPage
        code={t("code")}
        title={t("title")}
        titleMobile={t("titleMobile")}
        body={t("body")}
        bodyMobile={t("bodyMobile")}
        searchAction={href(routes.search, locale)}
        searchLabel={t("searchLabel")}
        searchPlaceholder={t("searchPlaceholder")}
        primary={statusPrimaryLink(href(routes.home, locale), t("home"))}
        links={statusLinks(
          locale,
          { builder: t("builder"), track: t("track"), help: t("help") },
          { tree, builder: site.features.packageBuilder, help: linkable("help") },
        )}
      />
    </>
  );
}
