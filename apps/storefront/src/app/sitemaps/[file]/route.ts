import { routing } from "../../../i18n/routing.ts";
import { buildCategoryTree, categoriesWithProducts } from "../../../lib/catalog/categories.ts";
import type { FilterPage } from "../../../lib/catalog/filter-pages.ts";
import { contentPaths, getContentDoc, type ContentSlug } from "../../../lib/content.ts";
import { sitemapContentDocs } from "../../../lib/data/cms-pages.ts";
import { CmsUnreadable } from "../../../lib/data/cms-read.ts";
import { listCategories } from "../../../lib/data/categories.ts";
import { getCategoryMeta, readBrands } from "../../../lib/data/facets.ts";
import { liveCampaigns } from "../../../lib/catalog/campaigns.ts";
import { getCampaigns } from "../../../lib/data/campaigns.ts";
import { getFlashDeal } from "../../../lib/data/flash-deal.ts";
import { getCoupons } from "../../../lib/data/offers.ts";
import { listPricedCategoryIds, listProductsForSitemap } from "../../../lib/data/products.ts";
import { getFilterPages } from "../../../lib/data/filter-pages.ts";
import { getComparisons } from "../../../lib/data/comparisons.ts";
import { getCachedRedirectRules } from "../../../lib/data/redirects.ts";
import { readBusinessSettings, readPublishedTheme } from "../../../lib/data/settings.ts";
import type { RedirectRules } from "../../../lib/redirects.ts";
import { guideSitemapEntries } from "../../../lib/cms/sitemap-entries.ts";
import { guideCatalogue } from "../../../lib/data/cms.ts";
import { siteUrl } from "../../../lib/site.ts";
import { showroomFromSettings } from "../../../lib/showrooms.ts";
import { builderOn } from "../../../lib/builder/server.ts";
import { shownLocales } from "../../../lib/bangla-site.ts";
import type { Locale } from "next-intl";
import {
  brandLastmod,
  brandUrls,
  builderUrls,
  campaignUrls,
  categoryUrls,
  comparisonUrls,
  dealsUrls,
  filterPageUrls,
  offersUrls,
  pageUrls,
  priceListUrls,
  productUrls,
  SITEMAPS,
  sitemapUrlsForLocale,
  storeUrls,
  urlsetXml,
  type SitemapName,
  type ContentEntry,
  type SitemapUrl,
} from "../../../lib/sitemap.ts";
import { isMedusaUnavailable } from "../../../lib/unavailable.ts";

// Child sitemaps /sitemaps/{pages,categories,brands,price-lists,products,bn}.xml (technical-seo-spec §6,
// issue 852): EN sitemaps list EN URLs with hreflang alternates; bn.xml lists indexable /bn URLs
// only. Built from cached Store API data (tag `listing`), so catalogue changes refresh them too.

// Per request, whatever the build had: release images are built without a backend and already ran
// this way. A build with one stored the sitemap, and a stored route can only answer 500 while the
// backend is away, not the 503 below. The reads stay cached (data/products.ts).
export const dynamic = "force-dynamic";

async function infoEntries(locales: readonly Locale[]): Promise<ContentEntry[]> {
  const entries: ContentEntry[] = [];
  for (const slug of Object.keys(contentPaths) as ContentSlug[]) {
    const decided = await sitemapContentDocs(slug);
    // An unpublished CMS page 404s, so it leaves the sitemap. No CMS page, or one never
    // published, keeps the Markdown file.
    if (decided === "hide") continue;
    const docs: ContentEntry["docs"] =
      decided === "fallback"
        ? Object.fromEntries(locales.map((locale) => [locale, getContentDoc(slug, locale)]))
        : decided;
    entries.push({ path: contentPaths[slug], docs });
  }
  return entries;
}

