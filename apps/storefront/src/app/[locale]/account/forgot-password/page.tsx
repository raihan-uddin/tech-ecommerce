import { ButtonLink } from "@technova/ui";
import { IconPhone } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ForgotForm } from "../../../../components/auth/AuthForms.tsx";
import { AuthShell } from "../../../../components/auth/AuthShell.tsx";
import { href } from "../../../../lib/catalog/categories.ts";
import { getBusinessSettings } from "../../../../lib/data/settings.ts";
import { routes } from "../../../../lib/routes.ts";

// Forgot password /account/forgot-password (#216; F-24c 252:48953). Reset links go by email only
// (lead, 3 Dec): accounts without an email are reset at the showroom, so the page says so, with
// the hotline from business settings.

type Props = PageProps<"/[locale]/account/forgot-password">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "auth" });
  return { title: t("forgotTitle"), robots: { index: false, follow: false } };
}

export default async function ForgotPasswordPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, settings] = await Promise.all([
    getTranslations({ locale, namespace: "auth" }),
    getBusinessSettings(),
  ]);
  const hotline = settings?.hotline;
  return (
    <AuthShell
      locale={locale}
      crumb={t("forgotTitle")}
      heading={t("forgotHeading")}
      intro={t("forgotIntro")}
      aside={
        <>
          {t("remembered")}{" "}
          <a
            href={href(routes.login, locale)}
            className="font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {t("signIn")}
          </a>
        </>
      }
    >
      <ForgotForm />
      <div className="flex flex-col gap-3 border-t border-line-default pt-4">
        <p className="text-body text-fg-secondary">{t("noEmail")}</p>
        {hotline ? (
          <ButtonLink
            href={`tel:${hotline.replace(/[^\d+]/g, "")}`}
            variant="secondary"
            icon={<IconPhone size={16} />}
            className="self-start"
          >
            {t("call", { phone: hotline })}
          </ButtonLink>
        ) : null}
      </div>
    </AuthShell>
  );
}
