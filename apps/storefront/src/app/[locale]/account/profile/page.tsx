import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { PasswordLinkForm, ProfileForm } from "../../../../components/account/ProfileForms.tsx";
import { requireCustomer } from "../../../../lib/account.ts";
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
// time, so the row does not show one. Photo, date of birth, two-step verification, connected
// accounts, sessions, preferences and delete account are not available at launch.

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
  // Made with Google or Facebook (#920): no password on the account.
  const signedUpWith = customer.metadata?.signed_up_with;
  const via =
    signedUpWith === "google" ? "Google" : signedUpWith === "facebook" ? "Facebook" : null;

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
          {via ? (
            <div className="flex flex-col gap-1">
              <h3 className="text-body font-semibold text-fg-primary">{tAuth("password")}</h3>
              <p className="text-body text-fg-secondary">
                {t("passwordSocial", { provider: via })}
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
        </section>
      </NextIntlClientProvider>
    </AccountShell>
  );
}
