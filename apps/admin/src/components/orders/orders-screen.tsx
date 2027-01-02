"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Button,
  Input,
  cx,
  Pagination,
  Skeleton,
  Tabs,
  formatNumber,
  formatPrice,
} from "@technova/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type MouseEvent } from "react";
import { isOrderId } from "../../lib/admin-api.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { ORDERS, SCREEN_STATES } from "../../lib/messages.ts";
import {
  COD_CALLS,
  DEFAULTS,
  DELIVERIES,
  NO_COURIER,
  PAGE_SIZE,
  PAYMENTS,
  ROW_CAP,
  SEARCH_LIMIT,
  TABS,
  ageText,
  courierCell,
  dayText,
  isFiltered,
  itemsLine,
  orderNumber,
  pageCount,
  parseParams,
  queuePath,
  searchPath,
  toSearch,
  type ListParams,
  type QueueResponse,
  type QueueRow,
  type SearchHit,
} from "../../lib/orders.ts";
import { EmptyState, ErrorState } from "../screen-state.tsx";
import {
  Combobox,
  PageHeader,
  ResponsiveTable,
  cardClass,
  pillClass,
  type Column,
} from "../ui/index.ts";
import { OrderDrawer } from "./order-drawer.tsx";
import { PaidPill } from "./paid-pill.tsx";
import { Pill, STATUS_TONE } from "./pill.tsx";

const BASE = "/orders";
const LINK =
  "rounded-md font-bold text-fg-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Orders (issue 2360, B05 Order Pipeline 149:2125): the stages as tabs with their counts, the
 * queue's filters, and a drawer with the whole order. The tab, the filters, the page and the open
 * order live in the URL, so a link shows the same. The search text does not: it holds names and
 * phone numbers, which would stay in the browser's history. Read only: every step that changes
 * an order opens the old admin (OrderDrawer).
 */
