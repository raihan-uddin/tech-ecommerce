"use client";

import { useQuery } from "@tanstack/react-query";
import { Drawer, formatNumber, formatPrice } from "@technova/ui";
import type { ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { ORDERS, SHELL } from "../../lib/messages.ts";
import {
  actionText,
  addressLines,
  dateTime,
  detailPath,
  historyPath,
  notesOf,
  orderNumber,
  personName,
  type AuditEntry,
  type OrderDetail,
  type QueueRow,
} from "../../lib/orders.ts";
import { oldAdminHref } from "../../lib/product.ts";
import { ErrorState, LoadingState } from "../screen-state.tsx";
import { pillClass } from "../ui/index.ts";
import { Pill, STATUS_TONE } from "./pill.tsx";

const D = ORDERS.drawer;

/** The steps not built here yet, each with the right the route table asks for it. */
const ACTIONS = [
  { id: "codCall", right: "orders.edit", cod: true },
  { id: "pack", right: "orders.fulfil" },
  { id: "booking", right: "orders.fulfil" },
  { id: "invoice", right: "orders.view" },
  { id: "returns", right: "refunds.create" },
] as const;

/**
 * One order (A03's content in B05's drawer): items, amounts, customer, address, parcels, notes and
 * history, as the API returns them for the role. Nothing here changes the order: each step opens
 * the old admin's order page, and says so.
 */
export function OrderDrawer({
  id,
  row,
  permissions,
  storeHost,
  onClose,
}: {
  /** The order to show, or "" when closed. */
  id: string;
  /** Its queue row when it is in the list: the stage and payment come from the queue. */
  row: QueueRow | null;
  permissions: readonly string[];
  storeHost: string;
  onClose: () => void;
}) {
  const order = useQuery({
    queryKey: ["order", id],
    queryFn: () => adminFetch<{ order: OrderDetail }>(detailPath(id)),
    enabled: !!id,
  });
  const canSeeHistory = permissions.includes("audit.view");
  const history = useQuery({
    queryKey: ["order-history", id],
    queryFn: () => adminFetch<{ entries: AuditEntry[]; count: number }>(historyPath(id)),
    enabled: !!id && canSeeHistory,
  });
  const o = order.data?.order;
  const number = o ? orderNumber(o.display_id) : row ? orderNumber(row.display_id) : "";

  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={number ? D.title(number) : ORDERS.title}
      closeLabel={D.close}
      className="md:max-w-2xl"
    >
      {order.isError ? (
        <ErrorState
          state={order.error instanceof ApiError ? order.error.state : "error"}
          onRetry={() => void order.refetch()}
        />
      ) : !o ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-5">
          <Head order={o} row={row} />
          <Actions id={o.id} row={row} permissions={permissions} storeHost={storeHost} />
          <Items order={o} />
          <Amounts order={o} />
          <div className="grid gap-5 sm:grid-cols-2">
            <Section title={D.customer}>
              <p className="text-body font-semibold text-fg-primary">
                {personName(o.shipping_address) ?? D.noCustomer}
              </p>
              {[o.shipping_address?.phone, o.email].filter(Boolean).map((v) => (
                <p key={v} className="text-body-sm break-all text-fg-secondary">
                  {v}
                </p>
              ))}
            </Section>
            <Section title={D.address}>
              {addressLines(o.shipping_address).length ? (
                addressLines(o.shipping_address).map((l) => (
                  <p key={l} className="text-body text-fg-primary">
                    {l}
                  </p>
                ))
              ) : (
                <p className="text-body-sm text-fg-secondary">{D.noAddress}</p>
              )}
            </Section>
          </div>
          <Parcels order={o} courier={row?.courier ?? null} />
          <Notes order={o} />
          {canSeeHistory ? <History query={history} /> : null}
        </div>
      )}
    </Drawer>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-micro text-fg-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Head({ order, row }: { order: OrderDetail; row: QueueRow | null }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-body text-fg-secondary">{D.placed(dateTime(order.created_at))}</p>
      {row ? <Pill tone={STATUS_TONE[row.status]}>{ORDERS.status[row.status]}</Pill> : null}
      {row ? (
        <Pill title={ORDERS.payment[row.payment]}>{ORDERS.paymentShort[row.payment]}</Pill>
      ) : null}
      {row?.paid ? <Pill tone="success">{ORDERS.paid}</Pill> : null}
      {row?.stock_short ? (
        <Pill tone="danger" title={ORDERS.stockShortHelp}>
          {ORDERS.stockShort}
        </Pill>
      ) : null}
    </div>
  );
}

function Actions({
  id,
  row,
  permissions,
  storeHost,
}: {
  id: string;
  row: QueueRow | null;
  permissions: readonly string[];
  storeHost: string;
}) {
  const href = oldAdminHref(storeHost, id, "orders");
  const shown = ACTIONS.filter(
    (a) => permissions.includes(a.right) && !("cod" in a && row && row.payment !== "cod"),
  );
  return (
    <section className="flex flex-col gap-2.5 rounded-xl bg-surface-tile p-3.5">
      <h3 className="text-body font-bold text-fg-primary">{D.actions}</h3>
      <p className="text-body-sm text-fg-secondary">{D.actionsHelp}</p>
      {href ? (
        <div className="flex flex-wrap gap-2">
          {shown.map((a) => (
            <a
              key={a.id}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={pillClass("secondary")}
            >
              {D.act[a.id]}
              <span aria-hidden className="text-caption font-normal text-fg-muted">
                {D.oldAdminShort}
              </span>
              <span className="sr-only">
                {D.oldAdmin}
                {SHELL.newTab}
              </span>
            </a>
          ))}
          <a href={href} target="_blank" rel="noopener noreferrer" className={pillClass("ghost")}>
            {D.openOld}
            <span className="sr-only">{SHELL.newTab}</span>
          </a>
        </div>
      ) : (
        <p className="text-body-sm text-status-warning-text">{D.noOldAdmin}</p>
      )}
    </section>
  );
}

