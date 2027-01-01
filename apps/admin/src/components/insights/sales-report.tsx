"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Input, Select, cx, formatDate, formatNumber, formatPrice } from "@technova/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import {
  MAX_DAYS,
  PERIODS,
  STATUSES,
  change,
  daysIn,
  parseRange,
  periodOf,
  periodRange,
  reportCsv,
  reportPath,
  type Period,
  type Range,
  type SalesReport,
  type TopRow,
} from "../../lib/insights.ts";
import { INSIGHTS } from "../../lib/messages.ts";
import { QueryView } from "../screen-state.tsx";
import { PageHeader, ResponsiveTable, cardClass, pillClass, type Column } from "../ui/index.ts";

const BASE = "/insights";
const T = INSIGHTS;

/**
 * Insights (issue 452): the sales of a period against the period before, orders by status, and
 * the top products and brands, all as GET /admin/insights/sales answers them. The period lives in
 * the address; without one the server's default (the last 30 days) is shown.
 */
export function SalesReportScreen() {
  const router = useRouter();
  const search = useSearchParams();
  const range = parseRange(new URLSearchParams(search.toString()));
  const path = reportPath(range);
  const report = useQuery({
    queryKey: ["insights-sales", path],
    queryFn: () => adminFetch<SalesReport>(path),
    placeholderData: keepPreviousData,
  });
  const data = report.data;
  const go = (next: Range) =>
    router.push(`${BASE}?${new URLSearchParams(next).toString()}`, { scroll: false });

  return (
    <main className="flex flex-col gap-4">
      <PageHeader
        title={T.title}
        meta={
          data
            ? T.meta(
                formatDate(data.from),
                formatDate(data.to),
                formatDate(data.previous.from),
                formatDate(data.previous.to),
              )
            : undefined
        }
        actions={
          <button
            type="button"
            className={pillClass("primary")}
            disabled={!data || report.isPlaceholderData}
            onClick={() => data && download(data)}
          >
            {T.download}
          </button>
        }
      />
      <PeriodFilter shown={data ? { from: data.from, to: data.to } : range} go={go} />
      <QueryView query={report}>
        {(r) => (
          <div className="flex flex-col gap-4" aria-busy={report.isFetching}>
            <Tiles r={r} />
            <div className="grid gap-4 lg:grid-cols-2">
              <Top title={T.products.title} name={T.products.name} rows={r.top_products} />
              <Top title={T.brands.title} name={T.brands.name} rows={r.top_brands} brands />
            </div>
            <ByStatus r={r} />
          </div>
        )}
      </QueryView>
    </main>
  );
}

function download(r: SalesReport) {
  const csv = reportCsv(r, {
    ...T.csv,
    orders: T.tiles.orders,
    revenue: T.revenue,
    average: T.tiles.average,
    status: T.status.title,
    statuses: T.status.names,
    products: T.products.title,
    brands: T.brands.title,
    units: T.units,
    noBrand: T.brands.noBrand,
    noName: T.products.noName,
  });
  // A byte order mark, so a spreadsheet reads the names as UTF-8 (Bangla, ৳).
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = T.fileName(r.from, r.to);
  a.click();
  URL.revokeObjectURL(url);
}

function PeriodFilter({ shown, go }: { shown: Range | null; go: (r: Range) => void }) {
  const F = T.filters;
  const [custom, setCustom] = useState<Range | null>(null);
  const period: Period = custom ? "custom" : shown ? periodOf(shown) : "30";
  const dates = custom ?? shown ?? periodRange("30");
  const problem =
    dates.from > dates.to
      ? F.reversed
      : daysIn(dates) > MAX_DAYS
        ? F.tooLong(formatNumber(MAX_DAYS))
        : null;
  const setDate = (key: keyof Range, value: string) => {
    const next = { ...dates, [key]: value };
    setCustom(next);
    if (next.from && next.to && next.from <= next.to && daysIn(next) <= MAX_DAYS) go(next);
  };
  return (
    <section aria-label={F.label} className={cx(cardClass, "flex-row flex-wrap items-start gap-4")}>
      <Select
        className="w-full md:w-52"
        label={F.period}
        value={period}
        options={PERIODS.map((p) => ({ value: p, label: F.periods[p] }))}
        onChange={(e) => {
          const p = e.target.value as Period;
          if (p === "custom") return setCustom(dates);
          setCustom(null);
          go(periodRange(p));
        }}
      />
      {period === "custom" ? (
        <>
          <Input
            className="w-full md:w-44"
            type="date"
            label={F.from}
            value={dates.from}
            max={dates.to}
            onChange={(e) => setDate("from", e.target.value)}
          />
          <Input
            className="w-full md:w-44"
            type="date"
            label={F.to}
            value={dates.to}
            min={dates.from}
            onChange={(e) => setDate("to", e.target.value)}
            error={problem ?? undefined}
          />
        </>
      ) : null}
    </section>
  );
}

