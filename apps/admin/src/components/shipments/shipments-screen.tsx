"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Button,
  Checkbox,
  Pagination,
  Skeleton,
  Tabs,
  cx,
  formatNumber,
  formatPrice,
} from "@technova/ui";
import { IconX } from "@technova/ui/icons";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useTransition,
  type MouseEvent,
  type ReactNode,
} from "react";
import { isOrderId } from "../../lib/admin-api.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { ORDERS, SCREEN_STATES, SHELL, SHIPMENTS } from "../../lib/messages.ts";
import { oldAdminPage } from "../../lib/nav.ts";
import { dateTime, NO_COURIER, PAGE_SIZE, pageCount, ROW_CAP } from "../../lib/orders.ts";
import {
  codText,
  DEFAULTS,
  isDay,
  isFiltered,
  labelsHref,
  parcelName,
  parseParams,
  printable,
  rangeText,
  shipmentsHref,
  shipmentsPath,
  statusText,
  TABS,
  toSearch,
  trackingHref,
  type Group,
  type ListParams,
  type Shipment,
  type ShipmentsResponse,
} from "../../lib/shipments.ts";
import { OrderDrawer } from "../orders/order-drawer.tsx";
import { Pill, type Tone } from "../orders/pill.tsx";
import { EmptyState, ErrorState } from "../screen-state.tsx";
import {
  Combobox,
  PageHeader,
  ResponsiveTable,
  StatTile,
  TextField,
  cardClass,
  pillClass,
  type Column,
} from "../ui/index.ts";

const S = SHIPMENTS;
const BASE = "/orders/shipments";
const LINK =
  "rounded-md font-bold text-fg-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const TONE: Record<Group, Tone> = {
  waiting: "warning",
  booked: "info",
  on_the_way: "info",
  on_hold: "warning",
  failed: "danger",
  returning: "neutral",
  delivered: "success",
};

/**
 * Shipments (issue 581, B14 176:2543): every packed parcel and where it is, with the cash that is
 * still out and the labels to print. The tab, the filters, the page and the open order live in the
 * URL. Read only: booking, tracking numbers and parcel updates are still in the old admin.
 */