export function OrdersScreen({
  permissions,
  storeHost,
}: {
  permissions: readonly string[];
  storeHost: string;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const params = parseParams(new URLSearchParams(search.toString()));
  // Without customers.export the queue reads the first ROW_CAP rows and 31 days (server: query.ts).
  const limited = !permissions.includes("customers.export");

  const hrefFor = (next: Partial<ListParams>) => {
    const qs = toSearch({ ...params, ...next });
    return qs ? `${BASE}?${qs}` : BASE;
  };
  // From the URL as it is now, so a search that lands after a tab click keeps the tab.
  const go = (next: Partial<ListParams>, how: "push" | "replace" = "push") => {
    const now = parseParams(new URLSearchParams(window.location.search));
    const qs = toSearch({ ...now, page: 1, ...next });
    router[how](qs ? `${BASE}?${qs}` : BASE, { scroll: false });
  };

  const [q, setQ] = useState("");
  // A page the server refuses this role (past the first 200 rows) is not asked for.
  const beyondCap = limited && params.page * PAGE_SIZE > ROW_CAP;
  const path = queuePath(params);
  const queue = useQuery({
    queryKey: ["order-queue", path],
    queryFn: () => adminFetch<QueueResponse>(path),
    placeholderData: keepPreviousData,
    enabled: !beyondCap,
  });
  const found = useQuery({
    queryKey: ["order-search", q],
    queryFn: () => adminFetch<{ orders: SearchHit[]; count: number }>(searchPath(q)),
    enabled: q.length > 0,
  });

  // The queue refuses the whole list: one sentence, no table, no filters.
  if (queue.error instanceof ApiError && queue.error.state === "forbidden") {
    return (
      <Main>
        <ErrorState state="forbidden" />
      </Main>
    );
  }

  const data = queue.data;
  const counts = data?.counts;
  const rows = data?.orders ?? [];
  const drawerRow = rows.find((r) => r.id === params.order) ?? null;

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
    if (beyondCap) {
      return (
        <EmptyState
          title={ORDERS.beyondCap.title}
          description={ORDERS.beyondCap.description}
          action={
            <Button variant="secondary" onClick={() => go({ page: 1 })}>
              {ORDERS.beyondCap.action}
            </Button>
          }
        />
      );
    }
    if (queue.isError) {
      const state = queue.error instanceof ApiError ? queue.error.state : "error";
      return <ErrorState state={state} onRetry={() => void queue.refetch()} />;
    }
    if (!data) return <SkeletonRows />;
    if (!isFiltered(params) && data.counts.all === 0) {
      return <EmptyState title={ORDERS.empty.title} description={ORDERS.empty.description} />;
    }
    if (rows.length === 0 && !isFiltered(params) && params.page === 1) {
      return <p className="py-6 text-body text-fg-secondary">{ORDERS.emptyTab}</p>;
    }
    if (rows.length === 0) {
      return (
        <EmptyState
          title={ORDERS.noMatch.title}
          description={ORDERS.noMatch.description}
          action={
            <Button variant="secondary" onClick={() => go({ ...DEFAULTS, tab: params.tab })}>
              {ORDERS.filters.clear}
            </Button>
          }
        />
      );
    }
    const first = (params.page - 1) * PAGE_SIZE + 1;
    return (
      <div className="flex flex-col gap-4" aria-busy={queue.isFetching} onClick={onLinkClick}>
        <ResponsiveTable
          className="lg:rounded-3xl lg:border lg:border-line-default lg:bg-surface-card lg:px-2 lg:pb-2 lg:shadow-float"
          caption={ORDERS.title}
          columns={columns(params.tab === "all", (id) => hrefFor({ order: id }))}
          rows={rows}
          rowKey={(r) => r.id}
          from="lg"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-sm text-fg-secondary">
            {ORDERS.paging.showing(
              formatNumber(first),
              formatNumber(first + rows.length - 1),
              formatNumber(data.count),
            )}
          </p>
          <Pagination
            page={params.page}
            totalPages={pageCount(data.count, limited)}
            basePath={BASE}
            query={toSearch({ ...params, page: 1, order: "" })}
            label={ORDERS.paging.label}
            previousLabel={ORDERS.paging.previous}
            nextLabel={ORDERS.paging.next}
            pageLabel={ORDERS.paging.page}
          />
        </div>
      </div>
    );
  };

  return (
    <Main>
      <PageHeader
        title={ORDERS.title}
        meta={
          data?.from && data.to ? (
            <>
              {ORDERS.range(dayText(data.from), dayText(data.to))}
              {limited ? <span className="block text-body-sm">{ORDERS.rangeHelp}</span> : null}
            </>
          ) : (
            ORDERS.meta
          )
        }
      />

      <section
        aria-label={ORDERS.filters.label}
        className={`${cardClass} md:flex-row md:flex-wrap md:items-end`}
      >
        <FindOrder value={q} onChange={setQ} />
        <Filters params={params} couriers={data?.couriers ?? []} disabled={q.length > 0} go={go} />
      </section>

      {q ? (
        <SearchResults
          query={found}
          hrefFor={(id) => hrefFor({ order: id })}
          onClear={() => setQ("")}
        />
      ) : (
        <>
          {data?.capped ? (
            <p role="note" className="text-body-sm text-status-warning-text">
              {ORDERS.capped}
            </p>
          ) : null}
          <Tabs
            variant="chip"
            label={ORDERS.tabsLabel}
            value={params.tab}
            onChange={(tab) => go({ tab: tab as ListParams["tab"] })}
            items={TABS.map((t) => ({
              id: t,
              label: counts ? `${ORDERS.tabs[t]} ${formatNumber(counts[t] ?? 0)}` : ORDERS.tabs[t],
              panel: t === params.tab ? body() : null,
            }))}
          />
        </>
      )}

      <OrderDrawer
        id={params.order}
        row={drawerRow}
        permissions={permissions}
        storeHost={storeHost}
        // Back to the same list and page.
        onClose={() => router.replace(hrefFor({ order: "" }), { scroll: false })}
      />
    </Main>
  );
}

function Main({ children }: { children: React.ReactNode }) {
  return <main className="flex flex-col gap-4.5">{children}</main>;
}

