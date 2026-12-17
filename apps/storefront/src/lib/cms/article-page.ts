import "server-only";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { localeUrl, pageAlternates } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import { SLUG } from "../../payload/text.ts";
import { guideCatalogue } from "../data/cms.ts";
import { socialMetadata } from "../seo-metadata.ts";
import { site, siteUrl } from "../site.ts";
import { articleLocales, articleView, type ArticleView } from "./article.ts";
import type { LocaleCode } from "./types.ts";

const LOCALES = routing.locales.filter(
  (locale): locale is LocaleCode => locale === "en" || locale === "bn",
);

export async function loadArticle(
  locale: Locale,
  slug: string,
): Promise<Extract<ArticleView, { kind: "article" | "untranslated" }>> {
  if (!hasLocale(routing.locales, locale) || !SLUG.test(slug)) notFound();
  const view = articleView(await guideCatalogue(), slug, locale as LocaleCode);
  if (view.kind === "off" || view.kind === "missing") notFound();
  return view;
}

export async function articleMetadata(locale: Locale, slug: string): Promise<Metadata> {
  const view = await loadArticle(locale, slug);
  const t = await getTranslations({ locale, namespace: "guides" });
  const origin = siteUrl();
  if (view.kind === "untranslated") {
    return {
      title: t("notTranslatedTitle"),
      robots: { index: false, follow: true },
      alternates: { canonical: localeUrl(view.path, locale, origin) },
    };
  }
  const title = view.post.seoTitle[locale].trim() || view.card.title;
  const description =
    view.post.seoDescription[locale].trim() ||
    view.card.excerpt ||
    t("metaDescription", { store: site.name });
  const image = view.post.shareImage[locale] ?? view.post.cover;
  const locales = articleLocales(view.post).filter((code) => LOCALES.includes(code));
  return {
    title,
    description,
    alternates: pageAlternates(view.path, locale, origin, locales),
    ...socialMetadata({
      title,
      description,
      url: localeUrl(view.path, locale, origin),
      siteName: site.name,
      locale,
      image: image?.url,
    }),
  };
}
