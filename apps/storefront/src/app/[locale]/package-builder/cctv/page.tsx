import { Breadcrumb } from "@technova/ui";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { BuilderShell } from "../../../../components/builder/BuilderShell.tsx";
import { NotifyMeProvider } from "../../../../components/builder/OptionList.tsx";
import { localePath, localeUrl, pageAlternates } from "../../../../i18n/alternates.ts";
import { AUTH_COOKIE } from "../../../../lib/backend-headers.ts";
import { builderContact, builderPaths, requireBuilder } from "../../../../lib/builder/page.ts";
import { evaluate } from "../../../../lib/builder/server.ts";
import { decodeState } from "../../../../lib/builder/state.ts";
import { getStorefrontSettings } from "../../../../lib/data/settings.ts";
import { demandFlags } from "../../../../lib/demand.ts";
import { socialMetadata } from "../../../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../../../lib/site.ts";

// The CCTV builder /package-builder/cctv (issue 582; P-02 225:7112, P-12 244:14587, PM-02
// 228:9418): the stepper, "Your package" and the compatibility check. The answers come from `?p=`
// (a shared link) and are priced here for the first paint. 404 while the package builder is off.
// noindex: every `?p=` is a different package; the hub is the indexable page.

type Props = PageProps<"/[locale]/package-builder/cctv">;

// Prices and stock are today's: rendered per request, never cached.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  await requireBuilder();
  const t = await getTranslations({ locale, namespace: "builder" });
  const title = t("builderTitle");
  const description = t("metaDescription");
  const origin = siteUrl();
  return {
    title,
    description,
    alternates: pageAlternates(builderPaths.cctv, locale, origin, []),
    robots: { index: false, follow: true },
    ...socialMetadata({
      title,
      description,
      url: localeUrl(builderPaths.cctv, locale, origin),
      siteName: site.name,
      locale,
    }),
  };
}

export default async function CctvBuilderPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  await requireBuilder();
  const raw = (await searchParams).p;
  const p = typeof raw === "string" ? raw : null;
  const state = decodeState(p);
  const [t, tCommon, tCategory, messages, contact, storefront, initial, jar] = await Promise.all([
    getTranslations({ locale, namespace: "builder" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getMessages({ locale }),
    builderContact(locale),
    getStorefrontSettings(),
    evaluate({
      answers: state.answers,
      ...(Object.keys(state.picks).length ? { picks: state.picks } : {}),
    }).catch(() => null),
    cookies(),
  ]);
  const { notify } = demandFlags(storefront?.demand);
  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter py-5 md:gap-6">
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: localePath("/", locale) },
          { label: t("builderTitle"), href: localePath(builderPaths.hub, locale) },
          { label: t("cctvCard") },
        ]}
      />
      <NextIntlClientProvider
        messages={{ builder: messages.builder, confirmEmail: messages.confirmEmail }}
      >
        <NotifyMeProvider on={notify}>
          <BuilderShell
            initialState={state}
            initialResult={initial}
            fromLink={p !== null}
            contact={contact.contact}
            whatsapp={contact.whatsapp}
            pageUrl={localeUrl(builderPaths.cctv, locale, siteUrl())}
            signedIn={jar.has(AUTH_COOKIE)}
          />
        </NotifyMeProvider>
      </NextIntlClientProvider>
    </main>
  );
}
