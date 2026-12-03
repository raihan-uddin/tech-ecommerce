import "../globals.css";
import "client-theme.css";
import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { routing } from "../../i18n/routing.ts";
import { site, siteUrl } from "../../lib/site.ts";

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
  };
}

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "common" });
  const messages = await getMessages({ locale });

  return (
    <html lang={locale} data-theme={site.theme} data-appearance={site.appearance}>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:bg-surface-card focus:p-2 focus:text-fg-primary"
        >
          {t("skipToContent")}
        </a>
        {/* Only the strings client components need are sent to the browser (error boundary). */}
        <NextIntlClientProvider messages={{ error: messages.error }}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
