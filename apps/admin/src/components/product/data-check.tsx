"use client";

import { Alert, Button, formatDate } from "@technova/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { activityKey } from "../../lib/activity.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import {
  CHECK_REASONS,
  checksPath,
  flagBody,
  flagPath,
  flagReady,
  NO_FLAG,
  NOTE_MAX,
  openCheck,
  productHref,
  resolvePath,
  suggestedReasons,
  type CheckAnswer,
  type CheckReason,
  type FlagForm,
  type Twin,
} from "../../lib/checks.ts";
import { CHECKS as T, PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import { SECTION } from "../../lib/product.ts";
import { readAgain } from "../../lib/read-again.ts";
import { CardScope, useProduct } from "./context.ts";
import { useLeaveWarning } from "./use-leave-warning.ts";

/** Scrolled to from "Needs work": clear of the head that stays in view. */
const HEAD_CLEAR = "md:scroll-mt-(--product-head)";
const TILE = "flex flex-col gap-3 rounded-tile border p-4 md:p-5";

/**
 * The data check banner (issue 2365), above the cards: the open check (reasons, note, "Mark as
 * checked") and the products that look the same, each a link to its own screen. Staff can flag
 * the product for a check; only a role with `catalogue.edit` is offered "also take it off the
 * website". The API enforces all of it; a role that may only read sees the banner alone.
 */
export function DataCheck() {
  const { product, rights } = useProduct();
  const qc = useQueryClient();
  const key = ["product-check", product.id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => adminFetch<CheckAnswer>(checksPath(product.id)),
    refetchOnWindowFocus: false,
  });
  // A save that changes the product can make it look like another one, or no longer.
  const seen = useRef(product.updated_at);
  useEffect(() => {
    if (seen.current === product.updated_at) return;
    seen.current = product.updated_at;
    void readAgain(qc, ["product-check", product.id]);
  }, [qc, product.id, product.updated_at]);
  const [done, setDone] = useState<string | null>(null);
  const refresh = (said: string) => {
    setDone(said);
    void qc.invalidateQueries({ queryKey: key });
    // The activity card (#2364) lists the flag and the resolve.
    void qc.invalidateQueries({ queryKey: activityKey(product.id) });
  };

  // The banner is a hint: while it loads, or when it could not be read, the screen goes on
  // without it (Retry stays offered, one line). "Needs work" links here in every state; empty,
  // it takes no room among the cards.
  if (query.isPending) return <div id={SECTION.checks} className={`absolute ${HEAD_CLEAR}`} />;
  const state = query.isError
    ? query.error instanceof ApiError
      ? query.error.state
      : "error"
    : null;
  if (state === "forbidden" || state === "session") return null;
  const text = SCREEN_STATES[state === "unavailable" ? "unavailable" : "error"];
  const failed = state ? (
    <Alert
      variant="warning"
      title={text.title}
      action={
        <Button type="button" variant="secondary" onClick={() => void query.refetch()}>
          {text.action}
        </Button>
      }
    >
      {text.body}
    </Alert>
  ) : null;
  // Read before: what is known stays, and a flag being typed with it.
  if (!query.data) {
    return (
      <div id={SECTION.checks} className={HEAD_CLEAR}>
        {failed}
      </div>
    );
  }
  const check = openCheck(query.data);
  const twins = query.data.twins;
  return (
    <div id={SECTION.checks} className={`flex flex-col gap-3 ${HEAD_CLEAR}`}>
      {failed}
      <p role="status" className="sr-only">
        {done ?? ""}
      </p>
      {check ? (
        <OpenCheck
          reasons={check.reasons}
          note={check.note}
          flaggedAt={check.flagged_at}
          canResolve={rights.text}
          onResolved={() => refresh(T.checked)}
          onGone={() => void qc.invalidateQueries({ queryKey: key })}
        />
      ) : null}
      {twins.length ? <Duplicates twins={twins} /> : null}
      {rights.text && !check ? (
        <FlagForCheck twins={twins} canDraft={rights.edit} onFlagged={() => refresh(T.flagged)} />
      ) : null}
    </div>
  );
}

