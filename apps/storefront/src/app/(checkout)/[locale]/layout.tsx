import "../../globals.css";
import "client-theme.css";
import { Logo, logoSetFrom } from "@technova/ui";
import { IconLock, IconPhone } from "@technova/ui/icons";
import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { CheckoutSteps } from "../../../components/cart/CheckoutSteps.tsx";
import { Consent } from "../../../components/consent/Consent.tsx";
import { appearanceProps, withTheme } from "../../../components/shell/ThemeCss.tsx";
import { routing } from "../../../i18n/routing.ts";
import { href } from "../../../lib/catalog/categories.ts";
import {
  getBusinessSettings,
  getStorefrontSettings,
  pickL10n,
} from "../../../lib/data/settings.ts";
import { routes } from "../../../lib/routes.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { siteTheme } from "../../../lib/theme.ts";

// Checkout shell (#205; T-07 Header / Checkout 198:7689): logo, "Secure checkout" and the help
// phone, then a slim footer. No menus, search or footer links: the logo is the only way out.
// A separate route group from the shop layout ([locale]/layout.tsx), so the shop header is not
// rendered at all here.

const logo = logoSetFrom(site.logos, "/brand/", site.logo);

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  robots: { index: false, follow: false },
  icons: { icon: [{ url: `/brand/${site.logos.favicon}`, type: "image/svg+xml" }] },
};

export default async function CheckoutLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = (await params) as { locale: Locale };
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const [t, tCart, tCommon, tConsent, messages, settings, storefront] = await Promise.all([
    getTranslations({ locale, namespace: "checkout" }),
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "consent" }),
    getMessages({ locale }),
    getBusinessSettings(),
    getStorefrontSettings(),
  ]);
  const hotline = settings?.hotline;
  const theme = siteTheme(storefront?.theme);

  return (
    <html lang={locale} data-theme={theme.palette} {...appearanceProps(theme, site.appearance)}>
      {withTheme(
        theme,
        <body className="flex min-h-dvh flex-col bg-surface-page">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface-card focus:p-2 focus:text-fg-primary"
          >
            {tCommon("skipToContent")}
          </a>
          <header className="bg-brand-primary-dark text-fg-inverse">
            <div className="mx-auto flex h-14 max-w-page items-center justify-between gap-4 px-gutter md:h-18">
              <div className="flex items-center gap-4">
                <a
                  href={href(routes.home, locale)}
                  className="tap-target shrink-0 rounded-sm focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <Logo logo={logo} name={site.name} surface="dark" height={32} />
                </a>
                <span className="flex items-center gap-1.5 text-body font-semibold max-md:sr-only">
                  <IconLock size={16} />
                  {t("secure")}
                </span>
              </div>
              <div className="hidden lg:block">
                <CheckoutSteps
                  label={tCart("steps")}
                  steps={[
                    tCart("stepCart"),
                    tCart("stepCheckout"),
                    tCart("stepPayment"),
                    tCart("stepDone"),
                  ]}
                  current={1}
                  variant="header"
                />
              </div>
              {hotline ? (
                <a
                  href={`tel:${hotline.replace(/[^\d+]/g, "")}`}
                  className="tap-target flex shrink-0 items-center gap-1.5 rounded-sm text-body focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <IconPhone size={16} />
                  <span className="max-md:sr-only">{t("needHelp", { phone: hotline })}</span>
                  <span className="md:hidden">{hotline}</span>
                </a>
              ) : null}
            </div>
          </header>
          <NextIntlClientProvider
            messages={{ checkout: messages.checkout, cart: messages.cart, error: messages.error }}
          >
            {children}
            {/* Same banner and GA4 gating as the shop (#549); on phones it sits above the pay bar. */}
            <Consent
              measurementId={storefront?.analytics?.ga4_measurement_id ?? null}
              privacyHref={href(routes.privacy, locale)}
              labels={{
                label: tConsent("label"),
                text: tConsent("text"),
                privacy: tConsent("privacy"),
                accept: tConsent("accept"),
                reject: tConsent("reject"),
              }}
            />
          </NextIntlClientProvider>
          <footer className="mt-auto border-t border-line-default bg-surface-card">
            <p className="mx-auto max-w-page px-gutter py-4 text-caption text-fg-muted">
              {t("rights", {
                year: new Date().getFullYear(),
                // The same business name as the site footer (issue 762).
                name: settings?.legal_name || pickL10n(settings?.trading_name, locale) || site.name,
              })}
            </p>
          </footer>
        </body>,
      )}
    </html>
  );
}