export function ShipmentsScreen({
  permissions,
  storeHost,
}: {
  permissions: readonly string[];
  storeHost: string;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const params = parseParams(new URLSearchParams(search.toString()));
  // Without customers.export the server gives the first ROW_CAP rows and 31 days.
  const limited = !permissions.includes("customers.export");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);
  // From the click on a tab, filter or page until the address says so too.
  const [moving, move] = useTransition();

  const hrefFor = (next: Partial<ListParams>) => shipmentsHref({ ...params, ...next });
  const go = (next: Partial<ListParams>, how: "push" | "replace" = "push") => {
    const now = parseParams(new URLSearchParams(window.location.search));
    move(() => router[how](shipmentsHref({ ...now, page: 1, ...next }), { scroll: false }));
  };

  // A page the server refuses this role (past the first 200 rows) is not asked for.
  const beyondCap = limited && params.page * PAGE_SIZE > ROW_CAP;
  const path = shipmentsPath(params);
  const query = useQuery({
    queryKey: ["shipments", path],
    queryFn: () => adminFetch<ShipmentsResponse>(path),
    placeholderData: keepPreviousData,
    enabled: !beyondCap,
  });

  if (query.error instanceof ApiError && query.error.state === "forbidden") {
    return (
      <Main>
        <ErrorState state="forbidden" />
      </Main>
    );
  }

  const data = beyondCap ? undefined : query.data;
  const rows = data?.shipments ?? [];
  // While the next list loads the old rows are still shown: nothing of them can be chosen.
  const stale = moving || query.isPlaceholderData || query.isError;
  const choosable = stale ? [] : rows.filter(printable);
  const picked = choosable.filter((r) => selected.has(r.id));
  const choose = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  };

  // Paging links are plain links (packages/ui); inside the app they move without a reload.
  const onLinkClick = (e: MouseEvent<HTMLElement>) => {
    const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
    if (!href?.startsWith(`${BASE}?`) && href !== BASE) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    const open = () => router.push(href, { scroll: false });
    // An order opens over the same list: what is chosen there stays.
    const next = parseParams(new URL(href, window.location.origin).searchParams);
    if (shipmentsPath(next) === path) open();
    else move(open);
  };

  const body = () => {
    if (beyondCap) {
      return (
        <EmptyState
          title={S.beyondCap.title}
          description={S.beyondCap.description}
          action={
            <Button variant="secondary" onClick={() => go({ page: 1 })}>
              {S.beyondCap.action}
            </Button>
          }
        />
      );
    }
    if (query.isError) {
      const state = query.error instanceof ApiError ? query.error.state : "error";
      return <ErrorState state={state} onRetry={() => void query.refetch()} />;
    }
    if (!data) return <SkeletonRows />;
    if (rows.length === 0) {
      if (isFiltered(params) || params.page > 1) {
        return (
          <EmptyState
            title={S.noMatch.title}
            description={S.noMatch.description}
            action={
              <Button variant="secondary" onClick={() => go({ ...DEFAULTS, tab: params.tab })}>
                {S.filters.clear}
              </Button>
            }
          />
        );
      }
      return data.counts.all === 0 ? (
        <EmptyState title={S.empty.title} description={S.empty.description} />
      ) : (
        <p className="py-6 text-body text-fg-secondary">{S.emptyTab}</p>
      );
    }
    const first = (params.page - 1) * PAGE_SIZE + 1;
    return (
      <div className="flex flex-col gap-4" aria-busy={query.isFetching} onClick={onLinkClick}>
        <ResponsiveTable
          from="lg"
          className="lg:rounded-3xl lg:border lg:border-line-default lg:bg-surface-card lg:px-2 lg:pb-2 lg:shadow-float"
          caption={S.title}
          columns={columns({
            hrefFor: (id) => hrefFor({ order: id }),
            picked: new Set(picked.map((r) => r.id)),
            all: choosable.length > 0 && picked.length === choosable.length,
            choosable: new Set(choosable.map((r) => r.id)),
            choose,
          })}
          rows={rows}
          rowKey={(r) => r.id}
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
        title={S.title}
        back={{ href: "/orders", label: ORDERS.title }}
        meta={(data && rangeText(data.from, data.to)) || S.meta}
        actions={
          <Link href="/orders/shipments/performance" className={pillClass("secondary")}>
            {S.performance.title}
          </Link>
        }
      />
      <section
        aria-label={S.filters.label}
        className={`${cardClass} md:flex-row md:flex-wrap md:items-start`}
      >
        <Filters params={params} couriers={data?.couriers ?? []} go={go} />
      </section>

      {params.counted ? <Note>{S.countedHelp}</Note> : null}
      {limited ? <Note>{S.rangeHelp}</Note> : null}
      {data?.own_location ? <Note>{S.ownLocation}</Note> : null}
      {data?.capped ? <Note>{S.capped}</Note> : null}
      {data ? <CashTiles cod={data.cod} /> : null}

      <div ref={list}>
        <Tabs
          variant="chip"
          label={S.tabsLabel}
          value={params.tab}
          onChange={(tab) => go({ tab: tab as ListParams["tab"] })}
          items={TABS.map((t) => ({
            id: t,
            label: data ? `${S.tabs[t]} ${formatNumber(data.counts[t] ?? 0)}` : S.tabs[t],
            panel: t === params.tab ? body() : null,
          }))}
        />
      </div>

      <MoreWork permissions={permissions} storeHost={storeHost} />

      {/* Always there, so the first "1 parcel selected" is announced too. */}
      <p role="status" className="sr-only">
        {picked.length ? S.labels.selected(picked.length, formatNumber(picked.length)) : ""}
      </p>
      {picked.length ? (
        <LabelsBar
          rows={picked}
          onClear={(e) => {
            setSelected(new Set());
            // The button goes with the bar. By keyboard (no mouse click), go on at the list's tabs.
            if (e.detail === 0) {
              list.current
                ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
                ?.focus();
            }
          }}
        />
      ) : null}

      <OrderDrawer
        id={params.order}
        row={null}
        permissions={permissions}
        storeHost={storeHost}
        // Back to the same list and page.
        onClose={() => router.replace(hrefFor({ order: "" }), { scroll: false })}
      />
    </Main>
  );
}

function Main({ children }: { children: ReactNode }) {
  // Room at the bottom for the labels' bar, so it never covers the last links.
  return <main className="flex flex-col gap-4.5 pb-44 md:pb-28">{children}</main>;
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p role="note" className="text-body-sm text-fg-secondary">
      {children}
    </p>
  );
}

function Filters({
  params,
  couriers,
  go,
}: {
  params: ListParams;
  couriers: readonly string[];
  go: (next: Partial<ListParams>, how?: "push" | "replace") => void;
}) {
  const T = S.filters;
  // A courier in the URL stays offered while the parcels of the dates do not name it.
  const names = [
    ...new Set([
      ...couriers,
      ...(params.courier && params.courier !== NO_COURIER ? [params.courier] : []),
    ]),
  ];
  return (
    <>
      <div className="w-full md:w-56">
        <Combobox
          label={T.courier}
          placeholder={T.courierAll}
          options={[
            { value: NO_COURIER, label: T.courierNone },
            ...names.map((c) => ({ value: c, label: c })),
          ]}
          value={params.courier || null}
          onChange={(v) => go({ courier: v ?? "" })}
        />
      </div>
      <Day
        label={T.from}
        value={params.from}
        max={params.to}
        onChange={(from) => go({ from }, "replace")}
      />
      <Day
        label={T.to}
        value={params.to}
        min={params.from}
        onChange={(to) => go({ to }, "replace")}
      />
      <Checkbox
        className="md:self-center"
        label={T.counted}
        checked={params.counted}
        onChange={(e) => go({ counted: e.target.checked })}
      />
      {isFiltered(params) ? (
        <Button
          className="md:self-center"
          variant="ghost"
          onClick={() => go({ ...DEFAULTS, tab: params.tab })}
        >
          {T.clear}
        </Button>
      ) : null}
    </>
  );
}

