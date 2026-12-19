import "../globals.css";
import { formatNumber, logoSetFrom, ToastProvider } from "@technova/ui";
import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactElement } from "react";
import { CartDrawerHost } from "../../components/cart/CartDrawer.tsx";
import { FontPreload } from "../../lib/font-preload.tsx";
import { Consent, ConsentPrepaint } from "../../components/consent/Consent.tsx";
import { AppearanceSwitch } from "../../components/shell/AppearanceSwitch.tsx";
import { Footer } from "../../components/shell/Footer.tsx";
import { Header } from "../../components/shell/Header.tsx";
import { LocaleSwitch } from "../../components/shell/LocaleSwitch.tsx";
import { BottomNav, MobileMenu } from "../../components/shell/MobileNav.tsx";
import { appearanceProps, withTheme } from "../../components/shell/ThemeCss.tsx";
import { routing } from "../../i18n/routing.ts";
import { buildCategoryTree, href } from "../../lib/catalog/categories.ts";
import { buildMegaMenus, type MegaMenuLink } from "../../lib/catalog/mega-menu.ts";
import { hasContentPage, type ContentSlug } from "../../lib/content.ts";
import { listCategories } from "../../lib/data/categories.ts";
import { hasPublishedGuides } from "../../lib/data/cms.ts";
import { cmsNavigation } from "../../lib/data/cms-menus.ts";
import { listBrands } from "../../lib/data/facets.ts";
import { catalogProducts } from "../../lib/data/catalog-memory.ts";
import { getFilterPages } from "../../lib/data/filter-pages.ts";
import { getCachedRedirectRules } from "../../lib/data/redirects.ts";
import {
  addressLine,
  getBusinessSettings,
  getStorefrontSettings,
  ownL10n,
} from "../../lib/data/settings.ts";
import { getSaleBar, offersLive } from "../../lib/data/offers.ts";
import { routes } from "../../lib/routes.ts";
import { MedusaUnavailableError } from "../../lib/data/store.ts";
import { serverEnv } from "../../lib/env.ts";
import { showroomFromSettings } from "../../lib/showrooms.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { prerenderLocales } from "../../lib/static-params.ts";
import { themeLogoSets } from "../../lib/theme.ts";
import { markVersion, publishedMark } from "../../lib/theme-icons.ts";
import { siteIcons } from "../../lib/web-manifest.ts";
import { currentTheme, themePreview } from "../../lib/theme-preview.ts";
import { PreviewBar } from "../../components/shell/PreviewBar.tsx";
import { verificationMeta } from "../../lib/verification.ts";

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
  "freeDeliveryProgress",
  "freeDeliveryRemaining",
  "freeDeliveryUnlocked",
  "increase",
  "metreUnit",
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
  return prerenderLocales(routing.locales, serverEnv().MEDUSA_PUBLISHABLE_KEY);
}

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta" });
  // Search Console / Bing verification tags from admin (issue 526), production domain only.
  const storefront = await getStorefrontSettings();
  const verification = verificationMeta(storefront?.seo_verification, siteUrl(), site.domains);
  // Canonical + hreflang are set per page (pageAlternates), never inherited from here.
  return {
    ...(verification ? { verification } : {}),
    metadataBase: new URL(siteUrl()),
    title: { default: site.name, template: `%s | ${site.name}` },
    description: t("description", { store: site.name }),
    // icon.tsx (48 px PNG, also /favicon.ico) and apple-icon.tsx in this folder are generated from
    // the published square mark (issue 1423), else favicon.svg. Listed explicitly: a config
    // `icons` replaces the file-based links. Never the preview draft's mark.
    icons: siteIcons(site, markVersion(await publishedMark())),
    // app/manifest.webmanifest/route.ts (a route handler, so it is not linked by itself).
    manifest: "/manifest.webmanifest",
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

/**
 * Cached redirect rules for the mega menu. A failure renders per request, like categories,
 * instead of caching a menu that still points at a renamed landing's old path.
 */
async function loadRedirectRules() {
  try {
    return await getCachedRedirectRules();
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) throw err;
    await connection();
    console.error(err);
    return new Map<string, string>();
  }
}

/** The filter landing pages the mega menu's brand links may point at; same failure rule. */
async function loadFilterPages() {
  try {
    return await getFilterPages();
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) throw err;
    await connection();
    console.error(err);
    return [];
  }
}

