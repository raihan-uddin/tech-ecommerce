"use client";

import { cx } from "@technova/ui";
import { useEffect, useState } from "react";
import type { OpeningHours, Weekday } from "../../lib/data/settings.ts";
import { formatClock } from "../../lib/opening-hours.ts";
import { openState, todayLine, type OpenState, type TodayLine } from "../../lib/open-state.ts";

export interface OpenNowLabels {
  open: string;
  closed: string;
  /** "Today ({day}): {time}" */
  today: string;
  /** "Closed today · opens {day} {time}" */
  closedNext: string;
  closedToday: string;
  days: Record<Weekday, string>;
}

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");

/**
 * "Open now" / "Closed now" and a "Today" line, in Dhaka time. Computed in the browser after
 * the page loads, so the cached (revalidated) home page is never wrong about the time of day;
 * the space is held until then, and nothing shows when the hours cannot tell.
 */
export function OpenNowStatus({
  hours,
  locale,
  labels,
}: {
  hours: OpeningHours[];
  locale: "en" | "bn";
  labels: OpenNowLabels;
}) {
  const [now, setNow] = useState<{ state: OpenState; today: TodayLine | undefined } | null>(null);
  useEffect(() => {
    const tick = () => {
      const date = new Date();
      setNow({ state: openState(hours, date), today: todayLine(hours, date) });
    };
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, [hours]);

  const open = now?.state.kind === "open";
  const known = now && now.state.kind !== "unknown";
  const t = (v: string) => formatClock(v, locale);
  const today = now?.today;
  const line = !today
    ? null
    : today.kind === "hours"
      ? fill(labels.today, {
          day: labels.days[today.day],
          time: `${t(today.open)} – ${t(today.close)}`,
        })
      : today.next
        ? fill(labels.closedNext, { day: labels.days[today.next.day], time: t(today.next.open) })
        : labels.closedToday;

  return (
    <div className={cx("flex flex-col gap-1.5", !now && "min-h-14")}>
      {known ? (
        <span
          role="status"
          data-testid="open-now"
          className={
            open
              ? "inline-flex w-fit items-center gap-1.5 rounded-full bg-status-success-soft px-2.5 py-0.5 text-caption font-semibold text-status-success-text"
              : "inline-flex w-fit items-center gap-1.5 rounded-full bg-surface-page px-2.5 py-0.5 text-caption font-semibold text-fg-secondary"
          }
        >
          <span
            aria-hidden="true"
            className={
              open
                ? "size-2 rounded-full bg-status-success-text"
                : "size-2 rounded-full bg-fg-muted"
            }
          />
          {open ? labels.open : labels.closed}
        </span>
      ) : null}
      {line ? (
        <p data-testid="today-line" className="text-body font-medium text-fg-primary">
          {line}
        </p>
      ) : null}
    </div>
  );
}
