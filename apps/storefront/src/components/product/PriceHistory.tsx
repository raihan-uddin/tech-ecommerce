"use client";

import { cx, formatPrice } from "@technova/ui";
import { useState, type ReactNode } from "react";
import {
  historyChart,
  RANGES,
  tickLabel,
  type PriceHistoryRecord,
  type Range,
} from "../../lib/catalog/price-history.ts";

export interface PriceHistoryLabels {
  title: string;
  /** Range pill by number of days: "30 days". */
  days: Record<Range, string>;
  range: string;
  /** "Lowest in this period: {price} on {date}. Today: {today}." with the three placeholders. */
  summary: string;
  /** Screen-reader table: caption and column names. */
  changes: string;
  date: string;
  price: string;
}

/** "5 Sep" in Dhaka: Bangla month names on bn, Latin digits on both. */
function dayMonth(at: number, locale: string, year = false) {
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "Asia/Dhaka",
  }).format(at);
}

/**
 * Price history (T-03 198:3641; issue 905): the recorded changes of the single-unit price over
 * 30, 90 or 180 days as a step line, the lowest price marked. Only real points are drawn; the
 * page shows this card only when there are at least two. `now` comes from the server so the
 * first render and hydration agree. Card padding 28, radius 16; the chart is 180 high with the
 * axis labels in a left gutter and a row below.
 */
export function PriceHistory({
  points,
  now,
  locale,
  labels,
  className,
  children,
}: {
  points: PriceHistoryRecord["points"];
  now: number;
  locale: string;
  labels: PriceHistoryLabels;
  className?: string;
  /** The price alert row (198:3669). */
  children?: ReactNode;
}) {
  const [range, setRange] = useState<Range>(90);
  const chart = historyChart(points, range, now);
  if (!chart) return null;
  const shown = points.filter((p) => new Date(p.at).getTime() > chart.from);

  return (
    <section
      data-testid="price-history"
      aria-label={labels.title}
      className={cx(
        "flex flex-col gap-3 rounded-card-phone border border-line-default bg-surface-card p-3.5 md:gap-4 md:rounded-2xl md:p-7",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="flex-1 text-h3 whitespace-nowrap text-fg-primary md:text-h4">
          {labels.title}
        </h2>
        <div role="group" aria-label={labels.range} className="flex gap-3">
          {RANGES.map((days) => (
            <button
              key={days}
              type="button"
              aria-pressed={days === range}
              onClick={() => setRange(days)}
              className={cx(
                "tap-target rounded-full px-3 py-1.5 text-caption font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                days === range
                  ? "bg-brand-primary text-brand-on-primary"
                  : "bg-surface-page text-fg-secondary",
              )}
            >
              {labels.days[days]}
            </button>
          ))}
        </div>
      </div>

      <div aria-hidden="true" data-testid="price-chart" className="relative h-45">
        {/* Plot area: right of the 40 px label gutter, 20 from the top, 25 from the bottom. */}
        <div className="absolute top-5 right-0 bottom-6.25 left-10">
          {chart.ticks.map((tick, i) => (
            <div
              key={tick}
              className="absolute inset-x-0 border-t border-line-default"
              style={{ top: `${(i * 100) / 3}%` }}
            >
              <span className="absolute right-full -translate-y-1/2 pr-2 text-caption whitespace-nowrap text-fg-secondary">
                {tickLabel(tick, chart.ticks)}
              </span>
            </div>
          ))}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
          >
            <path
              d={chart.path}
              fill="none"
              vectorEffect="non-scaling-stroke"
              className="stroke-brand-primary stroke-2"
            />
          </svg>
          <span
            data-testid="price-lowest"
            className="absolute size-2.5 -translate-1/2 rounded-full bg-status-success"
            style={{ left: `${chart.lowest.x}%`, top: `${chart.lowest.y}%` }}
          />
          <span
            className="absolute left-full size-2.5 -translate-1/2 rounded-full bg-brand-primary"
            style={{ top: `${chart.end.y}%` }}
          />
        </div>
        <div className="absolute right-0 bottom-0 left-10 flex justify-between text-caption text-fg-secondary">
          {[0, 1, 2, 3].map((i) => (
            <span key={i}>{dayMonth(chart.from + ((chart.to - chart.from) * i) / 3, locale)}</span>
          ))}
        </div>
      </div>
      <p className="text-body text-fg-secondary">
        {labels.summary
          .replace("{price}", formatPrice(chart.lowest.amount))
          .replace("{date}", dayMonth(chart.lowest.at, locale, true))
          .replace("{today}", formatPrice(chart.end.amount))}
      </p>
      {/* The same facts for screen readers: every recorded change in the period. */}
      <table className="sr-only">
        <caption>{labels.changes}</caption>
        <thead>
          <tr>
            <th scope="col">{labels.date}</th>
            <th scope="col">{labels.price}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.at}>
              <td>{dayMonth(new Date(p.at).getTime(), locale, true)}</td>
              <td>{formatPrice(p.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {children}
    </section>
  );
}