async function allPageUrls(origin: string, locales: readonly Locale[]): Promise<SitemapUrl[]> {
  const content = await infoEntries(locales);
  // Showrooms join the pages sitemap only when an address is published. A down backend throws,
  // so GET answers 503 instead of caching a sitemap without the showroom.
  const settings = await readBusinessSettings();
  const slugs = Object.fromEntries(
    locales.map((locale) => [locale, showroomFromSettings(settings, locale)?.slug]),
  );
  // The deals page is listed only while a flash deal is live (issue 1073).
  // "X vs Y" pages (issue 194): only those whose two products are indexable.
  // The package builder hub only while the builder is on (issue 575).
  // Campaign pages while live and 30 days after; the offers hub while anything runs (a
  // campaign, the flash deal or a public coupon; 243, 244).
  const now = Date.now();
  const [deal, comparisons, products, builder, campaigns, coupons] = await Promise.all([
    getFlashDeal(),
    getComparisons(),
    listProductsForSitemap(),
    builderOn(),
    getCampaigns(),
    getCoupons(now),
  ]);
  return [
    ...pageUrls(origin, locales, content),
    ...storeUrls(slugs, origin, locales),
    ...dealsUrls(origin, locales, deal !== null),
    ...offersUrls(
      origin,
      locales,
      deal !== null || coupons.length > 0 || liveCampaigns(campaigns, now).length > 0,
    ),
    ...campaignUrls(campaigns, origin, locales, now),
    ...builderUrls(origin, locales, builder),
    ...comparisonUrls(comparisons, products, origin, locales),
    ...guideSitemapEntries(await guideCatalogue(), origin, locales),
  ];
}

function allCategoryUrls(
  origin: string,
  categories: Awaited<ReturnType<typeof listCategories>>,
  products: Awaited<ReturnType<typeof listProductsForSitemap>>,
  redirects: RedirectRules,
  filterPages: readonly FilterPage[],
  locales: readonly Locale[],
): SitemapUrl[] {
  const updated = new Map(categories.map((c) => [c.id, c.updated_at ?? undefined]));
  const lastmod = (id: string) => {
    const v = updated.get(id);
    return v ? new Date(v).toISOString() : undefined;
  };
  const withProducts = categoriesWithProducts(
    categories,
    products.flatMap((p) => (p.categories ?? []).map((c) => c.id)),
  );
  const tree = buildCategoryTree(categories, "en");
  // Curated filter landing pages: listed while that brand, or that attribute value, has a
  // product in the category. An unpublished page is left out by filterPageUrls. An attribute
  // page's answer comes with the list (`has_products`): the walk carries no spec values, which
  // would grow the cached catalogue with every product's specs (#859 review).
  const byBrand = new Map<string, Set<string>>();
  const hasProducts = (categoryId: string, slug: string, page?: FilterPage) => {
    if (page?.attribute) return page.hasProducts === true;
    if (!byBrand.has(slug)) {
      byBrand.set(
        slug,
        categoriesWithProducts(
          categories,
          products
            .filter((p) => p.brand?.handle === slug)
            .flatMap((p) => (p.categories ?? []).map((c) => c.id)),
        ),
      );
    }
    return byBrand.get(slug)!.has(categoryId);
  };
  return [
    ...categoryUrls(tree, origin, locales, withProducts, lastmod),
    // Cached rules (tag `redirects`), so a renamed landing is listed at its new path.
    // The no-store list would make this route dynamic.
    ...filterPageUrls(filterPages, tree, origin, locales, hasProducts, redirects),
  ];
}

async function allBrandUrls(
  origin: string,
  products: Awaited<ReturnType<typeof listProductsForSitemap>>,
  locales: readonly Locale[],
): Promise<SitemapUrl[]> {
  // Active brands with at least one product (an empty brand page is a 404).
  const used = new Set(products.map((p) => p.brand?.handle));
  const brands = (await readBrands()).filter((b) => used.has(b.handle));
  const changed = brandLastmod(products);
  return brandUrls(
    brands.map((b) => b.handle),
    origin,
    locales,
    (handle) => changed.get(handle),
  );
}

/** Categories whose price date is read at the same time. */
const PRICE_DATES_PARALLEL = 5;

/**
 * Price lists of the categories that have a priced product (the page's own 404 rule), each with
 * the date of its last price change: the one the page itself shows ("prices updated").
 */
