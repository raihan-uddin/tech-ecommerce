import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Alert } from "@technova/ui";
import { redirect } from "next/navigation";
import { LoginForm } from "../../../../components/auth/AuthForms.tsx";
import { SocialSignIn } from "../../../../components/auth/SocialSignIn.tsx";
import { AuthShell } from "../../../../components/auth/AuthShell.tsx";
import { ClearSignedIn } from "../../../../components/shell/SignedIn.tsx";
import { safeNext } from "../../../../lib/auth.ts";
import { currentCustomer } from "../../../../lib/account.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { getBusinessSettings, pickL10n } from "../../../../lib/data/settings.ts";
import { socialOn } from "../../../../lib/social-sign-in.ts";
import { routes } from "../../../../lib/routes.ts";
import { site } from "../../../../lib/site.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Sign in /account/login (#215; F-21c 252:47619, M13 135:508). Phone or email + password.
// "Continue with Google / Facebook" shows when the backend has that provider's keys (#920);
// `?social=` (and `?via=`) is why a social sign-in came back here. OTP and passkey sign-in stay hidden. `?next=` returns to the page that sent
// the shopper here; `?phone=` pre-fills the number (from "Sign in instead" on register).

type Props = PageProps<"/[locale]/account/login">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "auth" });
  return { title: t("loginTitle"), robots: { index: false, follow: false } };
}

export default async function LoginPage({ params, searchParams }: Props) {
  const [{ locale: raw }, query] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  setRequestLocale(locale);
  const next = safeNext(query.next, href("/", locale));
  // Already signed in (a stale cookie does not count: no loop with /account).
  if (await currentCustomer().catch(() => null)) redirect(next);
  const [t, settings] = await Promise.all([
    getTranslations({ locale, namespace: "auth" }),
    getBusinessSettings(),
  ]);
  const phone = typeof query.phone === "string" ? query.phone : undefined;
  const name = pickL10n(settings?.trading_name, locale) || site.name;
  const social = query.social;
  const provider = query.via === "facebook" ? "Facebook" : "Google";
  const socialMessage =
    social === "cancelled"
      ? t("socialCancelled", { provider })
      : social === "unverified"
        ? t("socialUnverified", { provider })
        : social === "in_use"
          ? t("socialInUse", { provider })
          : social === "failed" || social === "off"
            ? t("socialFailed", { provider })
            : null;
  return (
    <AuthShell
      locale={locale}
      crumb={t("loginTitle")}
      badge={t("welcome")}
      heading={t("loginHeading", { name })}
      intro={t("loginIntro")}
      aside={
        <>
          {t("newHere")}{" "}
          <a
            href={`${href(routes.register, locale)}?next=${encodeURIComponent(next)}`}
            className="font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {t("createAccount")}
          </a>
        </>
      }
    >
      <ClearSignedIn />
      {socialMessage ? (
        <Alert variant={social === "cancelled" ? "info" : "error"} live>
          {socialMessage}
        </Alert>
      ) : null}
      <SocialSignIn
        locale={locale}
        next={next}
        google={socialOn("google")}
        facebook={socialOn("facebook")}
      />
      <LoginForm next={next} phone={phone} />
    </AuthShell>
  );
}
