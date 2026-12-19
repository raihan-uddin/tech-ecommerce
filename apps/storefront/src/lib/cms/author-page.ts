import "server-only";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale, type Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { localeUrl } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import { SLUG } from "../../payload/text.ts";
import { guideCatalogue } from "../data/cms.ts";
import { socialMetadata } from "../seo-metadata.ts";
import { site, siteUrl } from "../site.ts";
import { authorLocales, authorView, type AuthorView } from "./author.ts";
import type { LocaleCode } from "./types.ts";
import { siteAlternates } from "../bangla-site.ts";

const LOCALES = routing.locales.filter(
  (locale): locale is LocaleCode => locale === "en" || locale === "bn",
);

export async function loadAuthor(
  locale: Locale,
  slug: string,
): Promise<Extract<AuthorView, { kind: "profile" }>> {
  if (!hasLocale(routing.locales, locale) || !SLUG.test(slug)) notFound();
  const view = authorView(await guideCatalogue(), slug, locale as LocaleCode);
  if (view.kind === "off" || view.kind === "missing") notFound();
  return view;
}

export async function authorMetadata(locale: Locale, slug: string): Promise<Metadata> {
  const view = await loadAuthor(locale, slug);
  const t = await getTranslations({ locale, namespace: "guides" });
  const origin = siteUrl();
  const title = view.author.name;
  const description = view.bio || t("authorMeta", { name: view.author.name, store: site.name });
  const catalogue = await guideCatalogue();
  const locales = (catalogue ? authorLocales(catalogue, slug) : []).filter((code) =>
    LOCALES.includes(code),
  );
  return {
    title,
    description,
    ...(view.posts.length === 0 ? { robots: { index: false, follow: true } } : {}),
    alternates: await siteAlternates(view.path, locale, origin, locales),
    ...socialMetadata({
      title,
      description,
      url: localeUrl(view.path, locale, origin),
      siteName: site.name,
      locale,
      image: view.author.photo?.url,
    }),
  };
}
