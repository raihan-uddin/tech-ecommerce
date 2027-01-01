"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Drawer, Select, formatNumber, formatPrice } from "@technova/ui";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { RETURNS, SHELL } from "../../lib/messages.ts";
import { dateTime, orderNumber } from "../../lib/orders.ts";
import { oldAdminHref } from "../../lib/product.ts";
import {
  NOTE_MAX,
  NOT_CHARGED,
  NOT_COMING,
  RETURN_MESSAGE_MAX,
  acceptPath,
  cancelPath,
  cardSteps,
  declinePath,
  dismissItemsPath,
  messageBody,
  notChargedBody,
  notChargedPath,
  notComingBody,
  notComingPath,
  notComingReasons,
  noticePath,
  receiveBodies,
  receiveConfirmPath,
  receiveItemsPath,
  receivePath,
  type Card,
  type NotCharged,
  type NotComing,
} from "../../lib/returns.ts";
import { LoadingState } from "../screen-state.tsx";
import { TextField, Textarea, pillClass, useToast } from "../ui/index.ts";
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
  const steps = canWrite ? cardSteps(card) : [];
  const repl = card.replacement;
  return (
    <section className="flex flex-col gap-2.5 rounded-xl bg-surface-tile p-3.5">
      <h3 className="text-body font-bold text-fg-primary">{D.actions}</h3>
      {steps.map((step) => {
        switch (step) {
          case "accept":
            return (
              <OneStep
                key={step}
                card={card}
                text={D.accept}
                primary
                send={() => adminFetch(acceptPath(card.id), { method: "POST", body: {} })}
              />
            );
          case "decline":
          case "cancel":
            return <EndForm key={step} card={card} action={step} onEnded={onEnded} />;
          case "receive":
            return <ReceiveForm key={step} card={card} />;
          case "finish":
          case "reopen":
            return (
              <OneStep
                key={step}
                card={card}
                text={D[step]}
                primary={step === "finish"}
                send={() =>
                  adminFetch(noticePath(card.id), {
                    method: "POST",
                    body: { finished: step === "finish" },
                  })
                }
              />
            );
          case "finish_part":
            return <FinishPartForm key={step} card={card} />;
          case "not_coming":
            return repl ? <NotComingForm key={step} card={card} repl={repl} /> : null;
          case "not_charged":
            return repl ? <NotChargedForm key={step} card={card} amount={repl.notCharged} /> : null;
        }
      })}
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

const Box = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-2.5 rounded-xl border border-line-default bg-surface-card p-3.5">
    {children}
  </div>
);

/** One button, one call: accepting, "finished" and taking it back. */
function OneStep({
  card,
  text,
  primary,
  send,
}: {
  card: Card;
  text: { title: string; help: string; button: string; done: string };
  primary?: boolean;
  send: () => Promise<unknown>;
}) {
  const reread = useAfterWrite(card);
  const toast = useToast();
  const save = useMutation({
    mutationFn: send,
    onSuccess: () => toast({ variant: "success", tone: "dark", message: text.done }),
    onSettled: reread,
  });
  return (
    <Box>
      <h4 className="text-body font-semibold text-fg-primary">{text.title}</h4>
      <p className="text-body-sm text-fg-secondary">{text.help}</p>
      <Failure error={save.error} />
      <div className="flex justify-end">
        <Button
          variant={primary ? "primary" : "secondary"}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? D.working : text.button}
        </Button>
      </div>
    </Box>
  );
}

const R = D.receive;
/** "" is 0; anything but a whole number of up to 3 digits is NaN (refused by receiveBodies). */
const countOf = (text: string) =>
  text.trim() === "" ? 0 : /^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN;

/**
 * Receiving, as Medusa's own receive form does it: begin, the good pieces (back to stock at the
 * return's location), the damaged ones (not), confirm. The server allows each step only at the
 * staff member's own stock locations. If a later step fails, the begun receive is dropped, so the
 * order is not left with an open change; if even that fails, staff are sent to the old admin.
 * Every count starts at 0: nothing goes back to stock unless staff count it.
 */
