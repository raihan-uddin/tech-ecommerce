import { getLocale, getTranslations } from "next-intl/server";
import {
  StatusPage,
  statusPrimaryLink,
  statusSecondaryLink,
} from "../../components/status/StatusPage.tsx";
import { statusCategoryPaths, statusLinks } from "../../components/status/links.ts";
import { buildCategoryTree, href } from "../../lib/catalog/categories.ts";
import { listCategories } from "../../lib/data/categories.ts";
import { MedusaUnavailableError } from "../../lib/data/store.ts";
import { routes } from "../../lib/routes.ts";

async function categoryTree() {
  try {
    return buildCategoryTree(await listCategories(), "en");
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) console.error(err);
    return [];
  }
}

export default async function NotFound() {
  const [t, locale, tree] = await Promise.all([
    getTranslations("notFound"),
    getLocale(),
    categoryTree(),
  ]);
  const paths = statusCategoryPaths(tree);
  return (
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
      secondary={statusSecondaryLink(href(routes.offers, locale), t("offers"))}
      links={statusLinks(
        locale,
        {
          cameras: t("cameras"),
          recorders: t("recorders"),
          builder: t("builder"),
          track: t("track"),
          help: t("help"),
        },
        paths,
      )}
    />
  );
}