function Items({ order }: { order: OrderDetail }) {
  const items = order.items ?? [];
  return (
    <Section title={D.items}>
      <ul className="flex flex-col divide-y divide-line-default">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-3 py-2.5">
            <Thumb src={i.thumbnail ?? null} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-body font-semibold text-fg-primary">
                {i.product_title ?? i.title}
              </span>
              <span className="text-body-sm text-fg-secondary">
                {[
                  i.variant_title && i.variant_title !== "Default variant" ? i.variant_title : null,
                  i.variant_sku ? D.sku(i.variant_sku) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="text-body-sm text-fg-secondary">
                {D.itemLine(formatNumber(i.quantity), formatPrice(i.unit_price))}
              </span>
            </div>
            <span className="text-body font-bold whitespace-nowrap text-fg-primary">
              {formatPrice(i.total ?? i.unit_price * i.quantity)}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Thumb({ src }: { src: string | null }) {
  const box = "size-10 shrink-0 rounded-md border border-line-default bg-surface-page";
  if (!src || !/^(https:\/\/|\/)/.test(src)) return <span aria-hidden className={box} />;
  // The shop's media host is not known at build time, so no next/image here.
  return <img src={src} alt="" loading="lazy" className={`${box} object-contain`} />;
}

function Amounts({ order }: { order: OrderDetail }) {
  const lines: [string, number | null | undefined][] = [
    [D.subtotal, order.item_total],
    [D.shipping, order.shipping_total],
    [D.discount, order.discount_total ? -order.discount_total : 0],
    [D.tax, order.tax_total],
  ];
  return (
    <Section title={D.amounts}>
      <dl className="flex flex-col gap-1 text-body">
        {lines
          .filter(([, v]) => typeof v === "number" && v !== 0)
          .map(([label, v]) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="text-fg-secondary">{label}</dt>
              <dd className="text-fg-primary tabular-nums">{formatPrice(v!)}</dd>
            </div>
          ))}
        <div className="flex justify-between gap-4 border-t border-line-default pt-1.5">
          <dt className="font-bold text-fg-primary">{D.total}</dt>
          <dd className="font-extrabold text-fg-primary tabular-nums">
            {formatPrice(order.total)}
          </dd>
        </div>
      </dl>
    </Section>
  );
}

function Parcels({ order, courier: named }: { order: OrderDetail; courier: string | null }) {
  const parcels = order.fulfillments ?? [];
  return (
    <Section title={D.parcels}>
      {parcels.length === 0 ? (
        <p className="text-body-sm text-fg-secondary">{D.noParcels}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {parcels.map((f, n) => {
            // The queue names the courier (Pathao); the parcel keeps its code (pathao).
            const code = typeof f.metadata?.courier === "string" ? f.metadata.courier : null;
            const courier = code && named?.toLowerCase() === code.toLowerCase() ? named : code;
            const tracking = (f.labels ?? []).map((l) => l.tracking_number).filter(Boolean);
            return (
              <li
                key={f.id}
                className="flex flex-col gap-0.5 rounded-xl border border-line-default p-3"
              >
                <span className="text-body font-semibold text-fg-primary">
                  {[D.parcel(formatNumber(n + 1)), courier].filter(Boolean).join(" · ")}
                </span>
                {tracking.map((t) => (
                  <span key={t} className="text-body-sm text-fg-primary">
                    {D.tracking(t!)}
                  </span>
                ))}
                <span className="text-body-sm text-fg-secondary">
                  {[
                    D.packed(dateTime(f.created_at)),
                    f.shipped_at ? D.shipped(dateTime(f.shipped_at)) : null,
                    f.delivered_at ? D.delivered(dateTime(f.delivered_at)) : null,
                    f.canceled_at ? D.cancelledParcel(dateTime(f.canceled_at)) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function Notes({ order }: { order: OrderDetail }) {
  const notes = notesOf(order.metadata);
  return (
    <Section title={D.notes}>
      {notes.length === 0 ? (
        <p className="text-body-sm text-fg-secondary">{D.noNotes}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {notes.map((n, i) => (
            <li
              key={`${n.at}-${i}`}
              className="flex flex-col gap-0.5 rounded-xl bg-surface-tile p-3"
            >
              {n.kind === "call" ? (
                <span className="text-body-sm font-semibold text-fg-primary">
                  {D.call(ORDERS.codCall[n.outcome!])}
                </span>
              ) : null}
              {n.text ? (
                <p className="text-body whitespace-pre-line text-fg-primary">{n.text}</p>
              ) : null}
              <span className="text-caption text-fg-muted">
                {n.by ? D.by(n.by, dateTime(n.at)) : dateTime(n.at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function History({
  query,
}: {
  query: ReturnType<typeof useQuery<{ entries: AuditEntry[]; count: number }>>;
}) {
  return (
    <Section title={D.history}>
      {query.isError ? (
        <p className="text-body-sm text-status-danger-text">{D.historyFailed}</p>
      ) : !query.data ? (
        <LoadingState />
      ) : query.data.entries.length === 0 ? (
        <p className="text-body-sm text-fg-secondary">{D.noHistory}</p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {query.data.entries.map((e) => (
            <li key={e.id} className="flex flex-wrap justify-between gap-x-3 text-body-sm">
              <span className="text-fg-primary">{actionText(e.action)}</span>
              <span className="text-fg-muted">
                {[e.actor_email, dateTime(e.created_at)].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
