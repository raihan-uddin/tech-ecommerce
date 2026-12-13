import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ResetForm } from "../../../../components/auth/AuthForms.tsx";
import { AuthShell } from "../../../../components/auth/AuthShell.tsx";
import { href } from "../../../../lib/catalog/categories.ts";
import { routes } from "../../../../lib/routes.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// New password /account/reset-password?token= (#216): the page the backend's reset email links
// to (#213). The token is single use and short lived; a bad one shows "Request a new link".

type Props = PageProps<"/[locale]/account/reset-password">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "auth" });
  return {
    title: t("resetTitle"),
    robots: { index: false, follow: false },
    // The token is in the URL: never send it to other sites as a referrer.
    referrer: "no-referrer",
  };
}

export default async function ResetPasswordPage({ params, searchParams }: Props) {
  const [{ locale: raw }, query] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "auth" });
  const token = typeof query.token === "string" ? query.token : "";
  return (
    <AuthShell
      locale={locale}
      crumb={t("resetTitle")}
      heading={t("resetHeading")}
      intro={t("passwordHelp")}
      aside={
        <a
          href={href(routes.login, locale)}
          className="font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {t("signIn")}
        </a>
      }
    >
      <ResetForm token={token} />
    </AuthShell>
  );
}
