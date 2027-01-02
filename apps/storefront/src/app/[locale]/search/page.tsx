import { ListingBusy } from "../../../components/category/LoadMore.tsx";
import { CompareTrayHost } from "../../../components/compare/CompareTrayHost.tsx";
import { Breadcrumb, cx, formatNumber, Pagination } from "@technova/ui";
import { IconSearch } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { ListingControls } from "../../../components/category/ListingControls.tsx";
import { listingFilters } from "../../../components/listing/listingFilters.tsx";
import { ProductGrid } from "../../../components/ProductGrid.tsx";
import { RequestProductButton } from "../../../components/stock/Demand.tsx";
import {
  buildCategoryTree,
  categoriesWithProducts,
  categoryName,
  descendantIds,
  href,
  searchTabCategories,
} from "../../../lib/catalog/categories.ts";
import { filterEntries, hasFilters, parseFilters } from "../../../lib/catalog/filters.ts";
import { listingQuery, parseListing, type ListingState } from "../../../lib/catalog/listing.ts";
import { CATEGORY_FACET } from "../../../lib/catalog/meili.ts";
import { inLocale } from "../../../lib/catalog/products.ts";
import { listCategories } from "../../../lib/data/categories.ts";
import { listBrands } from "../../../lib/data/facets.ts";
import { getStorefrontSettings } from "../../../lib/data/settings.ts";
import { demandFlags } from "../../../lib/demand.ts";
import { routes } from "../../../lib/routes.ts";
import { parseQuery, searchProducts } from "../../../lib/search.ts";
import { searchEventParams } from "../../../lib/analytics.ts";
import { TrackEvent } from "../../../components/analytics/TrackEvent.tsx";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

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
  // `category` from the header's select or a category tab: the handle of any category in the
  // tree (issue 979); anything else means All.
  const picked = Array.isArray(query.category) ? query.category[0] : query.category;
  const record = picked ? categories.find((c) => c.handle === picked) : undefined;
  const category = record && { handle: record.handle, ids: descendantIds(categories, record.id) };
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
  // Category tabs (T-04 198:4935) and the sidebar's Category card: "All" and each sub-category
  // that has results. A tab keeps the query, the sort and the filters. Counts come from the
  // index; the Store API fallback only knows which categories have results, so its tabs have none.
  const tFilters = await getTranslations({ locale, namespace: "filters" });
  const counts = result?.indexed ? result.facets[CATEGORY_FACET] : undefined;
  const matched = categoriesWithProducts(categories, result?.categoryIds ?? []);
  const tabQuery = [...new URLSearchParams(listingQuery(state)), ...filterEntries(filters)];
  const tab = (handle: string | null, name: string, n: number | undefined) => {
    const query = new URLSearchParams([
      ["q", q],
      ...(handle ? [["category", handle]] : []),
      ...tabQuery,
    ]).toString();
    return {
      label: n === undefined ? name : tFilters("count", { label: name, n: formatNumber(n) }),
      href: `${basePath}?${query}`,
      current: (category?.handle ?? null) === handle,
    };
  };
  const withResults = searchTabCategories(buildCategoryTree(categories, locale), (c) =>
    counts ? (counts[c.handle] ?? 0) > 0 : matched.has(c.id),
  );
  // A picked category that is not one of them (a top-level one from the header's select, or one
  // below the menu's two levels) gets its own tab after "All", so the page shows what limits it.
  const own =
    record && !withResults.some((c) => c.handle === record.handle)
      ? [{ handle: record.handle, name: categoryName(record, locale) }]
      : [];
  const tabs = result
    ? [
        tab(null, t("allCategories"), counts && (result.allTotal ?? result.total)),
        ...[...own, ...withResults].map((c) =>
          tab(c.handle, c.name, counts && (counts[c.handle] ?? 0)),
        ),
      ]
    : [];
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
        inStock: state.inStock,
        total: result.total,
        ...(tabs.length > 1 ? { categories: { title: t("category"), items: tabs } } : {}),
      })
    : { sidebar: null, sheet: null, chips: null };

  // GA4 (issue 552): the typed term, unless it looks like a phone number or an email.
  const searchEvent = searchEventParams(q);
  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5">
      {searchEvent ? <TrackEvent name="search" params={searchEvent} /> : null}
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: t("title") }]}
      />

      {/* T-04 198:4932: "Search results for “query”" with the count 4 px below. */}
      <header className="flex flex-col gap-1">
        <h1 className="text-h2 text-fg-primary lg:text-h1">
          {q ? t("resultsFor", { q }) : t("heading")}
        </h1>
        {result && !(result.indexDown && result.total === 0) ? (
          <p className="text-body text-fg-secondary" aria-live="polite">
            {tCategory("count", { count: result.total, n: formatNumber(result.total) })}
          </p>
        ) : null}
      </header>

      {tabs.length > 1 ? (
        <nav aria-label={t("category")}>
          <ul className="flex gap-2 max-lg:-mx-gutter max-lg:-my-1 max-lg:overflow-x-auto max-lg:px-gutter max-lg:py-1 lg:flex-wrap">
            {tabs.map((c) => (
              <li key={c.href} className="shrink-0">
                <a
                  href={c.href}
                  aria-current={c.current ? "true" : undefined}
                  className={cx(
                    "inline-flex min-h-11 items-center rounded-full border px-3.5 text-body font-medium whitespace-nowrap md:min-h-9",
                    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    c.current
                      ? "border-brand-primary bg-brand-primary-soft text-brand-primary-text"
                      : "border-line-default bg-surface-card text-fg-secondary hover:border-brand-primary",
                  )}
                >
                  {c.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {!result ? (
        <p className="flex items-center gap-2 rounded-card border border-line-default bg-surface-card p-6 text-body text-fg-secondary">
          <IconSearch size={20} className="shrink-0 text-fg-muted" />
          {t("prompt")}
        </p>
      ) : result.indexDown && result.total === 0 ? (
        // The fallback finds less than the index: "no products" may not be true (issue 1996).
        <section className="flex flex-col items-center gap-3 rounded-card border border-line-default bg-surface-card p-8 text-center">
          <IconSearch size={24} className="text-fg-muted" />
          <h2 className="text-h3 text-fg-primary">{t("awayTitle")}</h2>
          <p className="max-w-prose text-body text-fg-secondary">{t("awayText")}</p>
        </section>
      ) : result.total === 0 && !state.inStock && !hasFilters(filters) ? (
        // Zero results: suggestions + Request this product with the query pre-filled (#163, #186).
        <section className="flex flex-col items-center gap-3 rounded-card border border-line-default bg-surface-card p-8 text-center">
          <IconSearch size={24} className="text-fg-muted" />
          <h2 className="text-h3 text-fg-primary">{t("emptyTitle", { q })}</h2>
          <p className="max-w-prose text-body text-fg-secondary">
            {canRequest ? t("emptyText") : t("emptyTextNoRequest")}
          </p>
          {canRequest ? (
            <NextIntlClientProvider
              messages={{ stock: messages.stock, turnstile: messages.turnstile }}
            >
              <RequestProductButton productText={q} buttonProps={{ variant: "primary" }}>
                {t("request")}
              </RequestProductButton>
            </NextIntlClientProvider>
          ) : null}
        </section>
      ) : (
        // T-04 198:4946: a 260 px sidebar, then the results.
        <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[--spacing(65)_minmax(0,1fr)] lg:items-start lg:gap-6">
          {sidebar}
          <section aria-label={t("heading")} className="flex min-w-0 flex-col gap-4">
            {/* 198:4965: one row 64 high with the shown range and one sort select. */}
            <div className="flex items-center gap-2 large-text:flex-wrap md:gap-2.5 lg:gap-3 lg:rounded-card lg:border lg:border-line-default lg:bg-surface-card lg:px-4 lg:py-3">
              <p className="text-body font-medium text-fg-secondary max-lg:hidden lg:min-w-0 lg:flex-1">
                {tCategory("showing", {
                  from: formatNumber(result.from),
                  to: formatNumber(result.from + result.items.length - 1),
                  total: formatNumber(result.total),
                })}
              </p>
              {sheet}
              <span className="flex-1 max-md:hidden lg:hidden" />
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
                showLimit={false}
              />
            </div>
            {chips}
            {result.indexDown && hasFilters(filters) ? (
              <p className="text-body text-fg-secondary">{tFilters("away")}</p>
            ) : null}
            {result.items.length ? (
              <ListingBusy>
                <ProductGrid
                  products={result.items.map((p) => inLocale(p, locale))}
                  locale={locale}
                  t={tProduct}
                  priorityCount={2}
                  // No section heading above the results here: cards follow the page's h1.
                  headingLevel={2}
                  columns={3}
                  // List rows from lg up (198:4970); cards on phones and tablets.
                  view="list-desktop"
                  quickView
                  gaList={{ id: "search", name: "Search results" }}
                />
              </ListingBusy>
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
              className="self-start"
            />
          </section>
        </div>
      )}
      <CompareTrayHost locale={locale} />
    </main>
  );
}
