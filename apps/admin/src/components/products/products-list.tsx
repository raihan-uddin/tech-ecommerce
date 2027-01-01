"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Button, Checkbox, Input, Pagination, Select, Tabs, formatNumber } from "@technova/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type MouseEvent } from "react";
import { isProductId } from "../../lib/admin-api.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCTS } from "../../lib/messages.ts";
import {
  DEFAULTS,
  PAGE_SIZE,
  STOCK_FILTERS,
  TABS,
  categoryTree,
  isFiltered,
  overviewPath,
  parseParams,
  toSearch,
  toggleNeed,
  type Category,
  type ListParams,
  type Overview,
  type StockFilter,
} from "../../lib/products-list.ts";
import { AddProductLink } from "../product/add-product-link.tsx";
import { EmptyState, ErrorState } from "../screen-state.tsx";
import { NeedsWorkChips } from "./needs-work-chips.tsx";
import { ProductsTable, SkeletonTable } from "./products-table.tsx";

const BASE = "/catalogue";
const CARD = "rounded-tile border border-line-default bg-surface-card shadow-card";

type Brand = { id: string; name: string };

/**
 * Catalogue → Products (issue 382, A04). Every filter, the tab, the search and the page live in
 * the URL; the overview does the filtering and paging. `canSeeStock` only chooses what is drawn
 * (the stock tabs and filter): the overview refuses stock to a role without `stock.view` anyway.
 */
export function ProductsList({
  canSeeStock,
  canSeePrices,
  permissions,
}: {
  canSeeStock: boolean;
  canSeePrices: boolean;
  /** The role's rights: only what is drawn (Add product, issue 2318). */
  permissions: readonly string[];
}) {
  const router = useRouter();
  const search = useSearchParams();
  const params = parseParams(new URLSearchParams(search.toString()), canSeeStock);

  // From the URL as it is now, so a search that lands after a tab click keeps the tab.
  const go = (next: Partial<ListParams>, how: "push" | "replace" = "push") => {
    const now = parseParams(new URLSearchParams(window.location.search), canSeeStock);
    const qs = toSearch({ ...now, page: 1, ...next });
    router[how](qs ? `${BASE}?${qs}` : BASE, { scroll: false });
  };

  const path = overviewPath(params);
  const overview = useQuery({
    queryKey: ["products-overview", path],
    queryFn: () => adminFetch<Overview>(path),
    // The table stays while the next filter loads, instead of flashing empty.
    placeholderData: keepPreviousData,
  });
  const brands = useQuery({
    queryKey: ["brands"],
    queryFn: () => adminFetch<{ brands: Brand[] }>("/admin/brands?limit=200"),
  });
  const categories = useQuery({
    queryKey: ["product-categories"],
    queryFn: () =>
      adminFetch<{ product_categories: Category[] }>(
        "/admin/product-categories?fields=id,name,parent_category_id&limit=1000",
      ),
  });

  // The overview refuses the whole list: one sentence, no table, no filters.
  if (overview.error instanceof ApiError && overview.error.state === "forbidden") {
    return (
      <Main>
        <ErrorState state="forbidden" />
      </Main>
    );
  }

  const data = overview.data;
  const counts = data?.counts ?? {};
  const tabs = TABS.filter((t) => canSeeStock || (t !== "low_stock" && t !== "out_of_stock"));
  const brandNames = new Map((brands.data?.brands ?? []).map((b) => [b.id, b.name]));

  // Paging links are plain links (packages/ui); inside the app they move without a reload.
  const onLinkClick = (e: MouseEvent<HTMLElement>) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!href?.startsWith(`${BASE}?`) && href !== BASE) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    router.push(href, { scroll: false });
  };

  const body = () => {
    if (!data) {
      if (overview.isError) {
        const state = overview.error instanceof ApiError ? overview.error.state : "error";
        return <ErrorState state={state} onRetry={() => void overview.refetch()} />;
      }
      return <SkeletonTable showPrice={canSeePrices} showStock={canSeeStock} />;
    }
    if (overview.isError) {
      const state = overview.error instanceof ApiError ? overview.error.state : "error";
      return <ErrorState state={state} onRetry={() => void overview.refetch()} />;
    }
    if (!isFiltered(params) && (counts.all ?? data.count) === 0) {
      return <EmptyState title={PRODUCTS.empty.title} description={PRODUCTS.empty.description} />;
    }
    // A tab that is empty with nothing filtered: there is nothing to clear.
    if (data.products.length === 0 && !isFiltered(params) && params.page === 1) {
      return <p className="py-6 text-body text-fg-secondary">{PRODUCTS.emptyTab}</p>;
    }
    if (data.products.length === 0) {
      return (
        <EmptyState
          title={PRODUCTS.noMatch.title}
          description={PRODUCTS.noMatch.description}
          action={
            <Button variant="secondary" onClick={() => go(DEFAULTS)}>
              {PRODUCTS.filters.clear}
            </Button>
          }
        />
      );
    }
    const totalPages = Math.ceil(data.count / PAGE_SIZE);
    const first = (params.page - 1) * PAGE_SIZE + 1;
    return (
      <div className="flex flex-col gap-4" aria-busy={overview.isFetching} onClick={onLinkClick}>
        <ProductsTable
          rows={data.products}
          brandNames={brandNames}
          showPrice={data.prices === true}
          showStock={data.stock}
          onOpen={(id) => isProductId(id) && router.push(`${BASE}/products/${id}`)}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-sm text-fg-secondary">
            {PRODUCTS.paging.showing(
              formatNumber(first),
              formatNumber(first + data.products.length - 1),
              formatNumber(data.count),
            )}
          </p>
          <Pagination
            page={params.page}
            totalPages={totalPages}
            basePath={BASE}
            query={toSearch({ ...params, page: 1 })}
            label={PRODUCTS.paging.label}
            previousLabel={PRODUCTS.paging.previous}
            nextLabel={PRODUCTS.paging.next}
            pageLabel={PRODUCTS.paging.page}
          />
        </div>
      </div>
    );
  };

  return (
    <Main>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h2 text-fg-primary">{PRODUCTS.title}</h1>
          {data && counts.all !== undefined ? (
            <p className="text-body-sm text-fg-secondary">
              {PRODUCTS.summary(
                formatNumber(counts.all),
                formatNumber(Math.max(0, counts.all - (counts.unique_content ?? 0))),
              )}
            </p>
          ) : null}
        </div>
        <AddProductLink permissions={permissions} />
      </header>

      <Filters
        params={params}
        canSeeStock={canSeeStock}
        brands={brands.data?.brands ?? []}
        categories={categories.data?.product_categories ?? []}
        go={go}
      />

      <NeedsWorkChips
        counts={counts}
        active={params.needs}
        // From the URL as it is now, so two quick clicks both count (as `go`).
        onToggle={(need) => {
          const now = parseParams(new URLSearchParams(window.location.search), canSeeStock);
          go({ needs: toggleNeed(now.needs, need) });
        }}
      />

      <Tabs
        variant="chip"
        label={PRODUCTS.tabsLabel}
        value={params.tab}
        onChange={(tab) => go({ tab: tab as ListParams["tab"] })}
        items={tabs.map((t) => ({
          id: t,
          label:
            counts[t] === undefined
              ? PRODUCTS.tabs[t]
              : `${PRODUCTS.tabs[t]} ${formatNumber(counts[t])}`,
          panel: t === params.tab ? body() : null,
        }))}
      />
    </Main>
  );
}

