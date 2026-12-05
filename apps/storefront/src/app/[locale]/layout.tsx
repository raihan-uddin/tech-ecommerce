import "../globals.css";
import "client-theme.css";
import { logoSetFrom, ToastProvider } from "@technova/ui";
import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactElement } from "react";
import { CartDrawerHost } from "../../components/cart/CartDrawer.tsx";
import { Consent } from "../../components/consent/Consent.tsx";
import { AppearanceSwitch } from "../../components/shell/AppearanceSwitch.tsx";
import { Footer } from "../../components/shell/Footer.tsx";
import { Header } from "../../components/shell/Header.tsx";
import { LocaleSwitch } from "../../components/shell/LocaleSwitch.tsx";
import { BottomNav, MobileMenu } from "../../components/shell/MobileNav.tsx";
import { appearanceProps, withTheme } from "../../components/shell/ThemeCss.tsx";
import { routing } from "../../i18n/routing.ts";
import { buildCategoryTree } from "../../lib/catalog/categories.ts";
import { listCategories } from "../../lib/data/categories.ts";
import { href } from "../../lib/catalog/categories.ts";
import { getBusinessSettings, getStorefrontSettings, ownL10n } from "../../lib/data/settings.ts";
import { routes } from "../../lib/routes.ts";
import { MedusaUnavailableError } from "../../lib/data/store.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { siteTheme } from "../../lib/theme.ts";

/** Every key CartDrawerHost reads, so the layout ships these and not the whole cart namespace. */
const CART_DRAWER_KEYS = [
  "added",
  "addedToast",
  "checkoutShort",
  "close",
  "continue",
  "decrease",
  "drawerNote",
  "drawerTitle",
  "emptyTitle",
  "error",
  "increase",
  "quantity",
  "quantityOf",
  "removeItem",
  "stock",
  "subtotal",
  "undo",
  "viewCart",
] as const;

function pickMessages<T extends Record<string, unknown>>(all: T, keys: readonly string[]) {
  return Object.fromEntries(keys.filter((k) => k in all).map((k) => [k, all[k]]));
}

const MENU_ID = "mobile-menu";
const logo = logoSetFrom(site.logos, "/brand/", site.logo);

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta" });
  // Canonical + hreflang are set per page (pageAlternates), never inherited from here.
  return {
    metadataBase: new URL(siteUrl()),
    title: { default: site.name, template: `%s | ${site.name}` },
    description: t("description", { store: site.name }),
    // icon.tsx (48 px PNG, also /favicon.ico) and apple-icon.tsx in this folder are generated from
    // favicon.svg at build. Listed explicitly: a config `icons` replaces the file-based links.
    icons: {
      icon: [
        { url: `/brand/${site.logos.favicon}`, type: "image/svg+xml" },
        { url: "/favicon.ico", sizes: "48x48", type: "image/png" },
      ],
      apple: { url: "/apple-icon", sizes: "180x180", type: "image/png" },
    },
  };
}

async function loadCategories() {
  try {
    return await listCategories();
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) throw err;
    // Backend down: render per request instead of caching a shell without categories.
    await connection();
    console.error(err);
    return [];
  }
}

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = (await params) as { locale: Locale };
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const [t, tHeader, tFooter, tDays, tConsent, messages, categories, settings, storefront] =
    await Promise.all([
      getTranslations({ locale, namespace: "common" }),
      getTranslations({ locale, namespace: "header" }),
      getTranslations({ locale, namespace: "footer" }),
      getTranslations({ locale, namespace: "days" }),
      getTranslations({ locale, namespace: "consent" }),
      getMessages({ locale }),
      loadCategories(),
      getBusinessSettings(),
      getStorefrontSettings(),
    ]);
  // GA4 id from admin Integrations (#549): no id = no banner and no tag.
  const ga4 = storefront?.analytics?.ga4_measurement_id ?? null;
  const theme = siteTheme(storefront?.theme);
  const tree = buildCategoryTree(categories, locale);
  const hotline = settings?.hotline;
  const switchProps = { locales: routing.locales, current: locale, label: t("language") };
  // Shopper dark mode (issue 360) sits beside the language switch, only when the shop allows it.
  // Otherwise the slot holds the language switch alone, exactly as before.
  const withDarkSwitch = (localeSwitch: ReactElement) =>
    theme.flags.shopper_dark_mode ? (
      <>
        <AppearanceSwitch label={tHeader("darkMode")} />
        {localeSwitch}
      </>
    ) : (
      localeSwitch
    );

  return (
    <html lang={locale} data-theme={theme.palette} {...appearanceProps(theme, site.appearance)}>
      {withTheme(
        theme,
        <body className="min-h-dvh pb-16 md:pb-0">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface-card focus:p-2 focus:text-fg-primary"
          >
            {t("skipToContent")}
          </a>
          {/* Only the strings client components need are sent to the browser (error boundary, the
              header's cart count). */}
          <NextIntlClientProvider
            messages={{
              error: messages.error,
              notFound: messages.notFound,
              // The one cart drawer (CartDrawerHost) is in this layout: only the keys it reads.
              cart: pickMessages(messages.cart, CART_DRAWER_KEYS),
              header: {
                cartCountOne: messages.header.cartCountOne,
                cartCountMany: messages.header.cartCountMany,
                cartItemsOne: messages.header.cartItemsOne,
                cartItemsMany: messages.header.cartItemsMany,
              },
            }}
          >
            <ToastProvider regionLabel={t("notifications")} closeLabel={t("dismiss")}>
              <CartDrawerHost />
              <Header
                locale={locale}
                t={tHeader}
                name={site.name}
                logo={logo}
                categories={tree}
                hotline={hotline}
                tagline={ownL10n(settings?.tagline, locale)}
                builder={site.features.packageBuilder}
                menuDialogId={MENU_ID}
                localeSwitch={withDarkSwitch(<LocaleSwitch {...switchProps} />)}
              />
              {children}
              <Footer
                locale={locale}
                t={tFooter}
                days={tDays}
                name={site.name}
                logo={logo}
                categories={tree}
                settings={settings}
                installation={theme.flags.installation}
                year={new Date().getFullYear()}
                cookieSettings={ga4 ? tConsent("settings") : undefined}
                paymentMarks={storefront?.payment_marks}
                paymentGateway={storefront?.payment_gateway}
              />
              <MobileMenu
                id={MENU_ID}
                locale={locale}
                t={tHeader}
                categories={tree}
                languageLabel={t("language")}
                logo={logo}
                name={site.name}
                localeSwitch={withDarkSwitch(<LocaleSwitch {...switchProps} variant="pills" />)}
              />
              <BottomNav
                locale={locale}
                t={tHeader}
                homeLabel={t("home")}
                menuDialogId={MENU_ID}
                builder={site.features.packageBuilder}
              />
              <Consent
                measurementId={ga4}
                privacyHref={href(routes.privacy, locale)}
                labels={{
                  label: tConsent("label"),
                  text: tConsent("text"),
                  privacy: tConsent("privacy"),
                  accept: tConsent("accept"),
                  reject: tConsent("reject"),
                }}
              />
            </ToastProvider>
          </NextIntlClientProvider>
        </body>,
      )}
    </html>
  );
}