/** The queue's columns. Below lg each row is a card: the order number and age lead it. */
function columns(showStage: boolean, hrefFor: (id: string) => string): Column<QueueRow>[] {
  const C = ORDERS.columns;
  const list: (Column<QueueRow> | null)[] = [
    {
      key: "order",
      header: C.order,
      phone: "title",
      cell: (r) => (
        <div className="flex min-w-40 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            {isOrderId(r.id) ? (
              <Link
                href={hrefFor(r.id)}
                scroll={false}
                className={LINK}
                aria-label={ORDERS.open(orderNumber(r.display_id))}
              >
                {orderNumber(r.display_id)}
              </Link>
            ) : (
              <span className="font-bold">{orderNumber(r.display_id)}</span>
            )}
            {r.stock_short ? (
              <Pill tone="danger" title={ORDERS.stockShortHelp}>
                {ORDERS.stockShort}
              </Pill>
            ) : null}
            <span className="lg:hidden">
              <Pill title={ORDERS.age.label(ageText(r.created_at))}>{ageText(r.created_at)}</Pill>
            </span>
          </span>
          <span className="line-clamp-1 text-body-sm font-normal text-fg-secondary">
            {itemsLine(r.items)}
          </span>
        </div>
      ),
    },
    {
      key: "customer",
      header: C.customer,
      cell: (r) => (
        <div className="flex min-w-32 flex-col">
          <span className="font-medium">{r.customer ?? "—"}</span>
          <span className="text-body-sm text-fg-secondary">
            {[r.district, r.phone].filter(Boolean).join(" · ")}
          </span>
        </div>
      ),
    },
    {
      key: "total",
      header: C.total,
      align: "end",
      cell: (r) => <span className="font-extrabold whitespace-nowrap">{formatPrice(r.total)}</span>,
    },
    {
      key: "payment",
      header: C.payment,
      cell: (r) => (
        <span className="flex flex-wrap gap-1.5">
          <Pill title={ORDERS.payment[r.payment]}>{ORDERS.paymentShort[r.payment]}</Pill>
          <PaidPill row={r} />
          {r.payment === "cod" && r.status === "new" ? (
            <Pill
              tone={
                r.cod_call === "confirmed"
                  ? "success"
                  : r.cod_call === "cancel_requested"
                    ? "danger"
                    : "warning"
              }
            >
              {ORDERS.codCall[r.cod_call ?? "none"]}
            </Pill>
          ) : null}
        </span>
      ),
    },
    {
      key: "delivery",
      header: C.delivery,
      // B05's card is short: the courier line says enough. So it does on a small laptop in the tab
      // of all orders, which has the status column too.
      phone: "hide",
      ...(showStage ? { wide: true as const } : {}),
      cell: (r) => <span className="whitespace-nowrap">{ORDERS.delivery[r.delivery]}</span>,
    },
    {
      key: "courier",
      header: C.courier,
      cell: (r) => <span className="text-body-sm">{courierCell(r) || "—"}</span>,
    },
    showStage
      ? {
          key: "status",
          header: C.status,
          cell: (r) => <Pill tone={STATUS_TONE[r.status]}>{ORDERS.status[r.status]}</Pill>,
        }
      : null,
    {
      key: "age",
      header: C.age,
      align: "end",
      // On the card the age sits next to the order number.
      phone: "hide",
      cell: (r) => (
        <Pill title={ORDERS.age.label(ageText(r.created_at))}>{ageText(r.created_at)}</Pill>
      ),
    },
  ];
  return list.filter((c): c is Column<QueueRow> => c !== null);
}

