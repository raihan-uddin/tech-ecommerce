"use client";

import { useQuery } from "@tanstack/react-query";
import { cx, formatDate, formatNumber, formatPrice } from "@technova/ui";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import {
  actionLabel,
  activityPath,
  addressLines,
  codRisk,
  customerPath,
  nameOf,
  oldAdminCustomerHref,
  orderHref,
  ordersPath,
  quotationsPath,
  showsRecovery,
  summaryPath,
  type AuditEntry,
  type Customer,
  type OrderRow,
  type Quotation,
  type Summary,
} from "../../lib/customers.ts";
import { CUSTOMER, CUSTOMERS, ORDERS } from "../../lib/messages.ts";
import { EmptyState, ErrorState, LoadingState } from "../screen-state.tsx";
import { EmailRecoveryCard } from "./email-recovery-card.tsx";
import { Card, PageHeader, ResponsiveTable, pillClass, type Column } from "../ui/index.ts";

/** `owner`: the Owner's card for an account without an email (issue 2000); the API checks it too. */
export type CustomerRights = { orders: boolean; demand: boolean; audit: boolean; owner: boolean };

/**
 * One customer (issue 422): Customer 360 (150:2521) beside the orders, in B06's two columns. Read
 * only. Each card asks its own route, and only when the role has that route's key; the summary
 * leaves out the blocks the role may not see. Contact details are shown as the API returns them.
 */
export function CustomerScreen({
  id,
  rights,
  storeHost,
}: {
  id: string | null;
  rights: CustomerRights;
  storeHost: string;
}) {
  const [sentFor, setSentFor] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["customer", id],
    queryFn: () => adminFetch<{ customer: Customer }>(customerPath(id!)),
    enabled: id !== null,
  });
  if (id === null) return <NotFound />;
  if (query.isPending || (query.isError && query.isFetching)) return <LoadingState />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
    const state = query.error instanceof ApiError ? query.error.state : "error";
    return <ErrorState state={state} onRetry={() => void query.refetch()} />;
  }
  const c = query.data.customer;
  const old = oldAdminCustomerHref(storeHost, c.id);
  const kind = c.has_account ? CUSTOMERS.kind.account : CUSTOMERS.kind.guest;

  return (
    <main className="flex flex-col gap-4">
      <PageHeader
        back={{ href: "/customers", label: CUSTOMER.back }}
        title={nameOf(c) ?? CUSTOMERS.noName}
        meta={CUSTOMER.meta(kind, formatDate(c.created_at))}
        actions={
          old ? (
            <a
              href={old}
              target="_blank"
              rel="noreferrer"
              title={CUSTOMER.oldAdminHelp}
              className={pillClass("secondary")}
            >
              {CUSTOMER.oldAdmin}
              <span className="sr-only">{CUSTOMER.newTab}</span>
            </a>
          ) : null
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          {rights.orders ? <OrdersCard id={c.id} /> : null}
          {rights.demand ? <QuotationsCard id={c.id} /> : null}
          {rights.audit ? <ActivityCard id={c.id} /> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:order-none order-first">
          <GlanceCard id={c.id} />
          <ContactCard c={c} kind={kind} />
          {showsRecovery(c, rights.owner, sentFor === c.id) ? (
            <EmailRecoveryCard
              key={c.id}
              customerId={c.id}
              hasEmail={Boolean(c.email)}
              onSent={() => setSentFor(c.id)}
            />
          ) : null}
          <AddressesCard c={c} />
        </div>
      </div>
    </main>
  );
}

function NotFound() {
  return (
    <main>
      <EmptyState title={CUSTOMER.notFound.title} description={CUSTOMER.notFound.description} />
    </main>
  );
}

/** A label and its value on one line, as in Customer 360 (150:2524). */
function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-body-sm">
      <dt className="min-w-0 flex-1 text-fg-secondary">{label}</dt>
      <dd className="min-w-0 text-right font-semibold break-words text-fg-primary">{children}</dd>
    </div>
  );
}

