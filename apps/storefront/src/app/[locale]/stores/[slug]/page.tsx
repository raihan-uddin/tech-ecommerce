import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { ShowroomDetail } from "../../../../components/stores/Showrooms.tsx";
import { localeUrl } from "../../../../i18n/alternates.ts";
import { routing } from "../../../../i18n/routing.ts";
import { storePath } from "../../../../lib/routes.ts";
import { readBusinessSettings } from "../../../../lib/data/settings.ts";
import { socialMetadata } from "../../../../lib/seo-metadata.ts";
import { loadShowroom } from "../../../../lib/showrooms-page.ts";
import { isStoreSlug, showroomFromSettings } from "../../../../lib/showrooms.ts";
import { site, siteUrl } from "../../../../lib/site.ts";
import { siteAlternates } from "../../../../lib/bangla-site.ts";

// One showroom (F-51 252:60921, M32 138:1679, issue 932). The slug is the English area or city,
// so /bn uses the same path. Unknown slugs are a 404. Rendered on demand: a build without the
// backend does not have to know the live slug.

type Props = PageProps<"/[locale]/stores/[slug]">;

/** Nothing at build: the page is cached (ISR) on its first visit, like /stores (issue 1274). */
export function generateStaticParams() {
  return [];
}

async function load(params: Props["params"]) {
  const { locale: raw, slug } = await params;
  const locale = raw as Locale;
  if (!isStoreSlug(slug)) notFound();
  const { settings, outlet, now } = await loadShowroom(locale);
  // Throws while the backend is away: a showroom that exists is then no 404.
  if (!settings) await readBusinessSettings();
  if (!settings || outlet?.slug !== slug) notFound();
  const translated = routing.locales.filter((item) => showroomFromSettings(settings, item));
  return { locale, settings, outlet, now, translated };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, outlet, translated } = await load(params);
  const t = await getTranslations({ locale, namespace: "stores" });
  const name = outlet.name || site.name;
  const description = t("metaOne", { name, address: outlet.address });
  const origin = siteUrl();
  const path = storePath(outlet.slug);
  return {
    title: name,
    description,
    alternates: await siteAlternates(path, locale, origin, translated),
    ...socialMetadata({
      locale,
      title: name,
      description,
      url: localeUrl(path, locale, origin),
      siteName: site.name,
    }),
  };
}

export default async function ShowroomPage({ params }: Props) {
  const { locale, settings, outlet, now } = await load(params);
  setRequestLocale(locale);
  return <ShowroomDetail locale={locale} settings={settings} outlet={outlet} now={now} />;
}