function ReceiveForm({ card }: { card: Card }) {
  const lines = card.items.filter((i) => i.remaining > 0);
  const [typed, setTyped] = useState<Record<string, { good: string; damaged: string }>>({});
  const counts = Object.fromEntries(
    lines.map((l) => [
      l.itemId,
      {
        good: countOf(typed[l.itemId]?.good ?? ""),
        damaged: countOf(typed[l.itemId]?.damaged ?? ""),
      },
    ]),
  );
  const bodies = receiveBodies(lines, counts);
  const counted = Object.values(counts).some((c) => c.good || c.damaged);
  const reread = useAfterWrite(card);
  const toast = useToast();
  const save = useMutation({
    mutationFn: async (): Promise<"done" | "half" | "unsure"> => {
      if (!bodies) return "done";
      await adminFetch(receivePath(card.id), { method: "POST", body: {} });
      try {
        if (bodies.receive) {
          await adminFetch(receiveItemsPath(card.id), { method: "POST", body: bodies.receive });
        }
        if (bodies.dismiss) {
          await adminFetch(dismissItemsPath(card.id), { method: "POST", body: bodies.dismiss });
        }
      } catch (e) {
        // A step before confirm failed: nothing is received yet, so drop the begun receive.
        try {
          await adminFetch(receivePath(card.id), { method: "DELETE" });
        } catch {
          return "half";
        }
        throw e;
      }
      try {
        await adminFetch(receiveConfirmPath(card.id), { method: "POST", body: {} });
      } catch {
        // The confirm may have gone through upstream, and someone else may have begun a new
        // receive since: drop nothing. The return is read again (onSettled) for staff to check.
        return "unsure";
      }
      return "done";
    },
    onSuccess: (outcome) => {
      if (outcome === "done") {
        setTyped({});
        toast({ variant: "success", tone: "dark", message: R.done });
      }
    },
    onSettled: reread,
  });
  const error = save.error;
  const failed =
    save.data === "half"
      ? R.halfDone
      : save.data === "unsure"
        ? R.unsure
        : error instanceof ApiError && error.status === 403
          ? R.forbidden
          : error
            ? failure(error)
            : null;
  const set = (id: string, key: "good" | "damaged", v: string) => {
    setTyped((t) => ({ ...t, [id]: { good: "", damaged: "", ...t[id], [key]: v } }));
    save.reset();
  };
  return (
    <Box>
      <h4 className="text-body font-semibold text-fg-primary">{R.title}</h4>
      <p className="text-body-sm text-fg-secondary">{R.help}</p>
      {lines.map((l) => {
        const c = counts[l.itemId]!;
        const bad =
          Number.isNaN(c.good) || Number.isNaN(c.damaged) || c.good + c.damaged > l.remaining;
        const title = l.title || RETURNS.noProduct;
        return (
          <fieldset key={l.itemId} className="flex flex-col gap-2">
            <legend className="text-body-sm font-semibold text-fg-primary">
              {`${title} · ${R.left(formatNumber(l.remaining))}`}
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <TextField
                label={R.good(title)}
                inputMode="numeric"
                value={typed[l.itemId]?.good ?? ""}
                onValueChange={(v) => set(l.itemId, "good", v)}
                error={bad ? R.tooMany : undefined}
              />
              <TextField
                label={R.damaged(title)}
                inputMode="numeric"
                value={typed[l.itemId]?.damaged ?? ""}
                onValueChange={(v) => set(l.itemId, "damaged", v)}
              />
            </div>
          </fieldset>
        );
      })}
      {failed ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {failed}
        </p>
      ) : null}
      {!counted ? <p className="text-body-sm text-fg-muted">{R.nothing}</p> : null}
      <div className="flex justify-end">
        <Button disabled={!bodies || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? D.working : R.button}
        </Button>
      </div>
    </Box>
  );
}

/** Asks once more before a step that cannot be undone, in place (no second dialog). */
function Confirmed({
  label,
  question,
  disabled,
  pending,
  onGo,
}: {
  label: string;
  question: string;
  disabled: boolean;
  pending: boolean;
  onGo: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <div className="flex justify-end">
        <Button variant="secondary" disabled={disabled || pending} onClick={() => setAsking(true)}>
          {label}
        </Button>
      </div>
    );
  }
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2">
      <p className="text-body-sm font-semibold text-fg-primary">{question}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={pending} onClick={() => setAsking(false)}>
          {D.goBack}
        </Button>
        <Button
          disabled={disabled || pending}
          onClick={() => {
            onGo();
            setAsking(false);
          }}
        >
          {pending ? D.working : D.confirmLabel}
        </Button>
      </div>
    </div>
  );
}

const NC = D.notComing;

