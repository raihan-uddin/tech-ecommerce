import { Breadcrumb, formatNumber, Pagination } from "@technova/ui";
import { IconSearch } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { ListingControls } from "../../../components/category/ListingControls.tsx";
import { ProductGrid } from "../../../components/ProductGrid.tsx";
import { RequestProductButton } from "../../../components/stock/Demand.tsx";
import { href } from "../../../lib/catalog/categories.ts";
import { listingQuery, parseListing, type ListingState } from "../../../lib/catalog/listing.ts";
import { routes } from "../../../lib/routes.ts";
import { parseQuery, searchProducts } from "../../../lib/search.ts";

// Search results /search?q= (#163; T-04 198:4927). Always noindex,follow (technical-seo-spec §1).
// Sort, availability and paging work like the category listing; facets come with Meilisearch.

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
  const [t, tCategory, tCommon, tProduct, messages] = await Promise.all([
    getTranslations({ locale, namespace: "search" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "product" }),
    getMessages({ locale }),
  ]);
  const result = q ? await searchProducts(q, state) : null;
  if (result && state.page > result.totalPages) notFound();
  const basePath = href(routes.search, locale);
  const sortLabels: Record<ListingState["sort"], string> = {
    recommended: t("bestMatch"),
    price_asc: tCategory("sortPriceAsc"),
    price_desc: tCategory("sortPriceDesc"),
    newest: tCategory("sortNewest"),
  };
  const pageQuery = [`q=${encodeURIComponent(q)}`, listingQuery(state)].filter(Boolean).join("&");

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
      ) : result.total === 0 && !state.inStock ? (
        // Zero results: suggestions + Request this product with the query pre-filled (#163, #186).
        <section className="flex flex-col items-center gap-3 rounded-card border border-line-default bg-surface-card p-8 text-center">
          <IconSearch size={24} className="text-fg-muted" />
          <h2 className="text-h3 text-fg-primary">{t("emptyTitle", { q })}</h2>
          <p className="max-w-prose text-body text-fg-secondary">{t("emptyText")}</p>
          <NextIntlClientProvider messages={{ stock: messages.stock }}>
            <RequestProductButton productText={q} buttonProps={{ variant: "primary" }}>
              {t("request")}
            </RequestProductButton>
          </NextIntlClientProvider>
        </section>
      ) : (
        <section aria-label={t("heading")} className="flex flex-col gap-4">
          <div className="rounded-card border border-line-default bg-surface-card p-4">
            <ListingControls
              action={basePath}
              hidden={{ q }}
              sort={state.sort}
              limit={String(state.limit)}
              inStock={state.inStock}
              sortOptions={(Object.keys(sortLabels) as ListingState["sort"][]).map((s) => ({
                value: s,
                label: sortLabels[s],
              }))}
              limitOptions={["20", "40", "60"].map((v) => ({ value: v, label: v }))}
              labels={{
                filters: tCategory("filters"),
                availability: tCategory("availability"),
                inStockOnly: tCategory("inStockOnly"),
                sort: tCategory("sort"),
                show: tCategory("show"),
                apply: tCategory("apply"),
              }}
            />
          </div>
          {result.items.length ? (
            <ProductGrid products={result.items} locale={locale} t={tProduct} priorityCount={2} />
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
      )}
    </main>
  );
}
