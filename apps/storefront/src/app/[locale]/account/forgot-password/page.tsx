import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ForgotForm } from "../../../../components/auth/AuthForms.tsx";
import { AuthShell } from "../../../../components/auth/AuthShell.tsx";
import { href } from "../../../../lib/catalog/categories.ts";
import { routes } from "../../../../lib/routes.ts";

// Forgot password /account/forgot-password (#216; F-24c 252:48953). The reset link is emailed.
// Style C draws the back link and three steps for that email flow. It does not draw the showroom
// callout: phone-only accounts are still reset in person (lead, 3 Dec), and the hotline stays in
// the footer. The message keys for that callout stay in the catalogue.

type Props = PageProps<"/[locale]/account/forgot-password">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "auth" });
  return { title: t("forgotTitle"), robots: { index: false, follow: false } };
}

export default async function ForgotPasswordPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "auth" });
  const steps = [
    ["1", t("stepEmail")],
    ["2", t("stepLink")],
    ["3", t("stepPassword")],
  ] as const;
  return (
    <AuthShell
      locale={locale}
      crumb={t("forgotTitle")}
      heading={t("forgotHeading")}
      intro={t("forgotIntro")}
      back={
        <a
          href={href(routes.login, locale)}
          className="inline-flex min-h-11 items-center gap-1.5 text-body font-semibold text-fg-secondary hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <span aria-hidden>←</span>
          {t("backToLogin")}
        </a>
      }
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
      <ol aria-label={t("stepsLabel")} className="grid grid-cols-3 gap-2 text-body-sm">
        {steps.map(([n, label], i) => (
          <li
            key={n}
            aria-current={i === 0 ? "step" : undefined}
            className={
              i === 0
                ? "flex items-center gap-1.5 font-semibold text-fg-primary"
                : "flex items-center gap-1.5 text-fg-muted"
            }
          >
            <span
              className={
                i === 0
                  ? "inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-primary text-caption font-semibold text-brand-on-primary"
                  : "inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-page text-caption font-semibold"
              }
            >
              {n}
            </span>
            {label}
          </li>
        ))}
      </ol>
      <ForgotForm />
    </AuthShell>
  );
}
