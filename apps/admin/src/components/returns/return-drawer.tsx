"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Drawer, formatNumber } from "@technova/ui";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { RETURNS, SHELL } from "../../lib/messages.ts";
import { dateTime, orderNumber } from "../../lib/orders.ts";
import { oldAdminHref } from "../../lib/product.ts";
import {
  RETURN_MESSAGE_MAX,
  cancelPath,
  cardAction,
  declinePath,
  messageBody,
  noticePath,
  type Card,
} from "../../lib/returns.ts";
import { LoadingState } from "../screen-state.tsx";
import { Textarea, pillClass, useToast } from "../ui/index.ts";
import { Pill } from "../orders/pill.tsx";

const D = RETURNS.drawer;

/**
 * One return (A14's claim detail, first slice): its order, customer, products with the reasons
 * given, how far it is, and the steps the old admin's return card offers. Accepting, receiving,
 * refunding and a replacement's steps open the old admin. Actions show only to a role with
 * `refunds.create`; the API checks it again.
 */
export function ReturnDrawer({
  id,
  card,
  loading,
  permissions,
  storeHost,
  onClose,
}: {
  /** The return to show, or "" when closed. */
  id: string;
  card: Card | null;
  loading: boolean;
  permissions: readonly string[];
  storeHost: string;
  onClose: () => void;
}) {
  const number = card ? formatNumber(card.number) : "";
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={card ? D.title(number) : RETURNS.title}
      closeLabel={D.close}
      className="md:max-w-xl"
    >
      {!card ? (
        loading ? (
          <LoadingState />
        ) : (
          <p className="text-body text-fg-secondary">{D.notOnBoard}</p>
        )
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={card.column === "requested" ? "warning" : "neutral"}>
              {RETURNS.stage[card.stage]}
            </Pill>
            <Pill>{RETURNS.kind[card.kind]}</Pill>
            {card.partly ? <Pill tone="warning">{RETURNS.partly}</Pill> : null}
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <Section title={D.order}>
              {card.orderNumber !== null ? (
                <Link
                  href={`/orders?order=${card.orderId}`}
                  className="w-fit rounded-md text-body font-bold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  {D.openOrder(orderNumber(card.orderNumber))}
                </Link>
              ) : (
                <p className="text-body text-fg-secondary">—</p>
              )}
            </Section>
            <Section title={D.customer}>
              <p className="text-body font-semibold text-fg-primary">
                {card.customer ?? RETURNS.unknownCustomer}
              </p>
              {card.phone ? <p className="text-body-sm text-fg-secondary">{card.phone}</p> : null}
            </Section>
          </div>
          <Section title={D.items}>
            <ul className="flex flex-col gap-2">
              {card.items.map((item, i) => (
                <li key={i} className="flex flex-col gap-0.5 rounded-xl bg-surface-tile p-3">
                  <span className="text-body font-medium text-fg-primary">
                    {`${D.quantity(formatNumber(item.quantity))} ${item.title || RETURNS.noProduct}`}
                  </span>
                  {item.reason ? (
                    <span className="text-body-sm text-fg-secondary">{D.reason(item.reason)}</span>
                  ) : null}
                  {item.note ? (
                    <span className="text-body-sm break-words text-fg-secondary">
                      {D.note(item.note)}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </Section>
          <Section title={D.status}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body-sm">
              <dt className="text-fg-muted">{card.byCustomer ? D.begun : D.begunByStaff}</dt>
              <dd className="text-fg-primary">{dateTime(card.begunAt)}</dd>
            </dl>
          </Section>
          <Actions
            key={card.id}
            card={card}
            permissions={permissions}
            storeHost={storeHost}
            onEnded={onClose}
          />
        </div>
      )}
    </Drawer>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-caption font-semibold tracking-wide text-fg-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Actions({
  card,
  permissions,
  storeHost,
  onEnded,
}: {
  card: Card;
  permissions: readonly string[];
  storeHost: string;
  /** A declined or cancelled return leaves the board: the drawer closes. */
  onEnded: () => void;
}) {
  const href = oldAdminHref(storeHost, card.orderId, "orders");
  const canWrite = permissions.includes("refunds.create");
  const action = canWrite ? cardAction(card) : null;
  return (
    <section className="flex flex-col gap-2.5 rounded-xl bg-surface-tile p-3.5">
      <h3 className="text-body font-bold text-fg-primary">{D.actions}</h3>
      {action === "decline" || action === "cancel" ? (
        <EndForm card={card} action={action} onEnded={onEnded} />
      ) : null}
      {action === "finish" || action === "reopen" ? (
        <FinishForm key={action} card={card} action={action} />
      ) : null}
      {canWrite ? <p className="text-body-sm text-fg-secondary">{D.oldAdmin}</p> : null}
      {canWrite && href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={pillClass("secondary", "w-fit")}
        >
          {D.openOld}
          <span className="sr-only">{SHELL.newTab}</span>
        </a>
      ) : null}
    </section>
  );
}

const failure = (e: unknown): string => {
  const status = e instanceof ApiError ? e.status : null;
  if (status === 403) return D.failed.forbidden;
  if (status === 409) return D.failed.conflict;
  return D.failed.other;
};

/** After a write the board, the order's returns and the order itself are read again. */
function useAfterWrite(card: Card) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["returns"] }),
      qc.invalidateQueries({ queryKey: ["return-notices", card.orderId] }),
      qc.invalidateQueries({ queryKey: ["order", card.orderId] }),
      qc.invalidateQueries({ queryKey: ["order-history", card.orderId] }),
      qc.invalidateQueries({ queryKey: ["order-queue"] }),
    ]);
}

