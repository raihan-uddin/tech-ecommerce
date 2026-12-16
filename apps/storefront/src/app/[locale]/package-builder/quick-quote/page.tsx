import { Breadcrumb } from "@technova/ui";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { QuickQuote } from "../../../../components/builder/QuickQuote.tsx";
import { localePath, localeUrl, pageAlternates } from "../../../../i18n/alternates.ts";
import { builderContact, builderPaths, requireBuilder } from "../../../../lib/builder/page.ts";
import { quickPackage } from "../../../../lib/builder/server.ts";
import { DEFAULT_SPOTS, spotCounts } from "../../../../lib/builder/state.ts";
import { socialMetadata } from "../../../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../../../lib/site.ts";

// Quick quote /package-builder/quick-quote (issue 578; P-00 239:10232, phones PM-03 in Bangla):
// three questions and a priced package beside them. The default answers are priced here, so the
// first paint already shows a quote. 404 while the package builder is off. Prices are today's:
// never cached. noindex: a tool page (the hub is the indexable builder page).

type Props = PageProps<"/[locale]/package-builder/quick-quote">;

// Prices and stock are today's: rendered per request, never cached.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  await requireBuilder();
  const t = await getTranslations({ locale, namespace: "builder" });
  const title = t("qqTitle");
  const description = t("qqIntro");
  const origin = siteUrl();
  return {
    title,
    description,
    alternates: pageAlternates(builderPaths.quick, locale, origin, []),
    robots: { index: false, follow: true },
    ...socialMetadata({
      title,
      description,
      url: localeUrl(builderPaths.quick, locale, origin),
      siteName: site.name,
      locale,
    }),
  };
}

export default async function QuickQuotePage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  await requireBuilder();
  const counts = spotCounts(DEFAULT_SPOTS);
  const [t, tCommon, tCategory, messages, contact, initial] = await Promise.all([
    getTranslations({ locale, namespace: "builder" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getMessages({ locale }),
    builderContact(locale),
    quickPackage({ place: "home", indoor: counts.indoor, outdoor: counts.outdoor }).catch(
      () => null,
    ),
  ]);
  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter py-5 md:gap-6">
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: localePath("/", locale) },
          { label: t("builderTitle"), href: localePath(builderPaths.hub, locale) },
          { label: t("quickQuoteCta") },
        ]}
      />
      <header className="flex flex-col gap-2">
        <h1 className="text-h1 text-fg-primary">{t("qqTitle")}</h1>
        <p className="text-body-lg text-fg-secondary">{t("qqIntro")}</p>
      </header>
      <NextIntlClientProvider messages={{ builder: messages.builder }}>
        <QuickQuote
          initial={initial}
          builderHref={localePath(builderPaths.cctv, locale)}
          contact={contact.contact}
          call={contact.call}
          whatsapp={contact.whatsapp}
        />
      </NextIntlClientProvider>
    </main>
  );
}
