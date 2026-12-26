import "server-only";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { localePath, localeUrl } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import { SLUG } from "../../payload/text.ts";
import { guideCatalogue } from "../data/cms.ts";
import { fitTitle } from "../seo-fit.ts";
import { socialMetadata } from "../seo-metadata.ts";
import { site, siteUrl } from "../site.ts";
import { articleLocales, articleView, articleWithoutBangla, type ArticleView } from "./article.ts";
import type { LocaleCode } from "./types.ts";
import { banglaSiteOn, siteAlternates } from "../bangla-site.ts";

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
  // Bangla site off (issue 1435). The proxy lets /bn/guides/{slug} through, because an article
  // may be written in Bangla only: that one stays readable (no switch, hreflang or sitemap entry),
  // one that has English goes there (temporary redirect), and an English article links to no /bn.
  if (view.otherLocale === null || (await banglaSiteOn())) return view;
  const shown = articleWithoutBangla(view, locale as LocaleCode);
  if ("redirect" in shown) redirect(localePath(shown.redirect, "en"));
  return shown;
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
    title: fitTitle([title], site.name).title,
    description,
    alternates: await siteAlternates(view.path, locale, origin, locales),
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