function OpenCheck({
  reasons,
  note,
  flaggedAt,
  canResolve,
  onResolved,
  onGone,
}: {
  reasons: string[];
  note: string | null;
  flaggedAt: string | null;
  canResolve: boolean;
  onResolved: () => void;
  /** Someone else resolved it meanwhile (404): read the checks again. */
  onGone: () => void;
}) {
  const { product } = useProduct();
  const titleId = useId();
  const resolve = useMutation({
    mutationFn: () => adminFetch(resolvePath(product.id), { method: "POST", body: {} }),
    onSuccess: onResolved,
    onError: (error) => {
      if (error instanceof ApiError && error.status === 404) onGone();
    },
  });
  return (
    <section
      aria-labelledby={titleId}
      className={`${TILE} border-status-warning bg-status-warning-soft`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 id={titleId} className="text-body-lg font-bold text-fg-primary">
            {T.needsCheck}
          </h2>
          <ul className="flex flex-wrap gap-1.5">
            {reasons.map((r) => (
              <li
                key={r}
                className="rounded-full bg-surface-card px-2.5 py-0.5 text-body-sm font-semibold text-status-warning-text"
              >
                {T.reasons[r as CheckReason] ?? r}
              </li>
            ))}
          </ul>
        </div>
        {canResolve ? (
          <Button
            type="button"
            variant="secondary"
            loading={resolve.isPending}
            onClick={() => resolve.mutate()}
          >
            {resolve.isPending ? T.marking : T.markChecked}
          </Button>
        ) : null}
      </div>
      {note ? (
        <p className="text-body break-words whitespace-pre-line text-fg-primary">{note}</p>
      ) : null}
      {flaggedAt ? (
        <p className="text-caption text-fg-secondary">{T.flaggedOn(formatDate(flaggedAt))}</p>
      ) : null}
      {resolve.isError ? <Failed error={resolve.error} /> : null}
    </section>
  );
}

function Duplicates({ twins }: { twins: Twin[] }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={`${TILE} border-status-info bg-status-info-soft`}>
      <h2 id={titleId} className="text-body-lg font-bold text-fg-primary">
        {T.duplicates}
      </h2>
      <ul className="flex flex-col gap-1">
        {twins.map((t) => (
          <li key={t.id} className="min-w-0 break-words">
            <Link
              href={productHref(t.id)}
              className="text-body font-semibold text-brand-primary-text underline-offset-2 hover:underline"
            >
              {t.title}
            </Link>
            <span className="text-body-sm text-fg-secondary"> · /{t.handle}</span>
          </li>
        ))}
      </ul>
      <p className="text-body-sm text-fg-secondary">{T.duplicatesHelp}</p>
    </section>
  );
}

