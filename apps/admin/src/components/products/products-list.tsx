"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox, Modal, Pagination, Select, Tabs, cx, formatNumber } from "@technova/ui";
import { IconChevronLeft, IconChevronRight, IconX } from "@technova/ui/icons";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { isProductId } from "../../lib/admin-api.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { NEW_PRODUCT, PRODUCT, PRODUCTS } from "../../lib/messages.ts";
import { canCreateProducts } from "../../lib/new-product.ts";
import { categoryOptions } from "../../lib/product.ts";
import {
  DEFAULTS,
  PAGE_SIZE,
  STOCK_FILTERS,
  TABS,
  batchBody,
  categoryTree,
  isFiltered,
  overviewPath,
  parseParams,
  publishGaps,
  stepRow,
  tabShown,
  toSearch,
  toggleNeed,
  type Category,
  type GapCount,
  type ListParams,
  type Overview,
  type StockFilter,
} from "../../lib/products-list.ts";
import { EmptyState, ErrorState } from "../screen-state.tsx";
import { Combobox, PageHeader, TextField, cardClass, pillClass, useToast } from "../ui/index.ts";
import { NeedsWorkChips } from "./needs-work-chips.tsx";
import { ProductsTable, SkeletonTable } from "./products-table.tsx";

const BASE = "/catalogue";

type Brand = { id: string; name: string };

/** Keys typed into a field, a picker or a dialog are theirs, not the list's (a ticked box is not). */
const OWN_KEYS =
  "input:not([type='checkbox']), textarea, select, [contenteditable='true'], [role='dialog']";

/**
 * Catalogue → Products (issue 382, A04; B · Modern restyle, issue 2360 slice 3). Every filter, the
 * tab, the search and the page live in the URL; the overview does the filtering and paging.
 * `canSeeStock` only chooses what is drawn (the stock tabs and filter): the overview refuses stock
 * to a role without `stock.view` anyway. The bulk bar is drawn for `catalogue.edit`; the server
 * checks `POST /admin/products/batch` itself (productBatch in the route table).
 */