function Main({ children }: { children: React.ReactNode }) {
  return <main className="flex flex-col gap-4">{children}</main>;
}

function Filters({
  params,
  canSeeStock,
  brands,
  categories,
  go,
}: {
  params: ListParams;
  canSeeStock: boolean;
  brands: Brand[];
  categories: Category[];
  go: (next: Partial<ListParams>, how?: "push" | "replace") => void;
}) {
  const T = PRODUCTS.filters;

  // Search: the URL follows 300 ms after the last key; back/forward bring their own text.
  const [text, setText] = useState(params.q);
  const [urlQ, setUrlQ] = useState(params.q);
  if (params.q !== urlQ) {
    setUrlQ(params.q);
    if (params.q !== text.trim()) setText(params.q);
  }
  useEffect(() => {
    const wanted = text.trim();
    if (wanted === params.q) return;
    const timer = setTimeout(() => go({ q: wanted }, "replace"), 300);
    return () => clearTimeout(timer);
    // `go` reads the URL itself; only the text and the URL's search matter here.
  }, [text, params.q]);

  // Brand: one, picked from the list by typing its name.
  const brandName = brands.find((b) => b.id === params.brand)?.name ?? "";
  const [brandText, setBrandText] = useState<string | null>(null);
  const onBrand = (value: string) => {
    setBrandText(value);
    if (!value.trim()) {
      setBrandText(null);
      if (params.brand) go({ brand: "" });
      return;
    }
    const hit = brands.find((b) => b.name.toLowerCase() === value.trim().toLowerCase());
    if (hit) {
      setBrandText(null);
      if (hit.id !== params.brand) go({ brand: hit.id });
    }
  };

  const tree = categoryTree(categories);

  return (
    <section aria-label={T.label} className={`${CARD} flex flex-wrap items-end gap-4 p-4`}>
      <Input
        className="w-full md:w-64"
        type="search"
        label={T.search}
        placeholder={T.searchHelp}
        value={text}
        maxLength={100}
        onChange={(e) => setText(e.target.value)}
      />
      <Input
        className="w-full md:w-52"
        type="search"
        label={T.brand}
        placeholder={T.brandPlaceholder}
        list="brand-options"
        autoComplete="off"
        value={brandText ?? brandName}
        onChange={(e) => onBrand(e.target.value)}
        onBlur={() => setBrandText(null)}
      />
      <datalist id="brand-options">
        {brands.map((b) => (
          <option key={b.id} value={b.name} />
        ))}
      </datalist>
      <div className="flex flex-col gap-2">
        <Select
          className="w-full md:w-60"
          label={T.category}
          placeholder={T.categoryAll}
          value={params.category}
          options={tree.map((c) => ({
            value: c.id,
            // A native list cannot indent: spaces show the depth.
            label: `${"\u00a0\u00a0\u00a0".repeat(c.depth)}${c.name}`,
          }))}
          onChange={(e) => go({ category: e.target.value, subcats: true })}
        />
        {params.category ? (
          <Checkbox
            label={T.subcats}
            checked={params.subcats}
            onChange={(e) => go({ subcats: e.target.checked })}
          />
        ) : null}
      </div>
      {canSeeStock ? (
        <Select
          className="w-full md:w-44"
          label={T.stock}
          placeholder={T.stockAll}
          value={params.stock}
          options={(Object.keys(STOCK_FILTERS) as StockFilter[]).map((s) => ({
            value: s,
            label: T.stockOptions[s],
          }))}
          onChange={(e) => go({ stock: e.target.value as StockFilter | "" })}
        />
      ) : null}
      {isFiltered(params) ? (
        <Button variant="ghost" onClick={() => go({ ...DEFAULTS, tab: params.tab })}>
          {T.clear}
        </Button>
      ) : null}
    </section>
  );
}
