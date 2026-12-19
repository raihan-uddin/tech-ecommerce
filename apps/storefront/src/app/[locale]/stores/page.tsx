import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { StoreLocator } from "../../../components/stores/Showrooms.tsx";
import { localeUrl } from "../../../i18n/alternates.ts";
import { routing } from "../../../i18n/routing.ts";
import { routes } from "../../../lib/routes.ts";
import { socialMetadata } from "../../../lib/seo-metadata.ts";
import { loadShowroom } from "../../../lib/showrooms-page.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { siteAlternates } from "../../../lib/bangla-site.ts";

// Store locator (F-37 252:55944, M31 138:1583, issue 932). Indexable when a showroom is published.

type Props = PageProps<"/[locale]/stores">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const { outlet } = await loadShowroom(locale);
  const t = await getTranslations({ locale, namespace: "stores" });
  const title = t("title");
  const description = outlet
    ? // Its own sentence, not the showroom page's (issue 547: the two had the same description).
      t("metaLocator", { name: outlet.name || site.name, address: outlet.address })
    : t("emptyMeta");
  const origin = siteUrl();
  return {
    title,
    description,
    alternates: await siteAlternates(routes.stores, locale, origin, outlet ? routing.locales : []),
    ...socialMetadata({
      locale,
      title,
      description,
      url: localeUrl(routes.stores, locale, origin),
      siteName: site.name,
    }),
    ...(outlet ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function StoresPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const { outlet, now } = await loadShowroom(locale);
  return <StoreLocator locale={locale} outlet={outlet} now={now} />;
}
