import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { ConfirmEmailNotice } from "../../../../components/account/ConfirmEmailNotice.tsx";
import { EmailSwitch } from "../../../../components/account/EmailSwitch.tsx";
import {
  ChangeEmailForm,
  ChangePasswordForm,
  ConnectGoogleForm,
  ProfileForm,
} from "../../../../components/account/ProfileForms.tsx";
import { Alert, Button } from "@technova/ui";
import { loginMethods, requireCustomer } from "../../../../lib/account.ts";
import { disconnectGoogle } from "../../../../lib/actions/account.ts";
import { emailPreferences } from "../../../../lib/email-preferences.ts";
import { googleSignInOn } from "../../../../lib/google-sign-in.ts";
import { safeNext, withQuery } from "../../../../lib/auth.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { routes } from "../../../../lib/routes.ts";
import { ActionForm } from "../../../../components/ActionForm.tsx";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Profile and security /account/profile (#223; F-36 252:55413, no mobile frame: one column on
// phones). At launch: the name can be changed; the mobile number is the login and is read-only;
// an account made with Google (#920) adds its number here (`?add=phone` right after sign-up);
// the email is read-only too (the Store API has no way for a customer to change it); the password
// is changed through the emailed single-use link. The store customer has no password-changed
// time, so the row does not show one. Google can be connected or disconnected here (#920: a
// Google sign-in never joins an existing account by email). Photo, date of birth, two-step
// verification, sessions, preferences and delete account are not available at launch.

type Props = PageProps<"/[locale]/account/profile">;

const card = "flex flex-col gap-4 rounded-card border border-line-default bg-surface-card p-5";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  return { title: t("profile"), robots: { index: false, follow: false } };
}

export default async function ProfilePage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const sp = await searchParams;
  const customer = await requireCustomer(locale, withQuery(routes.accountProfile, sp));
  const [t, tAuth, messages] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "auth" }),
    getMessages({ locale }),
  ]);
  const email = customer.email ?? "";
  const [logins, emails] = await Promise.all([loginMethods(), emailPreferences()]);
  // No password on the account (made with Google, #920): no reset link to offer.
  const noPassword = logins ? !logins.password : customer.metadata?.signed_up_with === "google";
  // Unknown logins (the call failed): no Google row rather than a wrong button.
  const showGoogle = logins !== null && (googleSignInOn() || logins.google);
  const googleMessages: Record<string, [string, "success" | "error" | "info"]> = {
    connected: [t("googleConnectedDone"), "success"],
    disconnected: [t("googleDisconnectedDone"), "success"],
    linked_elsewhere: [t("googleLinkedElsewhere"), "error"],
    already_connected: [t("googleAlreadyConnected"), "error"],
    last_login: [t("googleLastLogin"), "error"],
    cancelled: [t("googleConnectCancelled"), "info"],
    failed: [t("googleConnectFailed"), "error"],
    reauth: [t("googleReauth"), "info"],
  };
  const notice = typeof sp.google === "string" ? googleMessages[sp.google] : undefined;

  return (
    <AccountShell locale={locale} customer={customer} active="profile">
      <h1 className="text-h1 text-fg-primary">{t("profile")}</h1>
      <ConfirmEmailNotice locale={locale} path={routes.accountProfile} />
      <NextIntlClientProvider
        messages={{ account: messages.account, auth: messages.auth, turnstile: messages.turnstile }}
      >
        <section className={card}>
          <ProfileForm
            locale={locale}
            customer={{
              first_name: customer.first_name ?? "",
              last_name: customer.last_name ?? "",
              phone: customer.phone ?? "",
              email,
            }}
            saved={sp.saved !== undefined}
            addPhone={
              sp.add === "phone" ? { next: safeNext(sp.next, href("/", locale)) } : undefined
            }
          />
        </section>
        <section aria-labelledby="security" className={card}>
          <h2 id="security" className="text-h3 text-fg-primary">
            {t("security")}
          </h2>
          {noPassword ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <h3 className="text-body font-semibold text-fg-primary">{tAuth("password")}</h3>
                <p className="text-body text-fg-secondary">{t("passwordGoogle")}</p>
              </div>
              <div className="flex flex-col gap-1 border-t border-line-default pt-4">
                <h3 className="text-body font-semibold text-fg-primary">{t("changeEmailLabel")}</h3>
                <p className="text-body text-fg-secondary">{t("emailGoogle")}</p>
              </div>
            </div>
          ) : (
            <>
              <ChangePasswordForm locale={locale} hasGoogle={!!logins?.google} />
              <ChangeEmailForm locale={locale} email={email} />
            </>
          )}
          {showGoogle ? (
            <div
              data-testid="google-row"
              className="flex flex-col gap-3 border-t border-line-default pt-4"
            >
              <div className="flex items-center justify-between gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <h3 className="text-body font-semibold text-fg-primary">Google</h3>
                  <p className="text-body text-fg-secondary">
                    {logins?.google ? t("googleConnected") : t("googleNotConnected")}
                  </p>
                </div>
                {logins?.google ? (
                  <ActionForm action={disconnectGoogle}>
                    <input type="hidden" name="locale" value={locale} />
                    <Button
                      type="submit"
                      variant="secondary"
                      aria-label={t("disconnectGoogleLabel")}
                    >
                      {t("disconnect")}
                    </Button>
                  </ActionForm>
                ) : null}
              </div>
              {/* Connecting needs the password first (issue 1557). */}
              {logins?.google ? null : <ConnectGoogleForm locale={locale} />}
            </div>
          ) : null}
          {notice ? (
            <Alert variant={notice[1]} live>
              {notice[0]}
            </Alert>
          ) : null}
        </section>
        <section aria-labelledby="emails" className={card}>
          <h2 id="emails" className="text-h3 text-fg-primary">
            {t("emails")}
          </h2>
          {emails?.confirmed ? (
            <>
              <EmailSwitch topic="alerts" receive={emails.topics.alerts} />
              <EmailSwitch topic="reviews" receive={emails.topics.reviews} />
            </>
          ) : (
            <p className="text-body text-fg-secondary">
              {t(emails ? "emails_confirm" : "emailsUnavailable")}
            </p>
          )}
          <p className="text-caption text-fg-secondary">{t("emailsOrders")}</p>
        </section>
      </NextIntlClientProvider>
    </AccountShell>
  );
}
