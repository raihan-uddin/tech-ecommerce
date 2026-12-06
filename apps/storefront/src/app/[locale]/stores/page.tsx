import { formatNumber } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { StoreLocator } from "../../../components/stores/Showrooms.tsx";
import { pageAlternates } from "../../../i18n/alternates.ts";
import { routing } from "../../../i18n/routing.ts";
import { routes } from "../../../lib/routes.ts";
import { loadShowrooms } from "../../../lib/showrooms-page.ts";
import { appliedCity, readParam } from "../../../lib/showrooms.ts";
import { site, siteUrl } from "../../../lib/site.ts";

// Store locator (F-37 252:55944, M31 138:1583, issue 932). Indexable when a showroom is
// published. A search or city query is noindex, with the canonical on the clean URL.

type Props = PageProps<"/[locale]/stores">;

async function load(params: Props["params"], searchParams: Props["searchParams"]) {
  const [{ locale: raw }, query] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  const { outlets, now } = await loadShowrooms(locale);
  const q = readParam(query.q);
  const requestedCity = readParam(query.city);
  return {
    locale,
    outlets,
    now,
    q,
    city: appliedCity(outlets, requestedCity),
    queried: q !== "" || requestedCity !== "",
  };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, outlets, queried } = await load(params, searchParams);
  const t = await getTranslations({ locale, namespace: "stores" });
  const indexable = outlets.length > 0 && !queried;
  const one = outlets.length === 1 ? outlets[0] : undefined;
  const description = !outlets.length
    ? t("emptyMeta")
    : one
      ? t("metaOne", { name: one.name || site.name, address: one.address })
      : t("metaMany", {
          store: site.name,
          count: outlets.length,
          n: formatNumber(outlets.length),
        });
  return {
    title: t("title"),
    description,
    alternates: pageAlternates(routes.stores, locale, siteUrl(), indexable ? routing.locales : []),
    ...(indexable ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function StoresPage({ params, searchParams }: Props) {
  const data = await load(params, searchParams);
  setRequestLocale(data.locale);
  return <StoreLocator {...data} />;
}