function Change({ now, before, money }: { now: number; before: number; money?: boolean }) {
  const pct = change(now, before);
  const shown = money ? formatPrice(before) : formatNumber(before);
  const text =
    pct === null
      ? T.change.none
      : pct > 0
        ? T.change.up(formatNumber(pct), shown)
        : pct < 0
          ? T.change.down(formatNumber(-pct), shown)
          : T.change.same(shown);
  const tone =
    pct === null || pct === 0
      ? "bg-line-strong"
      : pct > 0
        ? "bg-status-success"
        : "bg-status-danger";
  return (
    <span className="flex items-baseline gap-1.5 text-caption font-semibold text-fg-secondary">
      <span aria-hidden className={cx("size-2 shrink-0 rounded-full", tone)} />
      <span className="min-w-0">{text}</span>
    </span>
  );
}

function Tiles({ r }: { r: SalesReport }) {
  const tiles = [
    { key: "orders", label: T.tiles.orders, value: formatNumber(r.current.orders), money: false },
    { key: "revenue", label: T.tiles.revenue, value: formatPrice(r.current.revenue), money: true },
    { key: "average", label: T.tiles.average, value: formatPrice(r.current.average), money: true },
  ] as const;
  return (
    <section aria-label={T.tiles.label} className="flex flex-col gap-2">
      <div className="grid gap-3 sm:grid-cols-3">
        {tiles.map((t) => (
          <div
            key={t.key}
            className="flex min-w-0 flex-col gap-2 rounded-3xl bg-surface-card p-4 shadow-float md:p-5"
          >
            <span className="text-caption font-medium text-fg-muted">{t.label}</span>
            <span className="text-h2 font-extrabold text-fg-primary tabular-nums md:text-title">
              {t.value}
            </span>
            <Change now={r.current[t.key]} before={r.before[t.key]} money={t.money} />
          </div>
        ))}
      </div>
      <p className="text-caption text-fg-muted">{T.help}</p>
    </section>
  );
}

function Top({
  title,
  name,
  rows,
  brands,
}: {
  title: string;
  name: string;
  rows: TopRow[];
  brands?: boolean;
}) {
  const columns: readonly Column<TopRow>[] = [
    {
      key: "name",
      header: name,
      phone: "title",
      cell: (row) =>
        row.name ?? (
          <span className="text-fg-muted">{brands ? T.brands.noBrand : T.products.noName}</span>
        ),
    },
    {
      key: "units",
      header: T.units,
      align: "end",
      cell: (row) => <span className="tabular-nums">{formatNumber(row.units)}</span>,
    },
    {
      key: "revenue",
      header: T.revenue,
      align: "end",
      phone: "aside",
      cell: (row) => <span className="font-semibold tabular-nums">{formatPrice(row.revenue)}</span>,
    },
  ];
  return (
    <section aria-label={title} className={cardClass}>
      <h2 className="text-body-lg font-bold text-fg-primary">{title}</h2>
      {rows.length ? (
        <ResponsiveTable
          caption={title}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id ?? "none"}
        />
      ) : (
        <p className="text-body-sm text-fg-muted">{T.emptyTop}</p>
      )}
    </section>
  );
}

function ByStatus({ r }: { r: SalesReport }) {
  const most = Math.max(1, ...STATUSES.map((s) => r.by_status[s] ?? 0));
  return (
    <section aria-label={T.status.title} className={cardClass}>
      <h2 className="text-body-lg font-bold text-fg-primary">{T.status.title}</h2>
      <p className="text-caption text-fg-muted">{T.status.help}</p>
      <ul className="flex flex-col gap-3">
        {STATUSES.map((s) => {
          const n = r.by_status[s] ?? 0;
          return (
            <li key={s} className="flex flex-col gap-1.5">
              <span className="flex items-baseline justify-between gap-2 text-body-sm">
                <span className="font-medium text-fg-secondary">{T.status.names[s]}</span>
                <span className="font-bold text-fg-primary tabular-nums">{formatNumber(n)}</span>
              </span>
              <span aria-hidden className="h-2 w-full overflow-hidden rounded-full bg-surface-tile">
                <span
                  className={cx(
                    "block h-full rounded-full",
                    s === "cancelled" ? "bg-line-strong" : "bg-brand-primary",
                  )}
                  style={{ width: `${(n / most) * 100}%` }}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