/** A replacement's old product will not come back (the old admin's replacement card). */
function NotComingForm({ card, repl }: { card: Card; repl: NonNullable<Card["replacement"]> }) {
  const reasons = notComingReasons(repl.sentBack);
  const [reason, setReason] = useState<NotComing | "">(reasons.length === 1 ? reasons[0]! : "");
  const [note, setNote] = useState("");
  const asksNote = repl.sentBack && reason === "lost";
  const body = notComingBody(reason, repl.owed, asksNote ? note : "", repl.sentBack);
  const reread = useAfterWrite(card);
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => adminFetch(notComingPath(card.id), { method: "POST", body: body! }),
    onSuccess: () => toast({ variant: "success", tone: "dark", message: NC.done }),
    onSettled: reread,
  });
  const owed = repl.owed ? NC.owed(formatPrice(repl.owed)) : NC.nothingOwed;
  return (
    <Box>
      <h4 className="text-body font-semibold text-fg-primary">{NC.title}</h4>
      <p className="text-body-sm text-fg-secondary">{NC.help}</p>
      {repl.sentBack ? (
        <p className="text-body-sm text-status-warning-text">{NC.sentBack}</p>
      ) : null}
      <Select
        label={NC.reason}
        placeholder={NC.choose}
        value={reason}
        options={reasons.map((r) => ({ value: r, label: NC.reasons[r] }))}
        onChange={(e) => {
          setReason(e.target.value as NotComing | "");
          save.reset();
        }}
      />
      {asksNote ? (
        <Textarea
          label={NC.note}
          minRows={2}
          maxLength={NOTE_MAX}
          value={note}
          onValueChange={(v) => {
            setNote(v);
            save.reset();
          }}
        />
      ) : null}
      <Failure error={save.error} />
      <Confirmed
        label={NC.button}
        question={`${NC.help} ${owed}`}
        disabled={!body}
        pending={save.isPending}
        onGo={() => save.mutate()}
      />
    </Box>
  );
}

/** Part of a replacement's old products came back, and the rest will not. */
function FinishPartForm({ card }: { card: Card }) {
  const [reason, setReason] = useState<NotComing | "">("");
  const reread = useAfterWrite(card);
  const toast = useToast();
  const save = useMutation({
    mutationFn: () =>
      adminFetch(noticePath(card.id), { method: "POST", body: { finished: true, reason } }),
    onSuccess: () => toast({ variant: "success", tone: "dark", message: D.finishPart.done }),
    onSettled: reread,
  });
  return (
    <Box>
      <h4 className="text-body font-semibold text-fg-primary">{D.finishPart.title}</h4>
      <p className="text-body-sm text-fg-secondary">{D.finishPart.help}</p>
      <Select
        label={NC.reason}
        placeholder={NC.choose}
        value={reason}
        options={NOT_COMING.map((r) => ({ value: r, label: NC.reasons[r] }))}
        onChange={(e) => {
          setReason(e.target.value as NotComing | "");
          save.reset();
        }}
      />
      <Failure error={save.error} />
      <div className="flex justify-end">
        <Button disabled={!reason || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? D.working : D.finishPart.button}
        </Button>
      </div>
    </Box>
  );
}

const NP = D.notCharged;

/** The customer does not pay for the old product: the server's figure, sent back unchanged. */
function NotChargedForm({ card, amount }: { card: Card; amount: number }) {
  const [reason, setReason] = useState<NotCharged | "">("");
  const body = notChargedBody(reason, amount);
  const taka = formatPrice(amount);
  const reread = useAfterWrite(card);
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => adminFetch(notChargedPath(card.id), { method: "POST", body: body! }),
    onSuccess: () => toast({ variant: "success", tone: "dark", message: NP.done(taka) }),
    onSettled: reread,
  });
  return (
    <Box>
      <h4 className="text-body font-semibold text-fg-primary">{NP.title}</h4>
      <p className="text-body-sm text-fg-secondary">{NP.help(taka)}</p>
      <Select
        label={NP.reason}
        placeholder={NC.choose}
        value={reason}
        options={NOT_CHARGED.map((r) => ({ value: r, label: NP.reasons[r] }))}
        onChange={(e) => {
          setReason(e.target.value as NotCharged | "");
          save.reset();
        }}
      />
      <Failure error={save.error} />
      <Confirmed
        label={NP.button(taka)}
        question={NP.help(taka)}
        disabled={!body}
        pending={save.isPending}
        onGo={() => save.mutate()}
      />
    </Box>
  );
}

function Failure({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="text-body-sm text-status-danger-text">
      {failure(error)}
    </p>
  ) : null;
}