/** Catalogue counts and brands for the desktop mega menu; failures never break the shell. */
async function loadMenuCatalog() {
  try {
    // In memory, refreshed off-request (issue 1455).
    const [products, brands] = await Promise.all([catalogProducts(), listBrands()]);
    return { products, brands };
  } catch (err) {
    if (err instanceof MedusaUnavailableError) await connection();
    console.error("mega menu catalogue load failed", err);
    return { products: [], brands: [] };
  }
}

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = (await params) as { locale: Locale };
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const [
    t,
    tHeader,
    tFooter,
    tDays,
    tConsent,
    messages,
    categories,
    menuCatalog,
    settings,
    storefront,
    redirects,
    filterPages,
    showGuides,
  ] = await Promise.all([
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "header" }),
    getTranslations({ locale, namespace: "footer" }),
    getTranslations({ locale, namespace: "daysShort" }),
    getTranslations({ locale, namespace: "consent" }),
    getMessages({ locale }),
    loadCategories(),
    loadMenuCatalog(),
    getBusinessSettings(),
    getStorefrontSettings(),
    loadRedirectRules(),
    loadFilterPages(),
    hasPublishedGuides(locale),
  ]);
  // The header's "Offers & Deals" link, only while something runs there (issue 243).
  const offers = await offersLive(storefront?.campaign_pages);
  // GA4 id from admin Integrations (#549): no id = no banner and no tag.
  const ga4 = storefront?.analytics?.ga4_measurement_id ?? null;
  // The published theme, or an admin's draft while previewing it (issue 358).
  const [theme, preview] = await Promise.all([currentTheme(), themePreview()]);
  // Uploaded logos (issue 357) replace the built-in ones slot by slot.
  const logos = themeLogoSets(theme, logo);
  const tree = buildCategoryTree(categories, locale);
  const helpCandidates: [ContentSlug, string, string][] = [
    ["how-to-buy", routes.howToBuy, tHeader("megaHowToBuy")],
    ["warranty", routes.warranty, tHeader("megaWarranty")],
    ["delivery", routes.delivery, tHeader("megaDelivery")],
    ["contact", routes.contact, tHeader("megaContact")],
  ];
  const helpLinks: MegaMenuLink[] = [
    ...helpCandidates
      .filter(([slug]) => hasContentPage(slug, locale))
      .map(([, path, label]) => ({ label, href: href(path, locale) })),
    ...(theme.flags.package_builder
      ? [{ label: tHeader("builder"), href: href(routes.builder, locale) }]
      : []),
  ];
  const megaMenus = buildMegaMenus({
    categories,
    tree,
    products: menuCatalog.products,
    brands: menuCatalog.brands,
    filterPages,
    redirects,
    menuPromos: site.menuPromos,
    helpLinks,
    locale,
    labels: {
      categories: tHeader("megaCategories"),
      moreCategories: tHeader("megaMoreCategories"),
      topBrands: tHeader("megaBrands"),
      browse: tHeader("megaBrowse"),
      inStock: tHeader("megaInStock"),
      newest: tHeader("megaNewest"),
      priceLow: tHeader("megaPriceLow"),
      priceHigh: tHeader("megaPriceHigh"),
      help: tHeader("megaHelp"),
      summaryFull: (count, brands) =>
        tHeader("megaSummaryFull", {
          count: formatNumber(count),
          brands: formatNumber(brands),
        }),
      summaryCount: (count, category) =>
        tHeader("megaSummaryCount", { count: formatNumber(count), category }),
      summarySubs: (count) => tHeader("megaSummarySubs", { count: formatNumber(count) }),
    },
  });
  const outlet = settings ? showroomFromSettings(settings, "en") : undefined;
  // A published CMS menu replaces the generated bar and footer columns (issue 533).
  const cmsNav = await cmsNavigation({
    locale,
    categories: tree,
    brandHandles: menuCatalog.brands.map((brand) => brand.handle),
    storeSlugs: outlet ? [outlet.slug] : [],
  });
  const navCategories = cmsNav?.nav?.categories ?? tree;
  const navMenus = cmsNav?.nav?.megaMenus ?? megaMenus;
  const hotline = settings?.hotline;
  // Deals-first home layout (issue 362, Figma 140:4610): the sale bar above the header, on every
  // page while the shop has that layout and an offer runs. Imported only then.
  let saleBar: ReactElement | null = null;
  if (theme.homeLayout === "c") {
    const offer = await getSaleBar(storefront?.campaign_pages);
    if (offer) {
      const { SaleBar } = await import("../../components/shell/SaleBar.tsx");
      saleBar = (
        <SaleBar
          offer={offer}
          locale={locale}
          labels={{
            region: tHeader("saleRegion"),
            flash: tHeader("saleFlash"),
            endsIn: tHeader("saleEndsIn"),
            clock: tHeader.raw("saleClock") as string,
            endsAt: (date) => tHeader("saleEndsAt", { date }),
            code: (code, off) => tHeader("saleCode", { code, off }),
            offAmount: (amount) => tHeader("saleOffAmount", { amount }),
            offPercent: (n) => tHeader("saleOffPercent", { n }),
          }}
        />
      );
    }
  }
  // No language switch while the Bangla site is off (issue 1435): one locale renders nothing.
  const shownLocales = theme.flags.bangla_site ? routing.locales : [routing.defaultLocale];
  const switchProps = { locales: shownLocales, current: locale, label: t("language") };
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
  // The phone menu's language row only when it has a switch in it.
  const menuSwitch =
    shownLocales.length > 1 || theme.flags.shopper_dark_mode
      ? withDarkSwitch(<LocaleSwitch {...switchProps} variant="pills" />)
      : null;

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
        <body className="min-h-dvh pb-16 md:pb-0">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface-card focus:p-2 focus:text-fg-primary"
          >
            {t("skipToContent")}
          </a>
          {preview.active && (
            <PreviewBar
              text={t(preview.theme ? "previewBar" : "previewBarEmpty")}
              exitLabel={t("previewExit")}
            />
          )}
          {/* Only the strings client components need are sent to the browser (error boundary, the
              header's cart, wishlist and compare counts). */}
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
                wishlist: messages.header.wishlist,
                wishlistCountOne: messages.header.wishlistCountOne,
                wishlistCountMany: messages.header.wishlistCountMany,
                compare: messages.header.compare,
                compareCountOne: messages.header.compareCountOne,
                compareCountMany: messages.header.compareCountMany,
              },
            }}
          >
            <ToastProvider regionLabel={t("notifications")} closeLabel={t("dismiss")}>
              {/* First in the page (after the skip link), so the cookie banner paints with the first frame
                  instead of after the page content (issue 1098). It is fixed to the bottom of the screen. */}
              <FontPreload locale={locale} />
              <ConsentPrepaint />
              <Consent
                measurementId={ga4}
                privacyHref={href(routes.privacy, locale)}
                labels={{
                  label: tConsent("label"),
                  text: tConsent("text"),
                  textShort: tConsent("textShort"),
                  privacy: tConsent("privacy"),
                  accept: tConsent("accept"),
                  reject: tConsent("reject"),
                }}
              />
              <CartDrawerHost freeOver={storefront?.delivery?.free_over ?? null} />
              {saleBar}
              <Header
                locale={locale}
                t={tHeader}
                name={site.name}
                logo={logos.shell}
                categories={navCategories}
                megaMenus={navMenus}
                hotline={hotline}
                tagline={ownL10n(settings?.tagline, locale)}
                stores={!!settings && !!addressLine(settings, locale)}
                offers={offers}
                builder={theme.flags.package_builder}
                wishlist={theme.flags.wishlist}
                compare={theme.flags.compare}
                variant={theme.header}
                menuDialogId={MENU_ID}
                localeSwitch={withDarkSwitch(<LocaleSwitch {...switchProps} />)}
              />
              {children}
              <Footer
                locale={locale}
                t={tFooter}
                days={tDays}
                name={site.name}
                logo={logos.footer}
                categories={tree}
                settings={settings}
                installation={theme.flags.installation}
                year={new Date().getFullYear()}
                cookieSettings={ga4 ? tConsent("settings") : undefined}
                paymentMarks={storefront?.payment_marks}
                paymentGateway={storefront?.payment_gateway}
                guides={showGuides}
                showroomPay={theme.flags.store_pickup}
                columns={cmsNav?.footer ?? undefined}
              />
              <MobileMenu
                id={MENU_ID}
                locale={locale}
                t={tHeader}
                categories={navCategories}
                languageLabel={t("language")}
                logo={logos.shell}
                name={site.name}
                localeSwitch={menuSwitch}
                offers={offers}
              />
              <BottomNav
                locale={locale}
                t={tHeader}
                homeLabel={t("home")}
                menuDialogId={MENU_ID}
                builder={theme.flags.package_builder}
              />
            </ToastProvider>
          </NextIntlClientProvider>
        </body>,
      )}
    </html>
  );
}
