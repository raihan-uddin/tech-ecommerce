import { Breadcrumb, cx, formatNumber, Pagination } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ListingControls } from "../../../../components/category/ListingControls.tsx";
import { ProductGrid } from "../../../../components/ProductGrid.tsx";
import { localeUrl, pageAlternates } from "../../../../i18n/alternates.ts";
import { routing } from "../../../../i18n/routing.ts";
import { buildCategoryTree, href } from "../../../../lib/catalog/categories.ts";
import { filterPagePath, filterPages } from "../../../../lib/catalog/filter-pages.ts";
import {
  listingQuery,
  listingSeo,
  parseListing,
  type ListingState,
} from "../../../../lib/catalog/listing.ts";
import { listCategories } from "../../../../lib/data/categories.ts";
import { listBrands } from "../../../../lib/data/facets.ts";
import { brandPath } from "../../../../lib/routes.ts";
import { listBrand } from "../../../../lib/search.ts";
import { site, siteUrl } from "../../../../lib/site.ts";

// Brand page /brand/{handle} (technical-seo-spec §2, §4): every product of one brand with the
// category listing's toolbar, grid and paging (T-02 198:1875, M03 27:15015), its own title and
// description, BreadcrumbList + ItemList, and links to the brand's curated category pages. A
// brand that is unknown, inactive or has no products is a 404. The full brand hub (T-08: stats,
// series, best-sellers, FAQ) is a later issue.

type Props = PageProps<"/[locale]/brand/[handle]">;

// One load per request, shared by generateMetadata and the page (as on the category page).
const loadBrand = cache(async (locale: Locale, key: string) => {
  const [handle, query] = JSON.parse(key) as [string, Awaited<Props["searchParams"]>];
  const state = parseListing(query);
  const brand = (await listBrands()).find((b) => b.handle === handle);
  if (!state || !brand) notFound();
  const listing = await listBrand(handle, state);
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
  const t = await getTranslations({ locale, namespace: "brand" });
  const seo = listingSeo(state);
  return {
    title: t("title", { brand: brand.name }),
    description: t("metaDescription", {
      brand: brand.name,
      store: site.name,
      count: formatNumber(listing.total),
    }),
    // No hreflang set on a noindex page.
    alternates: pageAlternates(
      path,
      locale,
      siteUrl(),
      seo.noindex ? [] : routing.locales,
      seo.canonicalQuery,
    ),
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
  const [t, tCategory, tCommon, tProduct, messages, categories] = await Promise.all([
    getTranslations({ locale, namespace: "brand" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "product" }),
    getMessages({ locale }),
    listCategories(),
  ]);
  const origin = siteUrl();
  const basePath = href(path, locale);
  const title = t("title", { brand: brand.name });
  const intro = brand.description?.[locale] ?? brand.description?.en;
  // The brand's curated category pages (lib/catalog/filter-pages.ts).
  const nodes = buildCategoryTree(categories, locale).flatMap((top) => [top, ...top.children]);
  const inCategories = filterPages
    .filter((p) => p.brand === brand.handle)
    .flatMap((p) => {
      const node = nodes.find((n) => n.handle === p.category);
      return node ? [{ name: node.name, path: filterPagePath(node.path, p.brand) }] : [];
    });
  const sortLabels: Record<ListingState["sort"], string> = {
    recommended: tCategory("sortRecommended"),
    price_asc: tCategory("sortPriceAsc"),
    price_desc: tCategory("sortPriceDesc"),
    newest: tCategory("sortNewest"),
  };
  const to = listing.from + listing.items.length - 1;

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-4 px-gutter py-5 md:gap-6">
      {jsonLd({
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { name: tCommon("home"), path: "/" },
          { name: brand.name, path },
        ].map((c, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: c.name,
          item: localeUrl(c.path, locale, origin),
        })),
      })}
      {jsonLd({
        "@context": "https://schema.org",
        "@type": "ItemList",
        numberOfItems: listing.total,
        itemListElement: listing.items.map((p, i) => ({
          "@type": "ListItem",
          position: listing.from + i,
          url: localeUrl(p.path, locale, origin),
          name: p.title,
        })),
      })}

      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: brand.name }]}
      />

      <header className="flex flex-col gap-2 md:gap-3.5 md:rounded-card md:border md:border-line-default md:bg-surface-card md:p-6">
        <h1 className="text-h2 text-fg-primary md:text-h1">{title}</h1>
        {intro ? <p className="max-w-prose text-body text-fg-secondary">{intro}</p> : null}
        <p className="text-body text-fg-secondary">
          {tCategory("count", { count: listing.total, n: formatNumber(listing.total) })}
        </p>
        {inCategories.length ? (
          <nav aria-label={t("byCategory", { brand: brand.name })}>
            <ul className="flex gap-2 max-md:-mx-gutter max-md:overflow-x-auto max-md:px-gutter max-md:py-1 md:flex-wrap">
              {inCategories.map((c) => (
                <li key={c.path} className="shrink-0">
                  <a
                    href={href(c.path, locale)}
                    className={cx(
                      "inline-flex min-h-11 items-center rounded-full border px-3.5 text-body font-medium whitespace-nowrap md:min-h-9",
                      "border-line-default bg-surface-card text-fg-secondary hover:border-brand-primary",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    )}
                  >
                    {t("inCategory", { brand: brand.name, category: c.name })}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </header>

      <section aria-labelledby="listing-heading" className="flex flex-col gap-4">
        <div className="flex items-stretch gap-2 lg:items-center lg:justify-between lg:gap-5 lg:rounded-card lg:border lg:border-line-default lg:bg-surface-card lg:p-4">
          <h2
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
          </h2>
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
          <ProductGrid
            products={listing.items}
            locale={locale}
            t={tProduct}
            priorityCount={2}
            columns={5}
            quickView={{ cart: messages.cart }}
          />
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
      </section>
    </main>
  );
}