/** Search: the text is sent 300 ms after the last key, and kept in this page only. */
function FindOrder({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  // "Back to the list" empties it from outside.
  if (value !== shown) {
    setShown(value);
    if (value !== text.trim()) setText(value);
  }
  useEffect(() => {
    const wanted = text.trim().slice(0, 100);
    if (wanted === value) return;
    const timer = setTimeout(() => onChange(wanted), 300);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);
  return (
    <Input
      className="w-full md:w-72"
      type="search"
      label={ORDERS.search.label}
      placeholder={ORDERS.search.placeholder}
      value={text}
      maxLength={100}
      onChange={(e) => setText(e.target.value)}
    />
  );
}

function Filters({
  params,
  couriers,
  disabled,
  go,
}: {
  params: ListParams;
  couriers: readonly string[];
  /** While a search is shown. */
  disabled: boolean;
  go: (next: Partial<ListParams>) => void;
}) {
  const T = ORDERS.filters;
  // A courier in the URL stays offered while the list of the date range does not name it.
  const courierNames = [
    ...new Set([
      ...couriers,
      ...(params.courier && params.courier !== NO_COURIER ? [params.courier] : []),
    ]),
  ];
  // Phones: the filters fold away behind one button (B05's "Filters" pill).
  const [open, setOpen] = useState(false);
  const chosen = [params.payment, params.delivery, params.courier, params.codCall].filter(
    Boolean,
  ).length;
  return (
    <>
      <button
        type="button"
        className={pillClass("secondary", "self-start md:hidden")}
        aria-expanded={open}
        aria-controls="order-filters"
        onClick={() => setOpen(!open)}
      >
        {chosen ? T.toggleCount(formatNumber(chosen)) : T.toggle}
      </button>
      <div
        id="order-filters"
        className={cx(
          open ? "flex" : "hidden",
          "flex-col gap-3.5 md:flex md:flex-row md:flex-wrap md:items-end",
        )}
      >
        <div className="w-full md:w-48">
          <Combobox
            label={T.payment}
            placeholder={T.paymentAll}
            disabled={disabled}
            options={PAYMENTS.map((p) => ({ value: p, label: ORDERS.payment[p] }))}
            value={params.payment || null}
            onChange={(v) => go({ payment: (v ?? "") as ListParams["payment"] })}
          />
        </div>
        <div className="w-full md:w-48">
          <Combobox
            label={T.delivery}
            placeholder={T.deliveryAll}
            disabled={disabled}
            options={DELIVERIES.map((d) => ({ value: d, label: ORDERS.delivery[d] }))}
            value={params.delivery || null}
            onChange={(v) => go({ delivery: (v ?? "") as ListParams["delivery"] })}
          />
        </div>
        <div className="w-full md:w-48">
          <Combobox
            label={T.courier}
            placeholder={T.courierAll}
            disabled={disabled}
            options={[
              { value: NO_COURIER, label: ORDERS.courier.none },
              ...courierNames.map((c) => ({ value: c, label: c })),
            ]}
            value={params.courier || null}
            onChange={(v) => go({ courier: v ?? "" })}
          />
        </div>
        <div className="w-full md:w-48">
          <Combobox
            label={T.codCall}
            placeholder={T.codCallAll}
            disabled={disabled}
            options={COD_CALLS.map((c) => ({ value: c, label: ORDERS.codCall[c] }))}
            value={params.codCall || null}
            onChange={(v) => go({ codCall: (v ?? "") as ListParams["codCall"] })}
          />
        </div>
        {isFiltered(params) && !disabled ? (
          <Button variant="ghost" onClick={() => go({ ...DEFAULTS, tab: params.tab })}>
            {T.clear}
          </Button>
        ) : null}
      </div>
    </>
  );
}

function SearchResults({
  query,
  hrefFor,
  onClear,
}: {
  query: ReturnType<typeof useQuery<{ orders: SearchHit[]; count: number }>>;
  hrefFor: (id: string) => string;
  onClear: () => void;
}) {
  const S = ORDERS.search;
  if (query.isError) {
    const state = query.error instanceof ApiError ? query.error.state : "error";
    return <ErrorState state={state} onRetry={() => void query.refetch()} />;
  }
  if (!query.data) return <SkeletonRows />;
  const hits = query.data.orders;
  return (
    <section aria-label={S.results(formatNumber(query.data.count))} className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-body font-bold text-fg-primary">
          {S.results(formatNumber(query.data.count))}
        </h2>
        <Button variant="ghost" onClick={onClear}>
          {S.clear}
        </Button>
      </div>
      {hits.length === 0 ? (
        <p className="text-body text-fg-secondary">{S.none}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line-default">
          {hits.map((h) => {
            const name = [h.shipping_address?.first_name, h.shipping_address?.last_name]
              .filter(Boolean)
              .join(" ");
            return (
              <li key={h.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                {isOrderId(h.id) ? (
                  <Link
                    href={hrefFor(h.id)}
                    scroll={false}
                    className={LINK}
                    aria-label={ORDERS.open(orderNumber(h.display_id))}
                  >
                    {orderNumber(h.display_id)}
                  </Link>
                ) : (
                  <span className="font-bold">{orderNumber(h.display_id)}</span>
                )}
                <span className="min-w-0 flex-1 text-body text-fg-primary">
                  {[name, h.shipping_address?.city].filter(Boolean).join(" · ") || "—"}
                </span>
                <span className="font-extrabold">{formatPrice(h.total)}</span>
                <Pill>{ageText(h.created_at)}</Pill>
              </li>
            );
          })}
        </ul>
      )}
      {query.data.count > SEARCH_LIMIT ? (
        <p className="text-body-sm text-fg-secondary">{S.more(formatNumber(SEARCH_LIMIT))}</p>
      ) : null}
    </section>
  );
}

function SkeletonRows() {
  return (
    <div role="status" className={cardClass}>
      <span className="sr-only">{SCREEN_STATES.loading}</span>
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}
