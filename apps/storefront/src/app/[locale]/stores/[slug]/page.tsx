import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { ShowroomDetail } from "../../../../components/stores/Showrooms.tsx";
import { pageAlternates } from "../../../../i18n/alternates.ts";
import { routing } from "../../../../i18n/routing.ts";
import { storePath } from "../../../../lib/routes.ts";
import { loadShowrooms } from "../../../../lib/showrooms-page.ts";
import { isStoreSlug, outletsFromSettings } from "../../../../lib/showrooms.ts";
import { site, siteUrl } from "../../../../lib/site.ts";

// One showroom (F-51 252:60921, M32 138:1679, issue 932). The slug is the English area or city,
// so /bn uses the same path. Unknown slugs are a 404. Rendered on demand: a build without the
// backend does not have to know the live slug.

type Props = PageProps<"/[locale]/stores/[slug]">;

async function load(params: Props["params"]) {
  const { locale: raw, slug } = await params;
  const locale = raw as Locale;
  if (!isStoreSlug(slug)) notFound();
  const { settings, outlets, now } = await loadShowrooms(locale);
  const outlet = outlets.find((item) => item.slug === slug);
  if (!outlet) notFound();
  const translated = routing.locales.filter((item) =>
    outletsFromSettings(settings, item).some((row) => row.slug === slug),
  );
  return { locale, outlet, others: outlets.filter((item) => item.slug !== slug), now, translated };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, outlet, translated } = await load(params);
  const t = await getTranslations({ locale, namespace: "stores" });
  const name = outlet.name || site.name;
  return {
    title: name,
    description: t("metaOne", { name, address: outlet.address }),
    alternates: pageAlternates(storePath(outlet.slug), locale, siteUrl(), translated),
  };
}

export default async function ShowroomPage({ params }: Props) {
  const { locale, outlet, others, now } = await load(params);
  setRequestLocale(locale);
  return <ShowroomDetail locale={locale} outlet={outlet} others={others} now={now} />;
}
