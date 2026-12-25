import { ListingBusy } from "../../../../components/category/LoadMore.tsx";
import { CompareTrayHost } from "../../../../components/compare/CompareTrayHost.tsx";
import { Breadcrumb, cx, formatNumber, Pagination } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import Image from "next/image";
import { notFound } from "next/navigation";
import { cache } from "react";
import { CategorySupplement } from "../../../../components/category/CategorySupplement.tsx";
import { ListingControls } from "../../../../components/category/ListingControls.tsx";
import { ProductGrid } from "../../../../components/ProductGrid.tsx";
import { NoPhoto } from "../../../../components/product/NoPhoto.tsx";
import { localeUrl } from "../../../../i18n/alternates.ts";
import { routing } from "../../../../i18n/routing.ts";
import {
  bestSellersSection,
  brandBadges,
  brandCategoryTiles,
  brandLogoSrc,
  brandPick,
  brandSeries,
  brandTopCategories,
  type BrandHubProduct,
} from "../../../../lib/catalog/brand-hub.ts";
import { categoryBottom, categoryFaqs } from "../../../../lib/catalog/category-bottom.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import {
  listingQuery,
  listingSeo,
  pagedSeo,
  parseListing,
  type ListingState,
} from "../../../../lib/catalog/listing.ts";
import { toCardProduct } from "../../../../lib/catalog/products.ts";
import { getBrandBestSellers } from "../../../../lib/data/brand-best-sellers.ts";
import { listCategories } from "../../../../lib/data/categories.ts";
import { readBrands } from "../../../../lib/data/facets.ts";
import { catalogProducts } from "../../../../lib/data/catalog-memory.ts";
import { getFilterPages } from "../../../../lib/data/filter-pages.ts";
import { getCardProductsByHandles } from "../../../../lib/data/products.ts";
import { getCachedRedirectRules } from "../../../../lib/data/redirects.ts";
import { isCleanQuery } from "../../../../lib/query-route.ts";
import { brandPath, brandsPath } from "../../../../lib/routes.ts";
import { listBrand } from "../../../../lib/search.ts";
import type { SitemapProduct } from "../../../../lib/sitemap.ts";
import { seoOverrides, socialMetadata } from "../../../../lib/seo-metadata.ts";
import { fitDescription, fitTitle } from "../../../../lib/seo-fit.ts";
import { seoTemplates } from "../../../../lib/seo-templates.ts";
import { site, siteUrl } from "../../../../lib/site.ts";
import { breadcrumbListJsonLd, itemListJsonLd } from "../../../../lib/structured-data.ts";
import { siteAlternates } from "../../../../lib/bangla-site.ts";

// Brand hub /brand/{handle} (T-08 198:8135, M27 137:1662, T47 171:4732). Dark hero with the
// "Genuine" and "Official partner" badges when staff ticked them, category photo tiles for the
// brand's curated landing pages, the series chips staff entered, the best-sellers (units delivered
// in the last 30 days, or the staff pick; issue 165), the product grid, then the brand's own
// "why buy" block and FAQ when staff wrote them (issue 164, brand `content`). Warranty and survey
// stats are not shown: there is no data for them (lib/catalog/brand-hub.ts). The grid keeps sort,
// in-stock and paging so a brand with more products than the five cards in the frame can still
// be browsed.

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

type Props = PageProps<"/[locale]/brand/[handle]">;

function hubProduct(p: SitemapProduct): BrandHubProduct {
  return {
    brandHandle: p.brand?.handle,
    thumbnail: p.thumbnail,
    needsPhoto: p.metadata?.needs_photo === true,
    categoryIds: (p.categories ?? []).map((c) => c.id),
  };
}

// One load per request, shared by generateMetadata and the page (as on the category page).
const loadBrand = cache(async (locale: Locale, key: string) => {
  const [handle, query] = JSON.parse(key) as [string, Awaited<Props["searchParams"]>];
  const state = parseListing(query);
  const brand = (await readBrands()).find((b) => b.handle === handle);
  if (!state || !brand) notFound();
  const listing = await listBrand(handle, state, isCleanQuery(query));
  // No products at all: no page. "In stock only" with none in stock keeps the page.
  if (state.page > listing.totalPages || (listing.total === 0 && !state.inStock)) notFound();
  return { locale, state, brand, listing, path: brandPath(handle) };
});

