import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { PasswordLinkForm, ProfileForm } from "../../../../components/account/ProfileForms.tsx";
import { Alert, Button, ButtonLink } from "@technova/ui";
import { loginMethods, requireCustomer } from "../../../../lib/account.ts";
import { disconnectSocial } from "../../../../lib/actions/account.ts";
import { socialOn, type Social } from "../../../../lib/social-sign-in.ts";
import { safeNext, withQuery } from "../../../../lib/auth.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { routes } from "../../../../lib/routes.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Profile and security /account/profile (#223; F-36 252:55413, no mobile frame: one column on
// phones). At launch: the name can be changed; the mobile number is the login and is read-only;
// an account made with Google (#920) adds its number here (`?add=phone` right after sign-up);
// the email is read-only too (the Store API has no way for a customer to change it); the password
// is changed through the emailed single-use link. The store customer has no password-changed
// time, so the row does not show one. Google and Facebook can be connected or disconnected here
// (#920: a social sign-in never joins an existing account by email). Photo, date of birth, two-step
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
  const logins = await loginMethods();
  // Made with Google or Facebook (#920): no password on the account, so no reset link to offer.
  const signedUpWith = customer.metadata?.signed_up_with;
  const via =
    signedUpWith === "google" ? "Google" : signedUpWith === "facebook" ? "Facebook" : null;
  const noPassword = logins ? !logins.password : via !== null;
  const NAME: Record<Social, string> = { google: "Google", facebook: "Facebook" };
  const rows = (["google", "facebook"] as const).filter((p) => socialOn(p) || logins?.[p]);
  // `?google=connected` etc.: the result of a connect or disconnect, shown under the rows.
  const noticeFor = (outcome: string, provider: string) => {
    const messages: Record<string, [string, "success" | "error" | "info"]> = {
      connected: [t("socialConnectedDone", { provider }), "success"],
      disconnected: [t("socialDisconnectedDone", { provider }), "success"],
      linked_elsewhere: [t("socialLinkedElsewhere", { provider }), "error"],
      already_connected: [t("socialAlreadyConnected", { provider }), "error"],
      last_login: [t("socialLastLogin", { provider }), "error"],
      cancelled: [t("socialConnectCancelled", { provider }), "info"],
      failed: [t("socialConnectFailed", { provider }), "error"],
    };
    return messages[outcome];
  };
  const notice = (["google", "facebook"] as const)
    .map((p) => (typeof sp[p] === "string" ? noticeFor(sp[p] as string, NAME[p]) : undefined))
    .find(Boolean);

  return (
    <AccountShell locale={locale} customer={customer} active="profile">
      <h1 className="text-h1 text-fg-primary">{t("profile")}</h1>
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
            <div className="flex flex-col gap-1">
              <h3 className="text-body font-semibold text-fg-primary">{tAuth("password")}</h3>
              <p className="text-body text-fg-secondary">
                {t("passwordSocial", { provider: via ?? "Google" })}
              </p>
            </div>
          ) : email ? (
            <PasswordLinkForm locale={locale} email={email} />
          ) : (
            <div className="flex flex-col gap-1">
              <h3 className="text-body font-semibold text-fg-primary">{tAuth("password")}</h3>
              <p className="text-body text-fg-secondary">{t("passwordNoEmail")}</p>
            </div>
          )}
          {rows.map((p) => (
            <div
              key={p}
              data-testid={`${p}-row`}
              className="flex items-center justify-between gap-4 border-t border-line-default pt-4"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="text-body font-semibold text-fg-primary">{NAME[p]}</h3>
                <p className="text-body text-fg-secondary">
                  {logins?.[p]
                    ? t("socialConnected", { provider: NAME[p] })
                    : t("socialNotConnected")}
                </p>
              </div>
              {logins?.[p] ? (
                <form action={disconnectSocial}>
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="provider" value={p} />
                  <Button
                    type="submit"
                    variant="secondary"
                    aria-label={t("socialDisconnectLabel", { provider: NAME[p] })}
                  >
                    {t("disconnect")}
                  </Button>
                </form>
              ) : (
                <ButtonLink
                  href={`${href(p === "google" ? routes.googleSignIn : routes.facebookSignIn, locale)}?connect=1&next=${encodeURIComponent(href(routes.accountProfile, locale))}`}
                  variant="secondary"
                  className="shrink-0"
                >
                  {t("socialConnect", { provider: NAME[p] })}
                </ButtonLink>
              )}
            </div>
          ))}
          {notice ? (
            <Alert variant={notice[1]} live>
              {notice[0]}
            </Alert>
          ) : null}
        </section>
      </NextIntlClientProvider>
    </AccountShell>
  );
}