/**
 * Decline a customer's request, or cancel an accepted one before anything arrived: Medusa's own
 * step first, then the message (the API takes one only once the return is declined or closed).
 * The return then leaves the board, so the outcome is said in a toast and the drawer closes.
 */
function EndForm({
  card,
  action,
  onEnded,
}: {
  card: Card;
  action: "decline" | "cancel";
  onEnded: () => void;
}) {
  const T = D[action];
  const [text, setText] = useState("");
  const body = messageBody(text);
  const reread = useAfterWrite(card);
  const toast = useToast();
  const save = useMutation({
    mutationFn: async (): Promise<"done" | "unsaved"> => {
      if (action === "decline") await adminFetch(declinePath(card.id), { method: "DELETE" });
      else await adminFetch(cancelPath(card.id), { method: "POST", body: {} });
      if (body === "none" || body === null) return "done";
      try {
        await adminFetch(noticePath(card.id), { method: "POST", body });
        return "done";
      } catch {
        // Medusa's step is done by now: say so.
        return "unsaved";
      }
    },
    onSuccess: (outcome) => {
      toast(
        outcome === "done"
          ? { variant: "success", tone: "dark", message: T.done }
          : { variant: "warning", message: D.messageUnsaved },
      );
      onEnded();
    },
    onSettled: reread,
  });
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line-default bg-surface-card p-3.5">
      <h4 className="text-body font-semibold text-fg-primary">{T.title}</h4>
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
      <Textarea
        label={D.message}
        helper={D.messageHelp}
        minRows={2}
        maxLength={RETURN_MESSAGE_MAX}
        validate={(v) => ([...v.trim()].length > RETURN_MESSAGE_MAX ? D.tooLong : null)}
        value={text}
        onValueChange={(v) => {
          setText(v);
          save.reset();
        }}
      />
      <Failure error={save.error} />
      <div className="flex justify-end">
        <Button
          variant="secondary"
          disabled={body === null || save.isPending || save.isSuccess}
          onClick={() => save.mutate()}
        >
          {save.isPending ? D.working : T.button}
        </Button>
      </div>
    </div>
  );
}

/** "Our work is finished", and taking that back. It refunds nothing. */
function FinishForm({ card, action }: { card: Card; action: "finish" | "reopen" }) {
  const T = D[action];
  const reread = useAfterWrite(card);
  const toast = useToast();
  const save = useMutation({
    mutationFn: () =>
      adminFetch(noticePath(card.id), {
        method: "POST",
        body: { finished: action === "finish" },
      }),
    onSuccess: () => toast({ variant: "success", tone: "dark", message: T.done }),
    onSettled: reread,
  });
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line-default bg-surface-card p-3.5">
      <h4 className="text-body font-semibold text-fg-primary">{T.title}</h4>
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
      <Failure error={save.error} />
      <div className="flex justify-end">
        <Button
          variant={action === "finish" ? "primary" : "secondary"}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? D.working : T.button}
        </Button>
      </div>
    </div>
  );
}

function Failure({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="text-body-sm text-status-danger-text">
      {failure(error)}
    </p>
  ) : null;
}
