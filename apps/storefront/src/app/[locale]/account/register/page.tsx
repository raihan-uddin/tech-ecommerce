import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { RegisterForm } from "../../../../components/auth/AuthForms.tsx";
import { GoogleSignIn } from "../../../../components/auth/GoogleButton.tsx";
import { googleSignInOn } from "../../../../lib/google-sign-in.ts";
import { AuthShell } from "../../../../components/auth/AuthShell.tsx";
import { safeNext } from "../../../../lib/auth.ts";
import { currentCustomer } from "../../../../lib/account.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { linkablePages } from "../../../../lib/data/cms-pages.ts";
import { routes } from "../../../../lib/routes.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Create account /account/register (#214; F-22c 252:48073, M15 135:586). One account per mobile
// number (#213); social sign-up stays hidden at launch.

type Props = PageProps<"/[locale]/account/register">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "auth" });
  return { title: t("registerTitle"), robots: { index: false, follow: false } };
}

export default async function RegisterPage({ params, searchParams }: Props) {
  const [{ locale: raw }, query] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  setRequestLocale(locale);
  const next = safeNext(query.next, href("/", locale));
  // Already signed in (a stale cookie does not count: no loop with /account).
  if (await currentCustomer().catch(() => null)) redirect(next);
  const t = await getTranslations({ locale, namespace: "auth" });
  const linkable = await linkablePages(locale);
  return (
    <AuthShell
      locale={locale}
      crumb={t("registerTitle")}
      badge={t("registerTitle")}
      heading={t("registerHeading")}
      intro={t("registerIntro")}
      aside={
        <>
          {t("haveAccount")}{" "}
          <a
            href={`${href(routes.login, locale)}?next=${encodeURIComponent(next)}`}
            className="font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {t("signIn")}
          </a>
        </>
      }
    >
      {googleSignInOn() ? <GoogleSignIn locale={locale} next={next} /> : null}
      <RegisterForm
        next={next}
        legalLinks={{ terms: linkable("terms"), privacy: linkable("privacy") }}
      />
    </AuthShell>
  );
}
