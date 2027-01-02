"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { Skeleton, formatNumber } from "@technova/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { isReturnId } from "../../lib/admin-api.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { RETURNS } from "../../lib/messages.ts";
import { ageText } from "../../lib/orders.ts";
import {
  BOARD_LIMIT,
  COLUMNS,
  boardCards,
  boardRows,
  cancelledPath,
  idGroups,
  noticesPath,
  orderIdsOf,
  ordersPath,
  returnsPath,
  type Card,
  type Notices,
  type OrderBrief,
  type ReturnRow,
} from "../../lib/returns.ts";
import { EmptyState, ErrorState } from "../screen-state.tsx";
import { PageHeader } from "../ui/index.ts";
import { Pill } from "../orders/pill.tsx";
import { ReturnDrawer } from "./return-drawer.tsx";

const BASE = "/orders/returns";
const CARD_LINK =
  "flex flex-col gap-1 rounded-xl bg-surface-tile p-3.5 text-left hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Returns & warranty (issues 437, 440; A14 145:2215): the open returns and replacements as columns
 * by stage, newest first, and a drawer with one of them. The open one lives in the URL
 * (`?return=`). How each return stands comes from the server (lib/returns.ts).
 */
export function ReturnsBoard({
  permissions,
  storeHost,
}: {
  permissions: readonly string[];
  storeHost: string;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const raw = search.get("return") ?? "";
  const open = isReturnId(raw) ? raw : "";

  const list = useQuery({
    queryKey: ["returns"],
    queryFn: () => adminFetch<{ returns: ReturnRow[]; count: number }>(returnsPath()),
  });
  // Cancelled returns are their own read, so they never take an open return's place.
  const cancelled = useQuery({
    queryKey: ["returns", "cancelled"],
    queryFn: () => adminFetch<{ returns: ReturnRow[]; count: number }>(cancelledPath()),
  });
  const rows = boardRows(list.data?.returns ?? [], cancelled.data?.returns ?? []);
  const ids = orderIdsOf(rows);
  const notices = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["return-notices", id],
      queryFn: () => adminFetch<Notices>(noticesPath(id)),
    })),
  });
  const orders = useQueries({
    queries: idGroups(ids).map((group) => ({
      queryKey: ["returns-orders", group.join(",")],
      queryFn: () => adminFetch<{ orders: OrderBrief[] }>(ordersPath(group)),
    })),
  });

  if (list.error instanceof ApiError && list.error.state === "forbidden") {
    return (
      <Main>
        <ErrorState state="forbidden" />
      </Main>
    );
  }

  const byOrder = new Map<string, Notices>();
  ids.forEach((id, i) => {
    const data = notices[i]?.data;
    if (data) byOrder.set(id, data);
  });
  const orderMap = new Map(orders.flatMap((o) => o.data?.orders ?? []).map((o) => [o.id, o]));
  const cards = boardCards(rows, byOrder, orderMap);
  const loading = !list.data || cancelled.isPending || notices.some((n) => n.isPending);
  const someFailed = cancelled.isError || notices.some((n) => n.isError);
  const openCount = cards.filter((c) => c.column !== "closed").length;
  const close = () => router.replace(BASE, { scroll: false });

  const body = () => {
    if (list.isError) {
      const state = list.error instanceof ApiError ? list.error.state : "error";
      return <ErrorState state={state} onRetry={() => void list.refetch()} />;
    }
    if (loading) return <SkeletonBoard />;
    if (cards.length === 0 && !someFailed) {
      return <EmptyState title={RETURNS.empty.title} description={RETURNS.empty.description} />;
    }
    return (
      <div className="flex flex-col gap-3">
        {someFailed ? (
          <p role="alert" className="text-body-sm text-status-warning-text">
            {RETURNS.someFailed}
          </p>
        ) : null}
        <section
          aria-label={RETURNS.boardLabel}
          className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {COLUMNS.map((col) => {
            const mine = cards.filter((c) => c.column === col);
            return (
              <section
                key={col}
                aria-labelledby={`col-${col}`}
                className="flex min-w-0 flex-col gap-3 rounded-3xl border border-line-default bg-surface-card p-3.5 shadow-float"
              >
                <header className="flex flex-col gap-0.5 px-1">
                  <h2 id={`col-${col}`} className="text-body font-bold text-fg-primary">
                    {`${RETURNS.columns[col]} (${formatNumber(mine.length)})`}
                  </h2>
                  <p className="text-body-sm text-fg-muted">{RETURNS.columnHelp[col]}</p>
                </header>
                {mine.length ? (
                  <ul className="flex flex-col gap-2.5">
                    {mine.map((c) => (
                      <li key={c.id}>
                        <CardLink card={c} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-1 text-body-sm text-fg-muted">{RETURNS.emptyColumn}</p>
                )}
              </section>
            );
          })}
        </section>
        {(list.data?.count ?? 0) > BOARD_LIMIT ? (
          <p role="note" className="text-body-sm text-fg-secondary">
            {RETURNS.limit(formatNumber(BOARD_LIMIT))}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <Main>
      <PageHeader
        title={RETURNS.title}
        back={{ href: "/orders", label: RETURNS.toOrders }}
        meta={loading ? RETURNS.metaEmpty : RETURNS.meta(formatNumber(openCount))}
      />
      {body()}
      <ReturnDrawer
        id={open}
        card={cards.find((c) => c.id === open) ?? null}
        loading={!!open && loading}
        permissions={permissions}
        storeHost={storeHost}
        onClose={close}
      />
    </Main>
  );
}

function Main({ children }: { children: React.ReactNode }) {
  return <main className="flex flex-col gap-4.5">{children}</main>;
}

/** A14's card: the return number, the product and kind, the customer and how long ago. */
function CardLink({ card }: { card: Card }) {
  const number = formatNumber(card.number);
  const product = card.items.map((i) => i.title).find(Boolean) ?? RETURNS.noProduct;
  const more = card.items.length > 1 ? ` +${formatNumber(card.items.length - 1)}` : "";
  return (
    <Link
      href={`${BASE}?return=${card.id}`}
      scroll={false}
      className={CARD_LINK}
      aria-label={RETURNS.open(number)}
    >
      <span className="text-body-sm font-bold text-brand-primary-text">
        {RETURNS.number(number)}
      </span>
      <span className="text-body font-medium text-fg-primary">
        {`${product}${more} · ${RETURNS.kind[card.kind]}`}
      </span>
      <span className="text-body-sm text-fg-muted">
        {`${card.customer ?? RETURNS.unknownCustomer} · ${ageText(card.begunAt)}`}
      </span>
      {card.column !== "closed" && card.stage !== "asked" ? (
        <span className="pt-1">
          <Pill tone={card.partly ? "warning" : "neutral"}>
            {card.partly ? RETURNS.partly : RETURNS.stage[card.stage]}
          </Pill>
        </span>
      ) : null}
    </Link>
  );
}

function SkeletonBoard() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-hidden>
      {COLUMNS.map((c) => (
        <Skeleton key={c} className="h-40 rounded-3xl" />
      ))}
    </div>
  );
}
