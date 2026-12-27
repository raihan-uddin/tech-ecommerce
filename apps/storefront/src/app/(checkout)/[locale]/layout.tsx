import "../../globals.css";
import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { FontPreload } from "../../../lib/font-preload.tsx";
import { MetaPixel } from "../../../components/analytics/MetaPixel.tsx";
import { Consent, ConsentPrepaint } from "../../../components/consent/Consent.tsx";
import { appearanceProps, withTheme } from "../../../components/shell/ThemeCss.tsx";
import { routing } from "../../../i18n/routing.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { linkablePages } from "../../../lib/data/cms-pages.ts";
import {
  getBusinessSettings,
  getStorefrontSettings,
  pickL10n,
} from "../../../lib/data/settings.ts";
import { consentTextKeys, metaPixelId } from "../../../lib/meta-pixel.ts";
import { routes } from "../../../lib/routes.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { markVersion, publishedMark } from "../../../lib/theme-icons.ts";
import { currentTheme } from "../../../lib/theme-preview.ts";
import { siteIcons } from "../../../lib/web-manifest.ts";

// Checkout shell (#205; T-07 198:7688): each page's own CheckoutHeader (it names that page's
// step), then a slim footer. No menus, search or footer links: the logo is the only way out.
// A separate route group from the shop layout ([locale]/layout.tsx), so the shop header is not
// rendered at all here.

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(siteUrl()),
    robots: { index: false, follow: false },
    // The same icons as the shop: the published square mark (issue 1423), else the built-in ones.
    icons: siteIcons(site, markVersion(await publishedMark())),
    manifest: "/manifest.webmanifest",
  };
}

export default async function CheckoutLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = (await params) as { locale: Locale };
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const [t, tCommon, tConsent, messages, settings, storefront] = await Promise.all([
    getTranslations({ locale, namespace: "checkout" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "consent" }),
    getMessages({ locale }),
    getBusinessSettings(),
    getStorefrontSettings(),
  ]);
  // Same banner, GA4 and Meta Pixel gating as the shop layout (#549, issue 558).
  const ga4 = storefront?.analytics?.ga4_measurement_id ?? null;
  const pixel = metaPixelId(storefront?.analytics);
  const consentText = consentTextKeys(ga4, pixel);
  const theme = await currentTheme();
  const linkable = await linkablePages(locale);

  return (
    <html
      lang={locale}
      data-theme={theme.palette}
      {...appearanceProps(theme, site.appearance)}
      // ConsentPrepaint may add data-consent before hydration (issue 1098).
      suppressHydrationWarning
    >
      {withTheme(
        theme,
        <body className="flex min-h-dvh flex-col bg-surface-page">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface-card focus:p-2 focus:text-fg-primary"
          >
            {tCommon("skipToContent")}
          </a>
          <NextIntlClientProvider
            messages={{ checkout: messages.checkout, cart: messages.cart, error: messages.error }}
          >
            {/* First in the page (after the skip link), so the cookie banner paints with the first frame
                instead of after the page content (issue 1098). Same banner and GA4 gating as the shop
                (#549); fixed to the bottom of the screen, above the pay bar on phones. */}
            <FontPreload locale={locale} />
            <ConsentPrepaint />
            <Consent
              measurementId={ga4}
              marketing={!!pixel}
              privacyHref={linkable("privacy") ? href(routes.privacy, locale) : undefined}
              labels={{
                label: tConsent("label"),
                text: tConsent(consentText.text),
                textShort: tConsent(consentText.textShort),
                privacy: tConsent("privacy"),
                accept: tConsent("accept"),
                reject: tConsent("reject"),
              }}
            />
            {pixel ? (
              <MetaPixel
                pixelId={pixel}
                serverEvents={storefront?.analytics?.meta_server_events === true}
              />
            ) : null}
            {children}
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
