"use client";

import { useQuery } from "@tanstack/react-query";
import { formatNumber } from "@technova/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { SHIPMENTS } from "../../lib/messages.ts";
import { dayText, NO_COURIER } from "../../lib/orders.ts";
import {
  daysText,
  PERFORMANCE_PATH,
  share,
  shipmentsHref,
  type Performance,
  type PerformanceResponse,
  type Tab,
} from "../../lib/shipments.ts";
import { EmptyState, QueryView } from "../screen-state.tsx";
import { Card, PageHeader, ResponsiveTable, type Column } from "../ui/index.ts";

const P = SHIPMENTS.performance;
const LINK =
  "inline-flex min-h-6 items-center rounded-md font-bold text-fg-primary underline decoration-line-strong underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Courier performance (issue 581): per courier, what became of the parcels packed in the last 30
 * days. Counts first, a percentage only from 10 parcels on, and below the table what each figure
 * counts. A count opens the same parcels in the list.
 */
export function PerformanceScreen() {
  const query = useQuery({
    queryKey: ["courier-performance"],
    queryFn: () => adminFetch<PerformanceResponse>(PERFORMANCE_PATH),
  });
  const data = query.data;
  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader
        title={P.title}
        back={{ href: "/orders/shipments", label: P.back }}
        meta={data ? P.range(dayText(data.from), dayText(data.to)) : null}
      />
      <QueryView
        query={query}
        isEmpty={(d) => d.couriers.length === 0 && !d.tests && !d.cancelled}
        empty={P.empty}
      >
        {(d) => (
          <>
            {d.own_location ? <Note>{SHIPMENTS.ownLocation}</Note> : null}
            {d.capped ? <Note>{P.capped}</Note> : null}
            {d.tests > 0 ? <Note>{P.tests(d.tests, formatNumber(d.tests))}</Note> : null}
            {d.cancelled > 0 ? (
              <Note>{P.cancelled(d.cancelled, formatNumber(d.cancelled))}</Note>
            ) : null}
            {d.couriers.length ? (
              <ResponsiveTable
                from="lg"
                className="lg:rounded-3xl lg:border lg:border-line-default lg:bg-surface-card lg:px-2 lg:pb-2 lg:shadow-float"
                caption={P.title}
                columns={columns(d)}
                rows={d.couriers}
                rowKey={(c) => c.courier ?? ""}
              />
            ) : (
              <EmptyState {...P.empty} />
            )}
            <Card title={P.meaning.title}>
              <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body text-fg-secondary">
                {[
                  ...P.meaning.lines,
                  ...(d.couriers.some((c) => c.by_api > 0) ? [P.meaning.partly] : []),
                  P.meaning.percent,
                ].map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </Card>
          </>
        )}
      </QueryView>
    </main>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p role="note" className="text-body text-fg-secondary">
      {children}
    </p>
  );
}

/** The figure, and one muted line below it. */
function Figure({ main, sub }: { main: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-bold">{main}</span>
      {sub ? <span className="text-body-sm font-normal text-fg-secondary">{sub}</span> : null}
    </div>
  );
}

const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ");

function columns(d: PerformanceResponse): Column<Performance>[] {
  const C = P.columns;
  const name = (c: Performance) => c.courier ?? P.noCourier;
  // The list for these days, with the parcels that count only: it holds as many as the figure says.
  const linked = (c: Performance, tab: Tab, count: number, what: string, text: string) =>
    count > 0 ? (
      <Link
        className={LINK}
        href={shipmentsHref({
          tab,
          courier: c.courier ?? NO_COURIER,
          counted: true,
          from: d.from,
          to: d.to,
        })}
        aria-label={P.show(`${what}: ${text}`, name(c))}
      >
        {text}
      </Link>
    ) : (
      text
    );
  return [
    { key: "courier", header: C.courier, phone: "title", cell: (c) => <b>{name(c)}</b> },
    {
      key: "parcels",
      header: C.parcels,
      cell: (c) => (
        <Figure
          main={linked(c, "all", c.parcels, C.parcels, formatNumber(c.parcels))}
          sub={c.open > 0 ? P.open(formatNumber(c.open)) : P.allFinished}
        />
      ),
    },
    {
      key: "delivered",
      header: C.delivered,
      cell: (c) => {
        const finished = c.delivered + c.returned;
        if (!finished) return <Figure main="—" sub={P.noneFinished} />;
        const s = share(c.delivered, finished);
        return (
          <Figure main={linked(c, "delivered", c.delivered, C.delivered, s.text)} sub={s.percent} />
        );
      },
    },
    {
      key: "days",
      header: C.days,
      cell: (c) =>
        c.days === null ? (
          <Figure main="—" sub={c.delivered > 0 ? P.notKnown : null} />
        ) : (
          <Figure main={daysText(c.days)} sub={P.fromParcels(c.timed, formatNumber(c.timed))} />
        ),
    },
    {
      key: "failed",
      header: C.failed,
      cell: (c) => {
        const sent = c.parcels - c.booked;
        if (!sent) return <Figure main="—" sub={P.noneSent} />;
        const s = share(c.failed, sent);
        // Attempts may be missing from it: no percentage that looks exact.
        return <Figure main={s.text} sub={c.by_api > 0 ? P.partly : s.percent} />;
      },
    },
    {
      key: "returned",
      header: C.returned,
      cell: (c) => {
        const finished = c.delivered + c.returned;
        if (!finished) return <Figure main="—" sub={P.noneFinished} />;
        const s = share(c.returned, finished);
        return (
          <Figure
            main={linked(c, "returning", c.returned, C.returned, s.text)}
            sub={joined(s.percent, c.lost > 0 ? P.lost(formatNumber(c.lost)) : null)}
          />
        );
      },
    },
  ];
}