async function allPriceListUrls(
  origin: string,
  categories: Awaited<ReturnType<typeof listCategories>>,
  locales: readonly Locale[],
): Promise<SitemapUrl[]> {
  const withPrices = categoriesWithProducts(categories, await listPricedCategoryIds());
  const handles = categories.filter((c) => withPrices.has(c.id)).map((c) => c.handle);
  const changed = new Map<string, string>();
  for (let i = 0; i < handles.length; i += PRICE_DATES_PARALLEL) {
    await Promise.all(
      handles.slice(i, i + PRICE_DATES_PARALLEL).map(async (handle) => {
        const at = Date.parse((await getCategoryMeta(handle)).pricesUpdatedAt ?? "");
        if (at) changed.set(handle, new Date(at).toISOString());
      }),
    );
  }
  return priceListUrls(buildCategoryTree(categories, "en"), origin, locales, withPrices, (handle) =>
    changed.get(handle),
  );
}

async function urls(name: SitemapName): Promise<SitemapUrl[]> {
  const origin = siteUrl();
  // Throws when the shop's switches (Bangla site, package builder) cannot be read: pages that are
  // off must not be listed, nor pages that are on left out.
  await readPublishedTheme();
  // English only (no hreflang, an empty bn.xml) while the Bangla site is off (issue 1435).
  const locales = await shownLocales(routing.locales);
  if (name === "pages") {
    return sitemapUrlsForLocale(await allPageUrls(origin, locales), origin, "en");
  }
  if (name === "bn") {
    if (!locales.includes("bn")) return [];
    const [pages, categories, products, redirects, filterPages] = await Promise.all([
      allPageUrls(origin, locales),
      listCategories(),
      listProductsForSitemap(),
      getCachedRedirectRules(),
      getFilterPages(),
    ]);
    const [brands, priceLists] = await Promise.all([
      allBrandUrls(origin, products, locales),
      allPriceListUrls(origin, categories, locales),
    ]);
    const allProducts = productUrls(
      products,
      origin,
      locales,
      new Set(categories.map((c) => c.handle)),
    );
    return sitemapUrlsForLocale(
      [
        ...pages,
        ...allCategoryUrls(origin, categories, products, redirects, filterPages, locales),
        ...brands,
        ...priceLists,
        ...allProducts,
      ],
      origin,
      "bn",
    );
  }
  if (name === "price-lists") {
    return sitemapUrlsForLocale(
      await allPriceListUrls(origin, await listCategories(), locales),
      origin,
      "en",
    );
  }
  const [categories, products] = await Promise.all([listCategories(), listProductsForSitemap()]);
  if (name === "categories") {
    const [redirects, filterPages] = await Promise.all([
      getCachedRedirectRules(),
      getFilterPages(),
    ]);
    return sitemapUrlsForLocale(
      allCategoryUrls(origin, categories, products, redirects, filterPages, locales),
      origin,
      "en",
    );
  }
  if (name === "brands") {
    return sitemapUrlsForLocale(await allBrandUrls(origin, products, locales), origin, "en");
  }
  return sitemapUrlsForLocale(
    productUrls(products, origin, locales, new Set(categories.map((c) => c.handle))),
    origin,
    "en",
  );
}

export async function GET(_request: Request, { params }: RouteContext<"/sitemaps/[file]">) {
  const { file } = await params;
  const name = SITEMAPS.find((sitemap) => file === `${sitemap}.xml`);
  if (!name) return new Response("Not found", { status: 404 });
  try {
    return new Response(urlsetXml(await urls(name)), {
      headers: { "content-type": "application/xml; charset=utf-8" },
    });
  } catch (err) {
    if (!(isMedusaUnavailable(err) || err instanceof CmsUnreadable)) throw err;
    // Backend down, or a CMS that cannot be read and was not read before (issue 1891): the pages
    // that staff unpublished are not known then. Never an empty sitemap; crawlers retry later.
    console.error(err);
    return new Response("Sitemap temporarily unavailable", {
      status: 503,
      headers: { "retry-after": "600", "cache-control": "no-store" },
    });
  }
}
