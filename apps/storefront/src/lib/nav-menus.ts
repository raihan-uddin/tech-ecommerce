import "server-only";
import { formatNumber } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { connection } from "next/server";
import { buildCategoryTree, href, type CategoryRecord } from "./catalog/categories.ts";
import { buildMegaMenus, type MegaMenuLink } from "./catalog/mega-menu.ts";
import { hasContentPage, type ContentSlug } from "./content.ts";
import { catalogProducts, memoryProductsWithin } from "./data/catalog-memory.ts";
import { listCategories } from "./data/categories.ts";
import { cmsNavigation } from "./data/cms-menus.ts";
import { unpublishedPages } from "./data/cms-pages.ts";
import { listBrands } from "./data/facets.ts";
import { getFilterPages } from "./data/filter-pages.ts";
import { getCachedRedirectRules } from "./data/redirects.ts";
import type { BusinessSettings } from "./data/settings.ts";
import { MedusaUnavailableError } from "./data/store.ts";
import { routes } from "./routes.ts";
import { showroomFromSettings } from "./showrooms.ts";
import { site } from "./site.ts";
import type { SiteTheme } from "./theme.ts";
import { listedProducts } from "./catalog/listing.ts";
import { getOutOfStockMode } from "./data/settings.ts";

// The shell's category navigation: the bar, the mega menu panels and the CMS menu override
// (issues 878, 533). Shared by the [locale] layout and the mega menu columns route, which serves
// the panels' long lists on demand instead of every page carrying them (issue 1455).

export async function loadCategories() {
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
export async function loadRedirectRules() {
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
export async function loadFilterPages() {
  try {
    return await getFilterPages();
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) throw err;
    await connection();
    console.error(err);
    return [];
  }
}

/** How long a per-request render waits for the catalogue list before going without it (issue 1482). */
const MENU_CATALOG_WAIT_MS = 500;

/**
 * Whether this render is per request (a 404, a listing with a query), not an ISR render whose
 * output is cached. Next has no public API for it; its own request store says so.
 */
function perRequestRender(): boolean {
  return workUnitAsyncStorage.getStore()?.type === "request";
}

/** Catalogue counts and brands for the desktop mega menu; failures never break the shell. */
export async function loadMenuCatalog() {
  try {
    // In memory, refreshed off-request (issue 1455). Right after a start the first load can take
    // 20 s or more on a cold backend; a per-request render (every unknown path's 404) does not
    // wait for it and shows the menu without counts (issue 1482). A cached render still waits, so
    // no ISR entry keeps the bare menu.
    const [products, brands, mode] = await Promise.all([
      perRequestRender()
        ? memoryProductsWithin(MENU_CATALOG_WAIT_MS).then((list) => list ?? [])
        : catalogProducts(),
      listBrands(),
      getOutOfStockMode(),
    ]);
    // With `hide` (issue 817) the counts and links are those of the listings they open.
    return { products: listedProducts(products, mode), brands, hideSoldOut: mode === "hide" };
  } catch (err) {
    if (err instanceof MedusaUnavailableError) await connection();
    console.error("mega menu catalogue load failed", err);
    return { products: [], brands: [], hideSoldOut: false };
  }
}

/** The category tree, the bar's categories and mega menus (a published CMS menu wins) and the CMS footer. */
export async function buildNavMenus(input: {
  locale: Locale;
  categories: CategoryRecord[];
  menuCatalog: Awaited<ReturnType<typeof loadMenuCatalog>>;
  redirects: Awaited<ReturnType<typeof loadRedirectRules>>;
  filterPages: Awaited<ReturnType<typeof loadFilterPages>>;
  settings: BusinessSettings | null;
  theme: SiteTheme;
}) {
  const { locale, categories, menuCatalog, settings, theme } = input;
  const [tHeader, hiddenPages] = await Promise.all([
    getTranslations({ locale, namespace: "header" }),
    unpublishedPages(),
  ]);
  const tree = buildCategoryTree(categories, locale);
  const helpCandidates: [ContentSlug, string, string][] = [
    ["how-to-buy", routes.howToBuy, tHeader("megaHowToBuy")],
    ["warranty", routes.warranty, tHeader("megaWarranty")],
    ["delivery", routes.delivery, tHeader("megaDelivery")],
    ["contact", routes.contact, tHeader("megaContact")],
  ];
  const helpLinks: MegaMenuLink[] = [
    ...helpCandidates
      .filter(([slug]) => hasContentPage(slug, locale) && !hiddenPages.includes(slug))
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
    hideEmpty: menuCatalog.hideSoldOut,
    filterPages: input.filterPages,
    redirects: input.redirects,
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
  return {
    tree,
    navCategories: cmsNav?.nav?.categories ?? tree,
    navMenus: cmsNav?.nav?.megaMenus ?? megaMenus,
    footerColumns: cmsNav?.footer ?? undefined,
    /** For the header's and footer's own links to info pages (issue 1893). */
    hiddenPages,
  };
}