/** A day; the list follows half a second after the last change, so a day can be typed in peace. */
function Day({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (day: string) => void;
}) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  // "Clear filters" and the Back button change it from outside.
  if (value !== shown) {
    setShown(value);
    setText(value);
  }
  // The list is asked once the day stands still, with what the page's address says by then.
  const change = useEffectEvent(onChange);
  useEffect(() => {
    if (text === value || (text !== "" && !isDay(text))) return;
    const timer = setTimeout(() => change(text), 500);
    return () => clearTimeout(timer);
  }, [text, value]);
  return (
    <div className="w-full md:w-44">
      <TextField
        type="date"
        label={label}
        value={text}
        min={min || undefined}
        max={max || undefined}
        onValueChange={setText}
      />
    </div>
  );
}

/** What is still to come in from customers, by the couriers and apart from it by our own team. */
function CashTiles({ cod }: { cod: ShipmentsResponse["cod"] }) {
  const T = S.cash;
  const apart = (unsure: number, tests = 0) =>
    [
      unsure > 0 ? T.unsure(unsure, formatNumber(unsure)) : null,
      tests > 0 ? T.tests(tests, formatNumber(tests)) : null,
    ]
      .filter(Boolean)
      .join(" · ") || undefined;
  const own = cod.own.total > 0 || cod.own.unsure > 0;
  return (
    <section aria-label={T.title} className={cardClass}>
      <div className={cx("grid gap-3", own && "md:grid-cols-2")}>
        <StatTile
          label={T.couriers}
          value={formatPrice(cod.total)}
          hint={apart(cod.unsure, cod.tests)}
        />
        {own ? (
          <StatTile label={T.own} value={formatPrice(cod.own.total)} hint={apart(cod.own.unsure)} />
        ) : null}
      </div>
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
    </section>
  );
}

/** The steps that are not here yet, each only for a role that may do it. */
function MoreWork({
  permissions,
  storeHost,
}: {
  permissions: readonly string[];
  storeHost: string;
}) {
  const T = S.more;
  const old = [
    { text: T.book, right: "orders.fulfil", href: oldAdminPage(storeHost, "/shipments") },
    {
      text: T.cash,
      right: "payments.mark_paid",
      href: oldAdminPage(storeHost, "/cash-on-delivery"),
    },
  ].flatMap(({ text, right, href }) =>
    href && permissions.includes(right) ? [{ text, href }] : [],
  );
  return (
    <section aria-label={T.title} className={cardClass}>
      <h2 className="text-body-lg font-bold text-fg-primary">{T.title}</h2>
      <p className="text-body text-fg-secondary">{T.help}</p>
      <div className="flex flex-wrap gap-2">
        {old.map(({ text, href }) => (
          <a
            key={text}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={pillClass("secondary")}
          >
            {text} <span aria-hidden>{ORDERS.drawer.oldAdminShort}</span>
            <span className="sr-only">
              {ORDERS.drawer.oldAdmin}
              {SHELL.newTab}
            </span>
          </a>
        ))}
        <Link href="/orders?tab=returns" className={pillClass("secondary")}>
          {T.returns}
        </Link>
      </div>
    </section>
  );
}

/** B05's dark bar (149:2125): the labels of the chosen parcels, as a PDF in a new tab. */
function LabelsBar({ rows, onClear }: { rows: Shipment[]; onClear: (e: MouseEvent) => void }) {
  const T = S.labels;
  const action =
    "inline-flex min-h-10 items-center rounded-full px-3 text-body-sm font-semibold text-fg-inverse-subtle hover:bg-surface-dark-2 hover:text-fg-inverse focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
  return (
    <div
      role="region"
      aria-label={T.region}
      className="focus-inverse fixed inset-x-3 bottom-4 z-30 mx-auto flex w-fit flex-wrap items-center gap-1 rounded-3xl bg-surface-dark py-1.5 pr-1.5 pl-4 shadow-float max-md:bottom-24"
    >
      <p className="mr-1 text-body-sm font-bold text-fg-inverse">
        {T.selected(rows.length, formatNumber(rows.length))}
      </p>
      {(["100x150", "a4"] as const).flatMap((size) =>
        (["en", "bn"] as const).map((locale) => (
          <a
            key={`${size}-${locale}`}
            className={action}
            href={labelsHref(rows, size, locale)}
            target="_blank"
            rel="noopener noreferrer"
            // Each print is in the activity log: the second click of a double-click is none.
            onClick={(e) => {
              if (e.detail > 1) e.preventDefault();
            }}
          >
            {size === "a4" ? T.a4 : T.small}
            {locale === "bn" ? ` ${T.bangla}` : ""}
            <span className="sr-only">{SHELL.newTab}</span>
          </a>
        )),
      )}
      <button type="button" className={cx(action, "px-2.5")} onClick={onClear} aria-label={T.clear}>
        <IconX size={16} aria-hidden />
      </button>
      {/* On its own line, without making the bar wider. */}
      <p className="w-0 min-w-full pb-1 text-caption text-fg-inverse-subtle">{T.help}</p>
    </div>
  );
}

