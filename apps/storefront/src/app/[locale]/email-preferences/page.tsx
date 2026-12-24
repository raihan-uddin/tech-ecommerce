import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AuthShell } from "../../../components/auth/AuthShell.tsx";
import { StopEmailsForm } from "../../../components/email/StopEmailsForm.tsx";
import { href } from "../../../lib/catalog/categories.ts";
import { linkablePages } from "../../../lib/data/cms-pages.ts";
import { routes } from "../../../lib/routes.ts";

// /email-preferences (issues 1738, 1718): the "stop these emails" link of review request and alert
// emails. No sign-in. The link's token is in the fragment and read in the browser
// (StopEmailsForm); this page loads no third-party tag (lib/consent.ts isTagFreePath).
export const dynamic = "force-dynamic";

type Props = PageProps<"/[locale]/email-preferences">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "emailStop" });
  return {
    title: t("title"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function EmailPreferencesPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, messages] = await Promise.all([
    getTranslations({ locale, namespace: "emailStop" }),
    getMessages({ locale }),
  ]);

  const linkable = await linkablePages(locale);
  return (
    <AuthShell
      locale={locale}
      crumb={t("title")}
      heading={t("title")}
      intro={t("intro")}
      aside={
        <a
          href={href("/", locale)}
          className="font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {t("toShop")}
        </a>
      }
    >
      <NextIntlClientProvider messages={{ emailStop: messages.emailStop }}>
        <StopEmailsForm
          accountHref={href(routes.accountProfile, locale)}
          contactHref={linkable("contact") ? href(routes.contact, locale) : undefined}
        />
      </NextIntlClientProvider>
    </AuthShell>
  );
}
