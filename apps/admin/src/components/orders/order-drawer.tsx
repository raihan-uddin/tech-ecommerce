"use client";

import { useQuery } from "@tanstack/react-query";
import { Button, Drawer, Skeleton, formatNumber, formatPrice } from "@technova/ui";
import type { ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { ORDERS, SHELL } from "../../lib/messages.ts";
import {
  actionText,
  addressLines,
  amountRows,
  courierLabel,
  dateTime,
  dayQueuePath,
  detailPath,
  historyPath,
  invoiceHref,
  notesOf,
  orderNumber,
  personName,
  type AuditEntry,
  type OrderDetail,
  type QueueResponse,
  type QueueRow,
} from "../../lib/orders.ts";
import { oldAdminHref } from "../../lib/product.ts";
import { ErrorState, LoadingState } from "../screen-state.tsx";
import { pillClass } from "../ui/index.ts";
import { CodCallForm, StaffNoteForm } from "./note-forms.tsx";
import { PaidPill } from "./paid-pill.tsx";
import { Pill, STATUS_TONE } from "./pill.tsx";

const D = ORDERS.drawer;

/** The steps not built here yet, each with the right the route table asks for it. */
const ACTIONS = [
  { id: "pack", right: "orders.fulfil" },
  { id: "booking", right: "orders.fulfil" },
  { id: "returns", right: "refunds.create" },
] as const;

/**
 * One order (A03's content in B05's drawer): items, amounts, customer, address, parcels, notes and
 * history, as the API returns them for the role. A COD call and a staff note are recorded here
 * (note-forms.tsx, issue 2405); every other step opens the old admin's order page, and says so.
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
  /** Its queue row when it is in the list; otherwise the drawer asks the queue itself. */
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
  // Opened from the search or a link: the stage and payment come from the queue's day.
  const day = useQuery({
    queryKey: ["order-queue", o ? dayQueuePath(o.created_at) : ""],
    queryFn: () => adminFetch<QueueResponse>(dayQueuePath(o!.created_at)),
    enabled: !!o && !row,
  });
  const state = row ?? day.data?.orders.find((r) => r.id === id) ?? null;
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
          <Head
            order={o}
            row={state}
            lookup={row ? "ok" : day.isPending ? "loading" : state ? "ok" : "failed"}
            onRetry={() => void day.refetch()}
          />
          <Actions id={o.id} permissions={permissions} storeHost={storeHost} />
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
          <Parcels order={o} courier={state?.courier ?? null} />
          <Notes
            order={o}
            canEdit={permissions.includes("orders.edit")}
            // A COD call only for an order the queue says is COD.
            cod={state?.payment === "cod"}
          />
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

function Head({
  order,
  row,
  lookup,
  onRetry,
}: {
  order: OrderDetail;
  row: QueueRow | null;
  /** The queue's row: given, being read, or not read (an error, or not in the day's first 200). */
  lookup: "ok" | "loading" | "failed";
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-body text-fg-secondary">{D.placed(dateTime(order.created_at))}</p>
      {lookup === "loading" ? (
        <span role="status" className="flex gap-2">
          <span className="sr-only">{D.stateLoading}</span>
          <Skeleton className="h-6 w-16 rounded-full" />
          <Skeleton className="h-6 w-12 rounded-full" />
        </span>
      ) : null}
      {lookup === "failed" ? (
        <div
          role="alert"
          className="flex w-full flex-wrap items-center gap-2 rounded-xl bg-status-warning-soft p-3"
        >
          <p className="min-w-0 flex-1 text-body-sm text-status-warning-text">{D.stateFailed}</p>
          <Button variant="secondary" onClick={onRetry}>
            {D.retry}
          </Button>
        </div>
      ) : null}
      {row ? <Pill tone={STATUS_TONE[row.status]}>{ORDERS.status[row.status]}</Pill> : null}
      {row ? (
        <Pill title={ORDERS.payment[row.payment]}>{ORDERS.paymentShort[row.payment]}</Pill>
      ) : null}
      {row ? <PaidPill row={row} /> : null}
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
  permissions,
  storeHost,
}: {
  id: string;
  permissions: readonly string[];
  storeHost: string;
}) {
  const href = oldAdminHref(storeHost, id, "orders");
  const shown = ACTIONS.filter((a) => permissions.includes(a.right));
  return (
    <section className="flex flex-col gap-2.5 rounded-xl bg-surface-tile p-3.5">
      <h3 className="text-body font-bold text-fg-primary">{D.actions}</h3>
      {/* Everyone who sees the order may print it (orders.view); the API checks it again. */}
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={invoiceHref(id, "en")}
          target="_blank"
          rel="noopener noreferrer"
          className={pillClass("primary")}
        >
          {D.invoice}
          <span className="sr-only">{SHELL.newTab}</span>
        </a>
        <a
          href={invoiceHref(id, "bn")}
          target="_blank"
          rel="noopener noreferrer"
          className={pillClass("ghost")}
        >
          {D.invoiceBn}
          <span className="sr-only">{SHELL.newTab}</span>
        </a>
      </div>
      <p className="text-body-sm text-fg-secondary">{D.invoiceHelp}</p>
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

function Thumb({ src }: { src: string | null }) {
  const box = "size-10 shrink-0 rounded-md border border-line-default bg-surface-page";
  if (!src || !/^(https:\/\/|\/)/.test(src)) return <span aria-hidden className={box} />;
  // The shop's media host is not known at build time, so no next/image here.
  return <img src={src} alt="" loading="lazy" className={`${box} object-contain`} />;
}

/** Items and amounts as the invoice shows them (orderAmounts): lines as ordered, then the sums. */
function Amounts({ order }: { order: OrderDetail }) {
  const { items, rows, vat, total } = amountRows(order);
  return (
    <>
      <Section title={D.items}>
        <ul className="flex flex-col divide-y divide-line-default">
          {items.map(({ line: i, returned, ordered, unitPrice }) => (
            <li key={i.id} className="flex items-start gap-3 py-2.5">
              <Thumb src={i.thumbnail ?? null} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-semibold text-fg-primary">
                  {i.product_title ?? i.title}
                </span>
                <span className="text-body-sm text-fg-secondary">
                  {[
                    i.variant_title && i.variant_title !== "Default variant"
                      ? i.variant_title
                      : null,
                    i.variant_sku ? D.sku(i.variant_sku) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="text-body-sm text-fg-secondary">
                  {D.itemLine(formatNumber(Number(i.quantity)), formatPrice(unitPrice))}
                  {returned > 0 ? ` · ${D.returnedUnits(formatNumber(returned))}` : ""}
                </span>
              </div>
              <span className="text-body font-bold whitespace-nowrap text-fg-primary">
                {formatPrice(ordered)}
              </span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={D.amounts}>
        <dl className="flex flex-col gap-1 text-body">
          {rows.map(({ label, amount }) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="text-fg-secondary">{label}</dt>
              <dd className="text-fg-primary tabular-nums">
                {amount < 0 ? `− ${formatPrice(-amount)}` : formatPrice(amount)}
              </dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 border-t border-line-default pt-1.5">
            <dt className="font-bold text-fg-primary">{D.total}</dt>
            <dd className="font-extrabold text-fg-primary tabular-nums">{formatPrice(total)}</dd>
          </div>
          {vat.map(({ label, amount }) => (
            <div key={label} className="flex justify-between gap-4 text-caption text-fg-secondary">
              <dt>{label}</dt>
              <dd className="tabular-nums">{formatPrice(amount)}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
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
            const courier = courierLabel(code, named);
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

function Notes({ order, canEdit, cod }: { order: OrderDetail; canEdit: boolean; cod: boolean }) {
  const notes = notesOf(order.metadata);
  return (
    <Section title={D.notes}>
      {canEdit && cod ? <CodCallForm orderId={order.id} /> : null}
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
      {canEdit ? <StaffNoteForm orderId={order.id} /> : null}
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