export function ProductsList({
  canSeeStock,
  canSeePrices,
  permissions,
}: {
  canSeeStock: boolean;
  canSeePrices: boolean;
  /** The role's rights: only what is drawn (Add product, the bulk bar). */
  permissions: readonly string[];
}) {
  const router = useRouter();
  const search = useSearchParams();
  const params = parseParams(new URLSearchParams(search.toString()), canSeeStock);
  const queryClient = useQueryClient();
  const toast = useToast();
  const canBulk = permissions.includes("catalogue.edit");
  const searchBox = useRef<HTMLDivElement>(null);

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

  // Selection and the keyboard's row belong to one list: another filter, tab or page starts over.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  // "Publish with something missing?" for the ticked rows, as the product's Status card asks.
  const [ask, setAsk] = useState<{ ids: string[]; gaps: GapCount[] } | null>(null);
  const [listOf, setListOf] = useState(path);
  if (listOf !== path) {
    setListOf(path);
    setSelected(new Set());
    setActiveId(null);
    // Its ids were the last list's: "Publish anyway" must not reach a product no longer shown.
    setAsk(null);
  }

  const data = overview.data;
  // While the next list loads, the rows shown are the last list's: nothing can be ticked then.
  const stale = overview.isPlaceholderData;
  const openable = (data?.products ?? []).filter((r) => isProductId(r.id));
  // What the bar counts and sends: ticked rows that are on screen now, never a hidden one.
  const picked = stale ? [] : openable.filter((r) => selected.has(r.id));
  const open = (id: string) => isProductId(id) && router.push(`${BASE}/products/${id}`);
  const results = useRef<HTMLDivElement>(null);
  // The bar goes away: focus that was on it (or nowhere) stays in the list, not the page's start.
  // Focus somewhere else (the search box) is left where it is.
  const keepFocus = () => {
    const at = document.activeElement;
    if (!at || at === document.body || at.closest("[data-bulk-bar]")) {
      results.current?.focus({ preventScroll: true });
    }
  };

  const bulk = useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: "published" | "draft" }) =>
      adminFetch("/admin/products/batch", { method: "POST", body: batchBody(ids, status) }),
    onSuccess: (_answer, { ids, status }) => {
      const T = PRODUCTS.bulk;
      toast({
        variant: "success",
        tone: "dark",
        message: status === "published" ? T.published(ids.length) : T.drafted(ids.length),
      });
      // Only what was sent: rows ticked since then stay ticked.
      setSelected((now) => new Set([...now].filter((id) => !ids.includes(id))));
      keepFocus();
    },
    onError: (e) =>
      toast({
        variant: "error",
        message:
          e instanceof ApiError && e.state === "forbidden"
            ? PRODUCTS.bulk.forbidden
            : e instanceof ApiError && (e.state === "unavailable" || e.status >= 500)
              ? PRODUCTS.bulk.unknown
              : PRODUCTS.bulk.failed,
      }),
    // Saved or not (a timeout may still have saved), the list shows what the shop has now.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["products-overview"] }),
  });

  const onStatus = (status: "published" | "draft") => {
    const ids = picked.map((r) => r.id);
    if (!ids.length) return;
    const gaps = status === "published" ? publishGaps(picked) : [];
    if (gaps.length) setAsk({ ids, gaps });
    else bulk.mutate({ ids, status });
  };

  // A page emptied by the last change (e.g. every draft published): show the last page there is.
  const lastPage = data ? Math.max(1, Math.ceil(data.count / PAGE_SIZE)) : 1;
  const emptied = !!data && !stale && data.products.length === 0 && params.page > lastPage;
  useEffect(() => {
    if (emptied) go({ page: lastPage }, "replace");
  }, [emptied, lastPage]);

  // "/" goes to the search; j and k move through the rows; Enter opens the row they are on.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest(OWN_KEYS)) return;
      if (e.key === "/") {
        e.preventDefault();
        // Selected, so typing replaces the last search.
        searchBox.current?.querySelector("input")?.select();
      } else if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const at = openable.findIndex((r) => r.id === activeId);
        const next = openable[stepRow(at, e.key, openable.length)];
        if (!next) return;
        setActiveId(next.id);
        // The table row or the phone card, whichever is drawn: focus its link, so a screen
        // reader says where it is and Enter opens it.
        const shown = [...document.querySelectorAll<HTMLElement>(`[data-key="${next.id}"]`)].find(
          (el) => el.offsetParent !== null,
        );
        shown?.querySelector<HTMLElement>("a[href]")?.focus();
        shown?.scrollIntoView?.({ block: "nearest" });
      } else if (e.key === "Enter" && activeId) {
        // A focused link, button, box or tab does its own Enter.
        if (target?.closest("a, button, input, [role='tab']")) return;
        e.preventDefault();
        open(activeId);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // The overview refuses the whole list: one sentence, no table, no filters.
  if (overview.error instanceof ApiError && overview.error.state === "forbidden") {
    return (
      <Main>
        <ErrorState state="forbidden" />
      </Main>
    );
  }

  const counts = data?.counts ?? {};
  const tabs = TABS.filter(
    (t) =>
      (canSeeStock || (t !== "low_stock" && t !== "out_of_stock")) &&
      tabShown(t, counts, params.tab),
  );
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
      return (
        <div className={cardClass}>
          <SkeletonTable showPrice={canSeePrices} showStock={canSeeStock} />
        </div>
      );
    }
    if (overview.isError) {
      const state = overview.error instanceof ApiError ? overview.error.state : "error";
      return <ErrorState state={state} onRetry={() => void overview.refetch()} />;
    }
    // Going back to the last page there is (the effect above): no "No products match" meanwhile.
    if (emptied) {
      return (
        <div className={cardClass}>
          <SkeletonTable showPrice={canSeePrices} showStock={canSeeStock} />
        </div>
      );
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
            <button type="button" className={pillClass("secondary")} onClick={() => go(DEFAULTS)}>
              {PRODUCTS.filters.clear}
            </button>
          }
        />
      );
    }
    const totalPages = Math.ceil(data.count / PAGE_SIZE);
    const first = (params.page - 1) * PAGE_SIZE + 1;
    const selection = canBulk
      ? {
          ids: selected,
          toggle: (id: string) =>
            setSelected((now) => {
              const next = new Set(now);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            }),
          setPage: (on: boolean) => setSelected(new Set(on ? openable.map((r) => r.id) : [])),
          disabled: stale || bulk.isPending,
        }
      : undefined;
    return (
      <div
        ref={results}
        tabIndex={-1}
        className={cx(cardClass, "gap-4 outline-none")}
        aria-busy={overview.isFetching}
        onClick={onLinkClick}
      >
        <ProductsTable
          rows={data.products}
          brandNames={brandNames}
          showPrice={data.prices === true}
          showStock={data.stock}
          onOpen={open}
          activeId={activeId}
          selection={selection}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-sm text-fg-secondary">
            {PRODUCTS.paging.showing(
              formatNumber(first),
              formatNumber(first + data.products.length - 1),
              formatNumber(data.count),
            )}
            {/* Phones have no keyboard to speak of. */}
            <span className="text-fg-muted max-md:hidden"> · {PRODUCTS.keys}</span>
          </p>
          {/* Phones: one line, so the arrows never wrap (issue 2400). */}
          {totalPages > 1 ? (
            <nav aria-label={PRODUCTS.paging.label} className="flex items-center gap-2 md:hidden">
              <PhonePage to={params.page - 1} params={params} label={PRODUCTS.paging.previous}>
                <IconChevronLeft size={18} aria-hidden />
              </PhonePage>
              <span className="text-body-sm font-semibold text-fg-primary tabular-nums">
                {PRODUCTS.paging.of(formatNumber(params.page), formatNumber(totalPages))}
              </span>
              <PhonePage
                to={params.page < totalPages ? params.page + 1 : 0}
                params={params}
                label={PRODUCTS.paging.next}
              >
                <IconChevronRight size={18} aria-hidden />
              </PhonePage>
            </nav>
          ) : null}
          <Pagination
            className="max-md:hidden"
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
      <PageHeader
        title={PRODUCTS.title}
        meta={
          data && counts.all !== undefined
            ? PRODUCTS.summary(
                formatNumber(counts.all),
                formatNumber(Math.max(0, counts.all - (counts.unique_content ?? 0))),
              )
            : null
        }
        actions={
          canCreateProducts(permissions) ? (
            <a href="/catalogue/products/new" className={pillClass("primary")}>
              {NEW_PRODUCT.add}
            </a>
          ) : null
        }
      />

      <section aria-label={PRODUCTS.filters.label} className={cardClass}>
        <Filters
          params={params}
          canSeeStock={canSeeStock}
          brands={brands.data?.brands ?? []}
          categories={categories.data?.product_categories ?? []}
          go={go}
          searchBox={searchBox}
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
      </section>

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

      {/* Always there, so the first "1 selected" is announced too (a new live region is not). */}
      <p aria-live="polite" className="sr-only">
        {bulk.isPending
          ? PRODUCTS.bulk.working
          : picked.length
            ? PRODUCTS.bulk.selected(formatNumber(picked.length))
            : ""}
      </p>
      {picked.length > 0 ? (
        <BulkBar
          count={picked.length}
          pending={bulk.isPending}
          onStatus={onStatus}
          onClear={() => {
            setSelected(new Set());
            results.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      <Modal
        open={ask !== null}
        onClose={() => setAsk(null)}
        title={PRODUCT.status.confirmTitle}
        closeLabel={PRODUCT.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={pillClass("secondary")} onClick={() => setAsk(null)}>
              {PRODUCT.status.cancel}
            </button>
            <button
              type="button"
              className={pillClass("primary")}
              onClick={() => {
                // Only what is still ticked on screen: a row that dropped out of a refetch is not sent.
                const still = ask ? ask.ids.filter((id) => picked.some((r) => r.id === id)) : [];
                if (still.length) bulk.mutate({ ids: still, status: "published" });
                setAsk(null);
              }}
            >
              {PRODUCT.status.confirm}
            </button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">{PRODUCTS.bulk.confirmBody}</p>
        <ul className="mt-2 list-disc pl-5 text-body text-fg-primary">
          {ask?.gaps.map(({ gap, count }) => (
            <li key={gap}>{PRODUCTS.bulk.gapCount(PRODUCT.status.gaps[gap], count)}</li>
          ))}
        </ul>
      </Modal>
    </Main>
  );
}

/** A phone pager arrow; `to` 0 (no such page) draws it greyed out. */
function PhonePage({
  to,
  params,
  label,
  children,
}: {
  to: number;
  params: ListParams;
  label: string;
  children: React.ReactNode;
}) {
  const box = "inline-flex size-11 items-center justify-center rounded-full border";
  if (to < 1) {
    return (
      <span aria-hidden className={cx(box, "border-line-default text-fg-muted opacity-50")}>
        {children}
      </span>
    );
  }
  const qs = toSearch({ ...params, page: to });
  return (
    <a
      href={qs ? `${BASE}?${qs}` : BASE}
      aria-label={label}
      className={cx(
        box,
        "border-line-default bg-surface-card text-fg-primary hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      )}
    >
      {children}
    </a>
  );
}

function Main({ children }: { children: React.ReactNode }) {
  // Room at the bottom for the bulk bar, so it never covers the paging.
  return <main className="flex flex-col gap-4 pb-20 md:gap-4.5">{children}</main>;
}

/** B05's dark bar (149:2125): how many are selected and what can be done with them. */
function BulkBar({
  count,
  pending,
  onStatus,
  onClear,
}: {
  count: number;
  pending: boolean;
  onStatus: (status: "published" | "draft") => void;
  onClear: () => void;
}) {
  const T = PRODUCTS.bulk;
  const action =
    "inline-flex min-h-10 items-center rounded-full px-3 text-body-sm font-semibold text-fg-inverse-subtle hover:bg-surface-dark-2 hover:text-fg-inverse focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50";
  return (
    <div
      role="region"
      aria-label={T.label}
      data-bulk-bar
      className="focus-inverse fixed inset-x-3 bottom-4 z-30 max-md:bottom-24 mx-auto flex w-fit flex-wrap items-center gap-1 rounded-full bg-surface-dark py-1.5 pr-1.5 pl-4 shadow-float"
    >
      <p className="mr-1 text-body-sm font-bold text-fg-inverse">
        {pending ? T.working : T.selected(formatNumber(count))}
      </p>
      <button
        type="button"
        className={action}
        disabled={pending}
        onClick={() => onStatus("published")}
      >
        {T.publish}
      </button>
      <button type="button" className={action} disabled={pending} onClick={() => onStatus("draft")}>
        {T.draft}
      </button>
      <button
        type="button"
        className={cx(action, "px-2.5")}
        disabled={pending}
        onClick={onClear}
        aria-label={T.clear}
      >
        <IconX size={16} aria-hidden />
      </button>
    </div>
  );
}

function Filters({
  params,
  canSeeStock,
  brands,
  categories,
  go,
  searchBox,
}: {
  params: ListParams;
  canSeeStock: boolean;
  brands: Brand[];
  categories: Category[];
  go: (next: Partial<ListParams>, how?: "push" | "replace") => void;
  searchBox: React.RefObject<HTMLDivElement | null>;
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

  // "Security › Cameras › Dome": the name to pick, and where it sits beside it.
  const paths = new Map(categoryOptions(categories).map((c) => [c.id, c.label]));
  const categoryList = categoryTree(categories).map((c) => {
    const where = paths.get(c.id)?.split(" › ").slice(0, -1).join(" › ");
    return { value: c.id, label: c.name, meta: where ? PRODUCTS.categoryIn(where) : undefined };
  });

  return (
    <div className="flex flex-wrap items-start gap-4">
      <div ref={searchBox} className="w-full md:w-64">
        <TextField
          type="search"
          label={T.search}
          placeholder={T.searchHelp}
          value={text}
          maxLength={100}
          onValueChange={setText}
          aria-keyshortcuts="/"
        />
      </div>
      <div className="w-full md:w-52">
        <Combobox
          label={T.brand}
          placeholder={T.brandPlaceholder}
          options={brands.map((b) => ({ value: b.id, label: b.name }))}
          value={params.brand || null}
          onChange={(id) => id !== params.brand && go({ brand: id ?? "" })}
          recentKey="products-filter-brand"
        />
      </div>
      <div className="flex w-full flex-col gap-2 md:w-60">
        <Combobox
          label={T.category}
          placeholder={T.categoryAll}
          options={categoryList}
          value={params.category || null}
          onChange={(id) => id !== params.category && go({ category: id ?? "", subcats: true })}
          recentKey="products-filter-category"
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
        <button
          type="button"
          className={pillClass("ghost", "md:mt-7")}
          onClick={() => go({ ...DEFAULTS, tab: params.tab })}
        >
          {T.clear}
        </button>
      ) : null}
    </div>
  );
}