/** A card's loading, error and data, for the cards below the header. */
function CardQuery<T>({
  title,
  query,
  children,
}: {
  title: string;
  query: { data?: T; isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  children: (data: T) => ReactNode;
}) {
  if (query.isError) {
    // A route the role may not read: the card is left out rather than shown as broken.
    if (query.error instanceof ApiError && query.error.state === "forbidden") return null;
    const state = query.error instanceof ApiError ? query.error.state : "error";
    return (
      <Card title={title}>
        <ErrorState state={state} onRetry={() => void query.refetch()} />
      </Card>
    );
  }
  if (query.isPending) {
    return (
      <Card title={title}>
        <LoadingState />
      </Card>
    );
  }
  return <>{children(query.data as T)}</>;
}

function GlanceCard({ id }: { id: string }) {
  const G = CUSTOMER.glance;
  const query = useQuery({
    queryKey: ["customer-summary", id],
    queryFn: () => adminFetch<{ summary: Summary }>(summaryPath(id)),
  });
  return (
    <CardQuery title={G.title} query={query}>
      {({ summary: s }) => {
        const o = s.orders;
        const d = s.demand;
        const money = (n: number | null) => (n === null ? CUSTOMERS.none : formatPrice(n));
        const risky = !!o && codRisk(o);
        return (
          <Card title={G.title}>
            {d?.deletion_requested_at ? (
              <p
                role="alert"
                className="rounded-xl bg-status-danger-soft p-3 text-body-sm font-semibold text-status-danger-text"
              >
                {CUSTOMER.deletion(formatDate(d.deletion_requested_at))}
              </p>
            ) : null}
            {o?.count === 0 ? <p className="text-body-sm text-fg-secondary">{G.noOrders}</p> : null}
            <dl className="flex flex-col gap-3.5">
              {o && o.count > 0 ? (
                <>
                  <Row label={G.lifetime}>
                    {formatPrice(o.total_spent)} ·{" "}
                    {G.ordersValue(formatNumber(o.count - o.cancelled_count))}
                  </Row>
                  <Row label={G.average}>{money(o.average_order_value)}</Row>
                  <Row label={G.paid}>{formatPrice(o.paid_total)}</Row>
                  <Row label={G.lastOrder}>
                    {o.last_order_at ? formatDate(o.last_order_at) : CUSTOMERS.none}
                  </Row>
                  <Row label={G.cancelled}>{formatNumber(o.cancelled_count)}</Row>
                  <Row label={G.returns}>{formatNumber(o.returns_count)}</Row>
                </>
              ) : null}
              {d ? (
                <>
                  <Row label={G.quotations}>{formatNumber(d.open_quotations)}</Row>
                  <Row label={G.leads}>{formatNumber(d.open_leads)}</Row>
                  <Row label={G.alerts}>{formatNumber(d.active_alerts)}</Row>
                </>
              ) : null}
              <Row label={G.reviews}>{formatNumber(s.reviews_count)}</Row>
              <Row label={G.wishlist}>{formatNumber(s.wishlist_count)}</Row>
            </dl>
            {risky ? <p className="text-caption text-status-warning-text">{G.riskHint}</p> : null}
            {o && o.count > 0 ? <p className="text-caption text-fg-muted">{G.help}</p> : null}
          </Card>
        );
      }}
    </CardQuery>
  );
}

function ContactCard({ c, kind }: { c: Customer; kind: string }) {
  const T = CUSTOMER.contact;
  const none = <span className="font-normal text-fg-muted">{T.none}</span>;
  const link =
    "rounded-sm text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
  return (
    <Card title={T.title}>
      <dl className="flex flex-col gap-3.5">
        <Row label={T.mobile}>
          {c.phone ? (
            <a
              href={`tel:${c.phone}`}
              aria-label={T.call(c.phone)}
              className={cx(link, "tabular-nums")}
            >
              {c.phone}
            </a>
          ) : (
            none
          )}
        </Row>
        <Row label={T.email}>
          {c.email ? (
            <a
              href={`mailto:${c.email}`}
              aria-label={T.mail(c.email)}
              className={cx(link, "break-all")}
            >
              {c.email}
            </a>
          ) : (
            none
          )}
        </Row>
        {c.company_name ? <Row label={T.company}>{c.company_name}</Row> : null}
        <Row label={T.kind}>{kind}</Row>
      </dl>
    </Card>
  );
}

function AddressesCard({ c }: { c: Customer }) {
  const T = CUSTOMER.addresses;
  const list = c.addresses ?? [];
  return (
    <Card title={T.title}>
      {list.length === 0 ? (
        <p className="text-body-sm text-fg-secondary">{T.empty}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((a) => (
            <li
              key={a.id}
              className="flex flex-col gap-1 rounded-xl bg-surface-tile p-3 text-body-sm"
            >
              {a.address_name ? (
                <p className="font-semibold text-fg-primary">{a.address_name}</p>
              ) : null}
              <address className="not-italic text-fg-primary">
                {addressLines(a).map((line, i) => (
                  <span key={i} className="block break-words">
                    {line}
                  </span>
                ))}
              </address>
              {a.is_default_shipping || a.is_default_billing ? (
                <p className="text-caption text-fg-muted">
                  {[a.is_default_shipping && T.shipping, a.is_default_billing && T.billing]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const word = (map: Record<string, string>, key: string | undefined) =>
  key ? (map[key] ?? key.replaceAll("_", " ")) : CUSTOMERS.none;

const orderNumber = (o: OrderRow) => (o.display_id === null ? o.id : `#${o.display_id}`);

const ORDER_COLUMNS: readonly Column<OrderRow>[] = [
  {
    key: "number",
    header: CUSTOMER.orders.number,
    phone: "title",
    cell: (o) => (
      <Link
        href={orderHref(o.id)}
        aria-label={CUSTOMER.orders.open(orderNumber(o))}
        className="rounded-sm font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {orderNumber(o)}
      </Link>
    ),
  },
  { key: "date", header: CUSTOMER.orders.date, cell: (o) => formatDate(o.created_at) },
  { key: "status", header: CUSTOMER.orders.status, cell: (o) => word(CUSTOMER.status, o.status) },
  {
    key: "payment",
    header: CUSTOMER.orders.payment,
    cell: (o) =>
      o.paid_too_much
        ? ORDERS.paidTooMuch(formatPrice(o.paid_too_much))
        : word(CUSTOMER.payment, o.payment_status),
  },
  {
    key: "delivery",
    header: CUSTOMER.orders.delivery,
    cell: (o) => word(CUSTOMER.delivery, o.fulfillment_status),
  },
  {
    key: "total",
    header: CUSTOMER.orders.total,
    align: "end",
    cell: (o) => (typeof o.total === "number" ? formatPrice(o.total) : CUSTOMERS.none),
  },
];

function OrdersCard({ id }: { id: string }) {
  const T = CUSTOMER.orders;
  const query = useQuery({
    queryKey: ["customer-orders", id],
    queryFn: () => adminFetch<{ orders: OrderRow[]; count: number }>(ordersPath(id)),
  });
  return (
    <CardQuery title={T.title} query={query}>
      {({ orders, count }) => (
        <Card title={T.title}>
          {orders.length === 0 ? (
            <p className="text-body-sm text-fg-secondary">{T.empty}</p>
          ) : (
            <>
              <ResponsiveTable
                caption={T.caption}
                columns={ORDER_COLUMNS}
                rows={orders}
                rowKey={(o) => o.id}
              />
              {count > orders.length ? (
                <p className="text-body-sm text-fg-muted">
                  {T.more(formatNumber(orders.length), formatNumber(count))}
                </p>
              ) : null}
            </>
          )}
        </Card>
      )}
    </CardQuery>
  );
}

const QUOTE_COLUMNS: readonly Column<Quotation>[] = [
  {
    key: "number",
    header: CUSTOMER.quotations.number,
    phone: "title",
    cell: (q) => (
      <span>
        <span className="font-semibold">{q.number}</span>
        {q.title ? <span className="block text-body-sm text-fg-secondary">{q.title}</span> : null}
      </span>
    ),
  },
  { key: "date", header: CUSTOMER.quotations.date, cell: (q) => formatDate(q.quoted_at) },
  {
    key: "status",
    header: CUSTOMER.quotations.status,
    cell: (q) => word(CUSTOMER.quotations.statuses, q.status),
  },
  {
    key: "total",
    header: CUSTOMER.quotations.total,
    align: "end",
    cell: (q) => (typeof q.total === "number" ? formatPrice(q.total) : CUSTOMERS.none),
  },
];

function QuotationsCard({ id }: { id: string }) {
  const T = CUSTOMER.quotations;
  const query = useQuery({
    queryKey: ["customer-quotations", id],
    queryFn: () => adminFetch<{ quotations: Quotation[] }>(quotationsPath(id)),
  });
  return (
    <CardQuery title={T.title} query={query}>
      {({ quotations }) => (
        <Card title={T.title}>
          {quotations.length === 0 ? (
            <p className="text-body-sm text-fg-secondary">{T.empty}</p>
          ) : (
            <ResponsiveTable
              caption={T.caption}
              columns={QUOTE_COLUMNS}
              rows={quotations}
              rowKey={(q) => q.id}
            />
          )}
        </Card>
      )}
    </CardQuery>
  );
}

function ActivityCard({ id }: { id: string }) {
  const T = CUSTOMER.activity;
  const query = useQuery({
    queryKey: ["customer-activity", id],
    queryFn: () => adminFetch<{ entries: AuditEntry[] }>(activityPath(id)),
  });
  return (
    <CardQuery title={T.title} query={query}>
      {({ entries }) => (
        <Card title={T.title}>
          <p className="text-caption text-fg-muted">{T.help}</p>
          {entries.length === 0 ? (
            <p className="text-body-sm text-fg-secondary">{T.empty}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {entries.map((e) => (
                <li
                  key={e.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-body-sm"
                >
                  <span className="font-semibold text-fg-primary">{actionLabel(e.action)}</span>
                  <span className="text-fg-secondary">
                    {formatDate(e.created_at)}
                    {e.actor_email ? ` · ${T.by(e.actor_email)}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      )}
    </CardQuery>
  );
}