type Selecting = {
  hrefFor: (orderId: string) => string;
  picked: ReadonlySet<string>;
  choosable: ReadonlySet<string>;
  all: boolean;
  choose: (ids: string[], on: boolean) => void;
};

/** The list's columns. Below lg each parcel is a card: its order number and status lead it. */
function columns(sel: Selecting): Column<Shipment>[] {
  const C = S.columns;
  return [
    {
      key: "select",
      header: (
        <Checkbox
          className="align-middle"
          label={<span className="sr-only">{S.select.page}</span>}
          checked={sel.all}
          disabled={!sel.choosable.size}
          onChange={(e) => sel.choose([...sel.choosable], e.target.checked)}
        />
      ),
      phone: "lead",
      cell: (r) => (
        <Checkbox
          className="align-middle"
          label={<span className="sr-only">{S.select.row(parcelName(r))}</span>}
          checked={sel.picked.has(r.id)}
          disabled={!sel.choosable.has(r.id)}
          onChange={(e) => sel.choose([r.id], e.target.checked)}
        />
      ),
    },
    {
      key: "parcel",
      header: C.parcel,
      phone: "title",
      cell: (r) =>
        isOrderId(r.order_id) ? (
          <Link
            href={sel.hrefFor(r.order_id)}
            scroll={false}
            className={LINK}
            aria-label={ORDERS.open(parcelName(r))}
          >
            {parcelName(r)}
          </Link>
        ) : (
          <span className="font-bold">{parcelName(r)}</span>
        ),
    },
    { key: "courier", header: C.courier, cell: (r) => <CourierCell r={r} /> },
    {
      key: "customer",
      header: C.customer,
      cell: (r) => (
        <div className="flex flex-col">
          <span className="font-medium">{r.customer ?? "—"}</span>
          <span className="text-body-sm text-fg-secondary">
            {[r.area, r.phone].filter(Boolean).join(" · ")}
          </span>
        </div>
      ),
    },
    {
      key: "cash",
      header: C.cash,
      align: "end",
      cell: (r) => <span className="whitespace-nowrap font-semibold">{codText(r)}</span>,
    },
    {
      key: "status",
      header: C.status,
      cell: (r) => (
        <div className="flex flex-col items-start gap-1">
          <Pill tone={TONE[r.group]}>{statusText(r)}</Pill>
          {r.sandbox ? (
            <Pill tone="warning" title={S.testHelp}>
              {S.test}
            </Pill>
          ) : null}
          {r.booking_unclear ? (
            <>
              <Pill tone="danger">{S.unclear}</Pill>
              <span className="max-w-56 text-body-sm text-fg-secondary">{S.unclearHelp}</span>
            </>
          ) : null}
          {r.raw_status ? (
            <span className="text-body-sm break-words text-fg-secondary">
              {S.courierSays(r.raw_status)}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: "updated",
      header: C.updated,
      cell: (r) => (
        <span className="text-body-sm lg:whitespace-nowrap">{dateTime(r.updated_at)}</span>
      ),
    },
  ];
}

function CourierCell({ r }: { r: Shipment }) {
  const href = trackingHref(r);
  const extra = r.carried_by
    ? S.carriedBy(r.carried_by)
    : r.by_hand && !r.own_delivery
      ? S.byHand
      : null;
  return (
    <div className="flex min-w-0 flex-col items-start">
      <span>{r.courier ?? (r.group === "waiting" ? S.filters.courierNone : "—")}</span>
      {r.tracking_number && href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${S.track(r.tracking_number)}${SHELL.newTab}`}
          className="rounded-md text-body-sm break-all text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {r.tracking_number}
        </a>
      ) : r.tracking_number ? (
        <span className="text-body-sm break-all text-fg-secondary">{r.tracking_number}</span>
      ) : null}
      {extra ? <span className="text-body-sm text-fg-secondary">{extra}</span> : null}
    </div>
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
