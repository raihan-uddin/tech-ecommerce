import "server-only";
import { formatNumber } from "@technova/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { localeUrl } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import { guideCatalogue } from "../data/cms.ts";
import { socialMetadata } from "../seo-metadata.ts";
import { site, siteUrl } from "../site.ts";
import { guideHreflangLocales, guidesView, type GuidesView } from "./present.ts";
import type { GuideType, LocaleCode } from "./types.ts";
import { siteAlternates } from "../bangla-site.ts";

const LOCALES = routing.locales.filter(
  (locale): locale is LocaleCode => locale === "en" || locale === "bn",
);

export async function loadGuidePage(
  locale: Locale,
  filter: GuideType | "all",
  page: number,
): Promise<Extract<GuidesView, { kind: "list" | "empty" }>> {
  if (!hasLocale(routing.locales, locale)) notFound();
  const view = guidesView(await guideCatalogue(), locale as LocaleCode, filter, page);
  if (view.kind === "off" || view.kind === "missing") notFound();
  return view;
}

export async function guidesMetadata(
  locale: Locale,
  filter: GuideType | "all",
  page: number,
): Promise<Metadata> {
  const view = await loadGuidePage(locale, filter, page);
  const t = await getTranslations({ locale, namespace: "guides" });
  const labels: Record<GuideType, string> = {
    "buying-guide": t("typeBuyingGuide"),
    comparison: t("typeComparison"),
    review: t("typeReview"),
    "how-to": t("typeHowTo"),
    "tech-news": t("typeTechNews"),
    deals: t("typeDeals"),
    methodology: t("typeMethodology"),
  };
  const section =
    view.kind === "list" && view.filter !== "all"
      ? `${labels[view.filter]} · ${t("metaTitle")}`
      : t("metaTitle");
  const title =
    view.kind === "list" && view.page > 1 ? `${section} · ${formatNumber(view.page)}` : section;
  const description = t("metaDescription", { store: site.name });
  const origin = siteUrl();
  return {
    title,
    description,
    alternates: await siteAlternates(
      view.path,
      locale,
      origin,
      guideHreflangLocales(await guideCatalogue(), filter, page, LOCALES),
    ),
    ...socialMetadata({
      title,
      description,
      url: localeUrl(view.path, locale, origin),
      siteName: site.name,
      locale,
    }),
    ...(view.kind === "list" ? {} : { robots: { index: false, follow: true } }),
  };
}
