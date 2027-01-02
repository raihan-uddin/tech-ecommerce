"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Button, Pagination, Skeleton, cx, formatNumber } from "@technova/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type MouseEvent } from "react";
import { isBrandId } from "../../lib/admin-api.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import {
  PAGE_SIZE,
  listPath,
  parseParams,
  productsHref,
  toSearch,
  type Brand,
  type ListParams,
} from "../../lib/brands.ts";
import { BRANDS, SCREEN_STATES } from "../../lib/messages.ts";
import { EmptyState, ErrorState } from "../screen-state.tsx";
import {
  PageHeader,
  ResponsiveTable,
  TextField,
  cardClass,
  pillClass,
  type Column,
} from "../ui/index.ts";
import { BrandLogo } from "./brand-logo.tsx";

const BASE = "/catalogue/brands";
const LINK =
  "rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Catalogue → Brands (issue 394, the list look of A04 143:2): logo, name, address, products,
 * order and whether the shop shows it. The search and the page are in the URL; the API searches
 * and orders (order number, then name).
 */
export function BrandsList({ canEdit }: { canEdit: boolean }) {
  const router = useRouter();
  const search = useSearchParams();
  const params = parseParams(new URLSearchParams(search.toString()));
  const [text, setText] = useState(params.q);

  const go = (next: Partial<ListParams>, how: "push" | "replace" = "push") => {
    const now = parseParams(new URLSearchParams(window.location.search));
    const qs = toSearch({ ...now, page: 1, ...next });
    router[how](qs ? `${BASE}?${qs}` : BASE, { scroll: false });
  };

  // Back and Forward bring their own search text.
  useEffect(() => {
    setText((now) => (now.trim().slice(0, 100) === params.q ? now : params.q));
  }, [params.q]);
  useEffect(() => {
    const q = text.trim().slice(0, 100);
    if (q === parseParams(new URLSearchParams(window.location.search)).q) return;
    const timer = setTimeout(() => go({ q }, "replace"), 300);
    return () => clearTimeout(timer);
    // `go` reads the URL itself; only the text matters here.
  }, [text]);

  const path = listPath(params);
  const list = useQuery({
    queryKey: ["brands", "screen", path],
    queryFn: () => adminFetch<{ brands: Brand[]; count: number }>(path),
    placeholderData: keepPreviousData,
  });

  // An address past the end (an old link, brands deleted since) opens the last page instead.
  const pages = list.data ? Math.max(1, Math.ceil(list.data.count / PAGE_SIZE)) : null;
  const past = pages !== null && !list.isPlaceholderData && params.page > pages;
  useEffect(() => {
    if (past) go({ page: pages }, "replace");
    // `go` reads the URL itself.
  }, [past, pages]);

  // Paging links are plain links (packages/ui); inside the app they move without a reload.
  const onLinkClick = (e: MouseEvent<HTMLElement>) => {
    const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
    if (!href?.startsWith(`${BASE}?`) && href !== BASE) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    router.push(href, { scroll: false });
  };

  const data = list.data;
  const body = () => {
    if (list.isError) {
      const state = list.error instanceof ApiError ? list.error.state : "error";
      return <ErrorState state={state} onRetry={() => void list.refetch()} />;
    }
    if (!data || past) return <SkeletonRows />;
    if (data.count === 0 && !params.q) {
      return <EmptyState title={BRANDS.empty.title} description={BRANDS.empty.description} />;
    }
    if (data.brands.length === 0) {
      return (
        <EmptyState
          title={BRANDS.noMatch.title}
          description={BRANDS.noMatch.description}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setText("");
                go({ q: "" });
              }}
            >
              {BRANDS.clear}
            </Button>
          }
        />
      );
    }
    const first = (params.page - 1) * PAGE_SIZE + 1;
    return (
      <div className={cx(cardClass, "gap-4")} aria-busy={list.isFetching} onClick={onLinkClick}>
        <ResponsiveTable
          caption={BRANDS.title}
          columns={COLUMNS}
          rows={data.brands}
          rowKey={(b) => b.id}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-sm text-fg-secondary">
            {BRANDS.paging.showing(
              formatNumber(first),
              formatNumber(first + data.brands.length - 1),
              formatNumber(data.count),
            )}
          </p>
          <Pagination
            page={params.page}
            totalPages={pages ?? 1}
            basePath={BASE}
            query={toSearch({ ...params, page: 1 })}
            label={BRANDS.paging.label}
            previousLabel={BRANDS.paging.previous}
            nextLabel={BRANDS.paging.next}
            pageLabel={BRANDS.paging.page}
          />
        </div>
      </div>
    );
  };

  return (
    <main className="flex flex-col gap-4">
      <PageHeader
        title={BRANDS.title}
        meta={
          data && !params.q
            ? `${BRANDS.summary(formatNumber(data.count))} · ${BRANDS.intro}`
            : BRANDS.intro
        }
        actions={
          <>
            <a href="/catalogue" className={pillClass("secondary")}>
              {BRANDS.products}
            </a>
            {canEdit ? (
              <a href={`${BASE}/new`} className={pillClass("primary")}>
                {BRANDS.add}
              </a>
            ) : null}
          </>
        }
      />
      <div className="w-full md:w-72">
        <TextField
          type="search"
          label={BRANDS.search}
          placeholder={BRANDS.searchHelp}
          value={text}
          autoComplete="off"
          onValueChange={setText}
        />
      </div>
      {body()}
    </main>
  );
}

const C = BRANDS.columns;
const COLUMNS: readonly Column<Brand>[] = [
  {
    key: "logo",
    header: <span className="sr-only">{BRANDS.details.logo}</span>,
    phone: "lead",
    cell: (b) => <BrandLogo src={b.logo_url} />,
  },
  {
    key: "brand",
    header: C.brand,
    phone: "title",
    cell: (b) =>
      isBrandId(b.id) ? (
        <Link href={`${BASE}/${b.id}`} className={cx(LINK, "font-semibold text-fg-primary")}>
          {b.name}
        </Link>
      ) : (
        <span className="font-semibold">{b.name}</span>
      ),
  },
  {
    key: "handle",
    header: C.handle,
    phone: "meta",
    cell: (b) => <span className="break-all text-fg-secondary">/brand/{b.handle}</span>,
  },
  {
    key: "products",
    header: C.products,
    align: "end",
    cell: (b) =>
      b.product_count === undefined ? (
        "—"
      ) : (
        <Link href={productsHref(b.id)} className={cx(LINK, "text-brand-primary-text")}>
          {formatNumber(b.product_count)}
          <span className="sr-only">
            {" "}
            {C.products}: {b.name}
          </span>
        </Link>
      ),
  },
  { key: "order", header: C.order, align: "end", cell: (b) => formatNumber(b.rank) },
  {
    key: "status",
    header: C.status,
    phone: "tag",
    cell: (b) => <ShownPill shown={b.is_active} />,
  },
];

/** B · Modern's pill (B11 150:2477), as in the products table. */
export function ShownPill({ shown }: { shown: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-caption font-semibold",
        shown
          ? "bg-status-success-soft text-status-success-text"
          : "bg-surface-page text-fg-secondary",
      )}
    >
      {shown ? BRANDS.shown : BRANDS.hidden}
    </span>
  );
}

function SkeletonRows() {
  return (
    <div role="status" className={cx(cardClass, "gap-3")}>
      <span className="sr-only">{SCREEN_STATES.loading}</span>
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}
