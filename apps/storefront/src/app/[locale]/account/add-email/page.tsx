import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AddEmailForm } from "../../../../components/account/ProfileForms.tsx";
import { AuthShell } from "../../../../components/auth/AuthShell.tsx";
import { href } from "../../../../lib/catalog/categories.ts";
import { routes } from "../../../../lib/routes.ts";

// The link that staff started for an account without an email (issue 2000). As on
// /account/confirm-email, the token is in the fragment and read in the browser, and the page loads no third-party tag (lib/consent.ts isTagFreePath).
export const dynamic = "force-dynamic";

type Props = PageProps<"/[locale]/account/add-email">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "confirmEmail" });
  return {
    title: t("addTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function AddEmailPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, tConfirm, tAuth, messages] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "confirmEmail" }),
    getTranslations({ locale, namespace: "auth" }),
    getMessages({ locale }),
  ]);

  return (
    <AuthShell
      locale={locale}
      crumb={tConfirm("addTitle")}
      badge={t("security")}
      heading={tConfirm("addTitle")}
      intro={tConfirm("addIntro")}
      aside={
        <a
          href={href(routes.login, locale)}
          className="font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {tAuth("backToLogin")}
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
        <AddEmailForm
          forgotHref={href(routes.forgotPassword, locale)}
          loginHref={href(routes.login, locale)}
        />
      </NextIntlClientProvider>
    </AuthShell>
  );
}
