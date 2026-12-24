import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { ConfirmEmailForm } from "../../../../components/account/ProfileForms.tsx";
import { AuthShell } from "../../../../components/auth/AuthShell.tsx";
import { href } from "../../../../lib/catalog/categories.ts";
import { routes } from "../../../../lib/routes.ts";

// Per-visitor page (issue 1098). The link's token is in the fragment and read in the browser
// (ConfirmEmailForm); this page loads no third-party tag (lib/consent.ts isTagFreePath).
export const dynamic = "force-dynamic";

type Props = PageProps<"/[locale]/account/confirm-email">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  return {
    title: t("confirmEmailTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function ConfirmEmailPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, messages] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getMessages({ locale }),
  ]);

  return (
    <AuthShell
      locale={locale}
      crumb={t("confirmEmailTitle")}
      badge={t("security")}
      heading={t("confirmEmailTitle")}
      intro={t("confirmEmailSubtitle")}
      aside={
        <a
          href={href(routes.accountProfile, locale)}
          className="font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {t("backToProfile")}
        </a>
      }
    >
      <NextIntlClientProvider
        messages={{
          account: messages.account,
          auth: messages.auth,
          confirmEmail: messages.confirmEmail,
        }}
      >
        <ConfirmEmailForm profileHref={href(routes.accountProfile, locale)} />
      </NextIntlClientProvider>
    </AuthShell>
  );
}
