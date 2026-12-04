import { Breadcrumb, formatNumber, Pagination } from "@technova/ui";
import { IconSearch } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { ListingControls } from "../../../components/category/ListingControls.tsx";
import { listingFilters } from "../../../components/listing/listingFilters.tsx";
import { ProductGrid } from "../../../components/ProductGrid.tsx";
import { RequestProductButton } from "../../../components/stock/Demand.tsx";
import { buildCategoryTree, descendantIds, href } from "../../../lib/catalog/categories.ts";
import { filterEntries, hasFilters, parseFilters } from "../../../lib/catalog/filters.ts";
import { listingQuery, parseListing, type ListingState } from "../../../lib/catalog/listing.ts";
import { listCategories } from "../../../lib/data/categories.ts";
import { listBrands } from "../../../lib/data/facets.ts";
import { getStorefrontSettings } from "../../../lib/data/settings.ts";
import { demandFlags } from "../../../lib/demand.ts";
import { routes } from "../../../lib/routes.ts";
import { parseQuery, searchProducts } from "../../../lib/search.ts";

// Search results /search?q= (#163; T-04 198:4927). Always noindex,follow (technical-seo-spec §1).
// Sort, availability, brand facets and paging like the category listing. Brand facets only when
// the results come from Meilisearch (lib/search.ts falls back to the Store API without them).

type Props = PageProps<"/[locale]/search">;

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const t = await getTranslations({ locale: locale as Locale, namespace: "search" });
  const q = parseQuery(query.q);
  return {
    title: q ? t("resultsFor", { q }) : t("title"),
    robots: { index: false, follow: true },
  };
}

export default async function SearchPage({ params, searchParams }: Props) {
  const [{ locale: raw }, query] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  setRequestLocale(locale);
  const state = parseListing(query);
  if (!state) notFound();
  const q = parseQuery(query.q);
  const filters = parseFilters(query);
  const [t, tCategory, tCommon, tProduct, messages, storefront, categories] = await Promise.all([
    getTranslations({ locale, namespace: "search" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "product" }),
    getMessages({ locale }),
    getStorefrontSettings(),
    listCategories(),
  ]);
  const canRequest = demandFlags(storefront?.demand).request;
  // `category` from the header's select: a top-level category handle, anything else means All.
  const picked = Array.isArray(query.category) ? query.category[0] : query.category;
  const top = picked
    ? buildCategoryTree(categories, locale).find((c) => c.handle === picked)
    : undefined;
  const category = top && { handle: top.handle, ids: descendantIds(categories, top.id) };
  const result = q ? await searchProducts(q, state, filters, category) : null;
  if (result && state.page > result.totalPages) notFound();
  const basePath = href(routes.search, locale);
  const sortLabels: Record<ListingState["sort"], string> = {
    recommended: t("bestMatch"),
    price_asc: tCategory("sortPriceAsc"),
    price_desc: tCategory("sortPriceDesc"),
    newest: tCategory("sortNewest"),
  };
  // Kept on filter changes: the query, category, sort, size and availability (page resets).
  const search: [string, string][] = [
    ["q", q],
    ...(category ? [["category", category.handle] as [string, string]] : []),
  ];
  const keep: [string, string][] = [...search, ...new URLSearchParams(listingQuery(state))];
  const pageQuery = new URLSearchParams([...keep, ...filterEntries(filters)]).toString();
  const sortOptions = (Object.keys(sortLabels) as ListingState["sort"][]).map((s) => ({
    value: s,
    label: sortLabels[s],
  }));
  const { sidebar, sheet, chips } = result
    ? await listingFilters({
        locale,
        basePath,
        keep,
        filters,
        // Facets only when the results came from the index (the fallback has no counts).
        indexed: result.indexed,
        facets: result.facets,
        priceBounds: result.priceBounds,
        definitions: [],
        brands: result.indexed ? await listBrands() : [],
        sort: state.sort,
        sortOptions,
        inStock: state.inStock,
        total: result.total,
      })
    : { sidebar: null, sheet: null, chips: null };

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5">
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: t("title") }]}
      />

      <header className="flex flex-col gap-2">
        <h1 className="text-h1 text-fg-primary">{t("heading")}</h1>
        {result ? (
          <p className="text-body text-fg-secondary" aria-live="polite">
            {t("count", { count: result.total, n: formatNumber(result.total), q })}
          </p>
        ) : null}
      </header>

      {!result ? (
        <p className="flex items-center gap-2 rounded-card border border-line-default bg-surface-card p-6 text-body text-fg-secondary">
          <IconSearch size={20} className="shrink-0 text-fg-muted" />
          {t("prompt")}
        </p>
      ) : result.total === 0 && !state.inStock && !hasFilters(filters) ? (
        // Zero results: suggestions + Request this product with the query pre-filled (#163, #186).
        <section className="flex flex-col items-center gap-3 rounded-card border border-line-default bg-surface-card p-8 text-center">
          <IconSearch size={24} className="text-fg-muted" />
          <h2 className="text-h3 text-fg-primary">{t("emptyTitle", { q })}</h2>
          <p className="max-w-prose text-body text-fg-secondary">
            {canRequest ? t("emptyText") : t("emptyTextNoRequest")}
          </p>
          {canRequest ? (
            <NextIntlClientProvider messages={{ stock: messages.stock }}>
              <RequestProductButton productText={q} buttonProps={{ variant: "primary" }}>
                {t("request")}
              </RequestProductButton>
            </NextIntlClientProvider>
          ) : null}
        </section>
      ) : (
        <div
          className={
            sidebar
              ? "flex flex-col gap-4 lg:grid lg:grid-cols-[--spacing(70)_minmax(0,1fr)] lg:items-start lg:gap-6"
              : ""
          }
        >
          {sidebar}
          <section aria-label={t("heading")} className="flex min-w-0 flex-col gap-4">
            <div className="flex items-stretch gap-2 lg:justify-end lg:rounded-card lg:border lg:border-line-default lg:bg-surface-card lg:p-4">
              {sheet}
              <ListingControls
                action={basePath}
                hidden={[...search, ...filterEntries(filters)]}
                sort={state.sort}
                limit={String(state.limit)}
                inStock={state.inStock}
                sortOptions={sortOptions}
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
            {chips}
            {result.items.length ? (
              <ProductGrid
                products={result.items}
                locale={locale}
                t={tProduct}
                priorityCount={2}
                // No section heading above the results here: cards follow the page's h1.
                headingLevel={2}
                columns={sidebar ? 3 : 5}
                quickView={{ cart: messages.cart }}
              />
            ) : (
              <p className="text-fg-secondary">{tCategory("emptyFiltered")}</p>
            )}
            <Pagination
              page={state.page}
              totalPages={result.totalPages}
              basePath={basePath}
              query={pageQuery}
              label={tCategory("pagination")}
              previousLabel={tCategory("previous")}
              nextLabel={tCategory("next")}
              pageLabel={tCategory("page")}
              className="self-center"
            />
          </section>
        </div>
      )}
    </main>
  );
}