async function load(params: Props["params"], searchParams: Props["searchParams"]) {
  const [{ locale, handle }, query] = await Promise.all([params, searchParams]);
  return loadBrand(locale as Locale, JSON.stringify([handle, query]));
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, state, brand, listing, path } = await load(params, searchParams);
  const [t, tCategory, categories, catalogue] = await Promise.all([
    getTranslations({ locale, namespace: "brand" }),
    getTranslations({ locale, namespace: "category" }),
    listCategories(),
    catalogProducts(),
  ]);
  const seo = listingSeo(state);
  // The brand's own search title and description (issue 164), per language, win.
  const overrides = seoOverrides(brand.content, locale, { localizeText: true });
  // Own SEO text ?? the shop's template (issue 514) ?? the built-in text.
  const template = await seoTemplates("brand", locale);
  const ownTitle = overrides.title ?? template("title", { brand: brand.name });
  // The built-in text gives up its less important parts until it fits (issue 1645).
  const tMeta = await getTranslations({ locale, namespace: "meta" });
  // Otherwise only what the catalogue shows: the brand, its product count and the categories they are in.
  const top = brandTopCategories({
    brand: brand.handle,
    categories,
    locale,
    products: catalogue.map(hubProduct),
  });
  const categoriesText = new Intl.ListFormat(locale, { type: "conjunction" }).format(top);
  const counted = {
    brand: brand.name,
    store: site.name,
    count: listing.total,
    n: formatNumber(listing.total),
  };
  const ownDescription =
    overrides.description ??
    template("description", {
      brand: brand.name,
      store: site.name,
      count: formatNumber(listing.total),
      categories: categoriesText,
    });
  // Page 2+ get their own title and description (issue 547).
  const { titles, descriptions } = pagedSeo(
    {
      titles: ownTitle
        ? [ownTitle]
        : [
            t("title", { brand: brand.name }),
            tMeta("titleShort", { name: brand.name }),
            brand.name,
          ],
      descriptions: ownDescription
        ? [ownDescription]
        : top.length
          ? [
              t("metaDescriptionCategories", { ...counted, categories: categoriesText }),
              t("metaDescription", counted),
            ]
          : [t("metaDescription", counted)],
    },
    state.page,
    tCategory("page"),
  );
  const { text: title, title: titleTag } = fitTitle(titles, site.name);
  const description = fitDescription(descriptions);
  const origin = siteUrl();
  const canonicalUrl =
    localeUrl(path, locale, origin) + (seo.canonicalQuery ? `?${seo.canonicalQuery}` : "");
  return {
    title: titleTag,
    description,
    // No hreflang set on a noindex page.
    alternates: await siteAlternates(
      path,
      locale,
      origin,
      seo.noindex ? [] : routing.locales,
      seo.canonicalQuery,
    ),
    ...socialMetadata({
      title,
      description,
      url: canonicalUrl,
      image: overrides.ogImage,
      siteName: site.name,
      locale,
    }),
    ...(seo.noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

function jsonLd(data: unknown) {
  return (
    <script
      type="application/ld+json"
      // JSON.stringify output with "<" escaped cannot close the script element.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export default async function BrandPage({ params, searchParams }: Props) {
  const { locale, state, brand, listing, path } = await load(params, searchParams);
  setRequestLocale(locale);
  const [t, tCategory, tCommon, tProduct, categories, catalogue, rules, filterPages] =
    await Promise.all([
      getTranslations({ locale, namespace: "brand" }),
      getTranslations({ locale, namespace: "category" }),
      getTranslations({ locale, namespace: "common" }),
      getTranslations({ locale, namespace: "product" }),
      listCategories(),
      catalogProducts(),
      getCachedRedirectRules(),
      getFilterPages(),
    ]);
  const origin = siteUrl();
  const basePath = href(path, locale);
  const title = t("title", { brand: brand.name });
  const ownIntro = brand.description?.[locale]?.trim();
  // English copy stands in only when this locale has none (the page did this already).
  const intro = ownIntro || (locale === "bn" ? brand.description?.en?.trim() : "") || "";
  const tiles = brandCategoryTiles({
    brand: brand.handle,
    categories,
    locale,
    products: catalogue.map(hubProduct),
    filterPages,
    redirects: rules,
  });
  const logo = brandLogoSrc(brand.logo_url, site.domains);
  // The brand's own block and questions under the products (issue 164), as on a category page.
  const bottom = categoryBottom(brand.content, locale);
  const faqs = categoryFaqs(brand.content, locale);
  // Issue 165: badges, series chips and best-sellers only from what staff set or real sales.
  const badges = brandBadges(brand.content);
  const series = brandSeries(brand.content, locale);
  const ranked = await getBrandBestSellers(brand.handle);
  const pick = brandPick(
    brand.content,
    new Set(catalogue.filter((p) => p.brand?.handle === brand.handle).map((p) => p.handle)),
  );
  const cards = new Map(
    (await getCardProductsByHandles([...new Set([...ranked, ...pick])]))
      .map(toCardProduct)
      .map((c) => [c.path, c] as const),
  );
  const cardsOf = (handles: string[]) => handles.flatMap((h) => cards.get(`/${h}`) ?? []);
  const best = bestSellersSection(cardsOf(ranked), cardsOf(pick));
  const sortLabels: Record<ListingState["sort"], string> = {
    recommended: tCategory("sortRecommended"),
    price_asc: tCategory("sortPriceAsc"),
    price_desc: tCategory("sortPriceDesc"),
    newest: tCategory("sortNewest"),
  };
  const to = listing.from + listing.items.length - 1;
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("brands"), path: brandsPath },
    { name: brand.name, path },
  ];

  const itemList = itemListJsonLd(listing.items, listing.from, listing.total, locale, origin);
  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5 md:gap-8">
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, origin))}
      {itemList ? jsonLd(itemList) : null}

      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: href("/", locale) },
          { label: t("brands"), href: href(brandsPath, locale) },
          { label: brand.name },
        ]}
      />

      <header className="flex flex-col gap-6 rounded-hero bg-surface-hero p-5 text-fg-inverse md:flex-row md:items-center md:justify-between md:p-12">
        <div className="flex min-w-0 flex-col gap-4">
          {badges.genuine || badges.officialPartner ? (
            <ul className="flex flex-wrap gap-2" data-testid="brand-badges">
              {badges.genuine ? (
                <li className="rounded-full bg-surface-card px-3 py-1.5 text-caption font-semibold text-fg-primary">
                  <span aria-hidden="true">✓ </span>
                  {t("badgeGenuine", { brand: brand.name })}
                </li>
              ) : null}
              {badges.officialPartner ? (
                <li className="rounded-full bg-surface-card px-3 py-1.5 text-caption font-semibold text-fg-primary">
                  <span aria-hidden="true">✓ </span>
                  {t("badgePartner", { brand: brand.name })}
                </li>
              ) : null}
            </ul>
          ) : null}
          <h1 className="text-hero-sm md:text-hero">{title}</h1>
          {intro ? <p className="max-w-xl text-body-lg text-fg-inverse-muted">{intro}</p> : null}
          <dl className="flex flex-wrap gap-x-8 gap-y-3">
            <div>
              <dt className="text-h2">{formatNumber(listing.total)}</dt>
              <dd className="text-caption text-fg-inverse-muted">
                {t(listing.total === 1 ? "productsLabelOne" : "productsLabel")}
              </dd>
            </div>
            {tiles.length ? (
              <div>
                <dt className="text-h2">{formatNumber(tiles.length)}</dt>
                <dd className="text-caption text-fg-inverse-muted">
                  {t(tiles.length === 1 ? "categoriesLabelOne" : "categoriesLabel")}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
        {/* M27 has no logo tile; the desktop hero does (198:8163). */}
        <div className="hidden h-40 w-64 shrink-0 items-center justify-center rounded-2xl bg-surface-card p-4 md:flex">
          {logo ? (
            <img
              src={logo}
              alt={t("logo", { brand: brand.name })}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="text-center text-h1 break-words text-fg-primary">{brand.name}</span>
          )}
        </div>
      </header>

      {tiles.length ? (
        <nav aria-labelledby="brand-categories" className="flex flex-col gap-4">
          <h2 id="brand-categories" className="text-h2 text-fg-primary">
            {t("byCategory", { brand: brand.name })}
          </h2>
          <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
            {tiles.map((tile) => (
              <li key={tile.path}>
                <a
                  href={href(tile.path, locale)}
                  aria-label={t("seeAllIn", { brand: brand.name, category: tile.name })}
                  className={cx(
                    "flex h-full flex-col gap-2 rounded-xl border border-line-default bg-surface-card p-4 shadow-card",
                    focusRing,
                  )}
                >
                  <span className="flex h-28 items-center justify-center overflow-hidden rounded-lg bg-surface-page">
                    {tile.image ? (
                      <Image
                        src={tile.image}
                        alt=""
                        width={193}
                        height={112}
                        className="size-full object-contain"
                        unoptimized={tile.image.endsWith(".svg")}
                      />
                    ) : (
                      <NoPhoto label={tProduct("noPhoto")} />
                    )}
                  </span>
                  <span className="flex flex-col gap-2">
                    <span className="text-body font-medium text-fg-primary">
                      {t("inCategory", { brand: brand.name, category: tile.name })}{" "}
                    </span>
                    <span className="text-caption font-medium text-brand-primary-text">
                      {t("seeAll")}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {series.length ? (
        <nav aria-labelledby="brand-series" className="flex flex-col gap-4">
          <h2 id="brand-series" className="text-h2 text-fg-primary">
            {t("seriesHeading", { brand: brand.name })}
          </h2>
          <ul className="flex flex-wrap gap-2.5">
            {series.map((chip) => (
              <li key={chip.path + chip.label}>
                <a
                  href={href(chip.path, locale)}
                  className={cx(
                    "tap-target inline-flex items-center rounded-full border border-line-default bg-surface-card px-3 py-1.5 text-caption font-semibold text-fg-primary hover:border-line-strong",
                    focusRing,
                  )}
                >
                  {chip.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {best ? (
        <section
          aria-labelledby="brand-best"
          className="flex flex-col gap-4"
          data-testid="brand-best-sellers"
        >
          <div className="flex flex-col gap-1">
            <h2 id="brand-best" className="text-h2 text-fg-primary">
              {t(best.kind === "sales" ? "bestSellersHeading" : "pickHeading", {
                brand: brand.name,
              })}
            </h2>
            <p className="text-body text-fg-secondary">
              {t(best.kind === "sales" ? "bestSellersNote" : "pickNote")}
            </p>
          </div>
          <ProductGrid
            products={best.items}
            locale={locale}
            t={tProduct}
            columns={5}
            quickView
            gaList={{ id: "brand_best_sellers", name: `${brand.name} best-sellers` }}
            // M27 shows four cards in two rows; T-08 and T47 show all five.
            className="max-md:[&>li:nth-child(5)]:hidden"
          />
        </section>
      ) : null}

      <section aria-labelledby="brand-products" className="flex flex-col gap-4">
        <h2 id="brand-products" className="text-h2 text-fg-primary">
          {t("productsHeading", { brand: brand.name })}
        </h2>
        <div className="flex items-stretch gap-2 lg:items-center lg:justify-between lg:gap-5 lg:rounded-card lg:border lg:border-line-default lg:bg-surface-card lg:p-4">
          <p
            id="listing-heading"
            className="text-body text-fg-secondary max-lg:sr-only"
            aria-live="polite"
          >
            {listing.total
              ? tCategory("showing", {
                  from: formatNumber(listing.from),
                  to: formatNumber(to),
                  total: formatNumber(listing.total),
                })
              : tCategory("count", { count: 0, n: "0" })}
          </p>
          <ListingControls
            action={basePath}
            sort={state.sort}
            limit={String(state.limit)}
            inStock={state.inStock}
            availabilityField
            sortOptions={(Object.keys(sortLabels) as ListingState["sort"][]).map((s) => ({
              value: s,
              label: sortLabels[s],
            }))}
            limitOptions={["20", "40", "60"].map((v) => ({ value: v, label: v }))}
            labels={{
              availability: tCategory("availability"),
              inStockOnly: tCategory("inStockOnly"),
              sort: tCategory("sort"),
              show: tCategory("show"),
              apply: tCategory("apply"),
            }}
          />
        </div>

        {listing.items.length ? (
          <ListingBusy>
            <ProductGrid
              products={listing.items}
              locale={locale}
              t={tProduct}
              priorityCount={2}
              columns={5}
              quickView
              gaList={{ id: "brand", name: brand.name }}
            />
          </ListingBusy>
        ) : (
          <p className="text-fg-secondary">{t("empty", { brand: brand.name })}</p>
        )}

        <Pagination
          page={state.page}
          totalPages={listing.totalPages}
          basePath={basePath}
          query={listingQuery(state)}
          label={tCategory("pagination")}
          previousLabel={tCategory("previous")}
          nextLabel={tCategory("next")}
          pageLabel={tCategory("page")}
          className="self-center"
        />
        <CategorySupplement
          bottom={
            bottom ? { ...bottom, more: tCategory("readMore"), less: tCategory("readLess") } : null
          }
          prices={null}
          faqs={
            faqs.length ? { heading: t("faqHeading", { brand: brand.name }), items: faqs } : null
          }
        />
      </section>
      <CompareTrayHost locale={locale} />
    </main>
  );
}