function FlagForCheck({
  twins,
  canDraft,
  onFlagged,
}: {
  twins: Twin[];
  canDraft: boolean;
  onFlagged: () => void;
}) {
  const { product, send } = useProduct();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FlagForm>(NO_FLAG);
  const [tried, setTried] = useState(false);
  const noteId = useId();
  const dirty = open && (form.reasons.length > 0 || form.note.trim() !== "" || form.draft);
  useLeaveWarning(dirty);
  const suggested = suggestedReasons(twins);

  const flag = useMutation({
    mutationFn: async () => {
      const body = flagBody(form);
      // Taking it off the website changes the product: that write goes through the screen's
      // "changed meanwhile" check and reads the product again; a flag alone does not touch it.
      if (body.draft) await send(flagPath(product.id), body);
      else await adminFetch(flagPath(product.id), { method: "POST", body });
    },
    onSuccess: () => {
      setOpen(false);
      setForm(NO_FLAG);
      setTried(false);
      onFlagged();
    },
  });

  if (!open) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-tile border border-dashed border-line-strong px-4 py-2.5">
        <p className="text-body-sm text-fg-secondary">{T.flagIntro}</p>
        <Button type="button" variant="ghost" onClick={() => setOpen(true)}>
          {T.flag}
        </Button>
      </div>
    );
  }

  const toggle = (r: CheckReason) =>
    setForm((f) => ({
      ...f,
      reasons: f.reasons.includes(r) ? f.reasons.filter((x) => x !== r) : [...f.reasons, r],
    }));
  const noteCount = form.note.trim().length;
  const noteTooLong = noteCount > NOTE_MAX;
  const submit = () => {
    setTried(true);
    if (flagReady(form) && !flag.isPending) flag.mutate();
  };

  return (
    <section
      aria-label={T.flag}
      className={`${TILE} border-line-default bg-surface-card shadow-card`}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-body font-semibold text-fg-primary">{T.what}</legend>
        <div className="flex flex-wrap gap-2">
          {CHECK_REASONS.map((r) => {
            const on = form.reasons.includes(r);
            return (
              <button
                key={r}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(r)}
                className={
                  "rounded-full border px-3 py-1 text-body-sm font-semibold focus-visible:shadow-focus focus-visible:outline-none " +
                  (on
                    ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                    : "border-line-default bg-surface-page text-fg-secondary hover:border-brand-primary")
                }
              >
                {T.reasons[r]}
                {suggested.includes(r) && !on ? (
                  <span className="text-caption font-normal text-brand-primary-text">
                    {` (${T.suggested})`}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        {tried && !form.reasons.length ? (
          <p role="alert" className="text-caption text-status-danger-text">
            {T.pickReason}
          </p>
        ) : null}
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={noteId} className="text-body font-medium text-fg-primary">
          {T.note}
        </label>
        <textarea
          id={noteId}
          rows={3}
          value={form.note}
          aria-invalid={noteTooLong || undefined}
          aria-describedby={`${noteId}-help`}
          onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
          className={
            "w-full rounded-input bg-surface-card px-3.5 py-3 text-body text-fg-primary outline-none focus:shadow-focus " +
            (noteTooLong
              ? "border-2 border-status-danger"
              : "border border-line-strong focus:border-brand-primary")
          }
        />
        <p
          id={`${noteId}-help`}
          className={`text-caption ${noteTooLong ? "text-status-danger-text" : "text-fg-muted"}`}
        >
          {noteTooLong ? PRODUCT.tooLong(NOTE_MAX) : T.noteHelp}{" "}
          {PRODUCT.count(noteCount, NOTE_MAX)}
        </p>
      </div>
      {canDraft ? (
        <label className="flex items-start gap-2 text-body text-fg-primary">
          <input
            type="checkbox"
            checked={form.draft}
            onChange={(e) => setForm((f) => ({ ...f, draft: e.target.checked }))}
            className="mt-1 size-4 accent-brand-primary"
          />
          <span className="flex flex-col">
            {T.draft}
            <span className="text-caption text-fg-muted">{T.draftHelp}</span>
          </span>
        </label>
      ) : null}
      {flag.isError ? <Failed error={flag.error} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        {/* The flag shows once there is something to send (owner, 1 Jan 2027). */}
        {form.reasons.length || flag.isPending ? (
          <Button type="button" loading={flag.isPending} onClick={submit}>
            {flag.isPending ? T.flagging : T.flag}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setOpen(false);
            setForm(NO_FLAG);
            setTried(false);
            flag.reset();
          }}
        >
          {T.cancel}
        </Button>
      </div>
    </section>
  );
}

function Failed({ error }: { error: Error }) {
  const { reload } = useProduct();
  const scope = useContext(CardScope);
  const state = error instanceof ApiError ? error.state : "error";
  if (state === "session") return null;
  if (state === "conflict") {
    return (
      <Alert
        variant="warning"
        live
        title={SCREEN_STATES.conflict.title}
        action={
          <Button type="button" variant="secondary" onClick={() => void reload(scope)}>
            {SCREEN_STATES.conflict.action}
          </Button>
        }
      >
        {SCREEN_STATES.conflict.body}
      </Alert>
    );
  }
  return (
    <Alert variant="error" live title={SCREEN_STATES[state].title}>
      {SCREEN_STATES[state].body}
    </Alert>
  );
}
