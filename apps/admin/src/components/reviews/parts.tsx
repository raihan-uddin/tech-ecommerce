"use client";

import { Button, Modal, cx } from "@technova/ui";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { isProductId } from "../../lib/admin-api.ts";
import { REVIEWS as T } from "../../lib/messages.ts";
import {
  blockWrite,
  removeWrite,
  type Author,
  type Kind,
  type ReviewRights,
} from "../../lib/reviews.ts";
import { pillClass } from "../ui/index.ts";
import type { Moderation } from "./use-moderation.ts";

/** What a review card and a question card share (A11 145:1163). */

const TONE = {
  good: "bg-status-success-soft text-status-success-text",
  bad: "bg-status-danger-soft text-status-danger-text",
  plain: "bg-surface-tile text-fg-secondary",
} as const;

export function Pill({ tone, children }: { tone: keyof typeof TONE; children: ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex w-fit rounded-full px-2.5 py-1 text-caption font-semibold whitespace-nowrap",
        TONE[tone],
      )}
    >
      {children}
    </span>
  );
}

export const nameOf = (row: Author) => row.author_name ?? T.customer;

/** Hidden or Rejected, a blocked author, and a name customers do not get to see. */
export function AuthorNotes({ row }: { row: Author & { status: string } }) {
  return (
    <>
      {T.status[row.status] ? <Pill tone="plain">{T.status[row.status]}</Pill> : null}
      {row.author_blocked ? <Pill tone="bad">{T.blocked}</Pill> : null}
      {row.author_hidden ? <Pill tone="plain">{T.nameHidden}</Pill> : null}
    </>
  );
}

export function ProductName({
  row,
  rights,
}: {
  row: { product_id: string; product_title: string | null };
  rights: ReviewRights;
}) {
  if (!row.product_title) return <>{T.noProduct}</>;
  if (!rights.product || !isProductId(row.product_id)) return <>{row.product_title}</>;
  return (
    <Link
      href={`/catalogue/products/${row.product_id}`}
      className="rounded-sm hover:text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {row.product_title}
    </Link>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-body-sm text-status-danger-text">
      {children}
    </p>
  );
}

/** Text typed for a row somebody else changed meanwhile: nothing is saved over their change unseen. */
export function StaleNotice({
  gone,
  onKeep,
  onDrop,
}: {
  gone: boolean;
  onKeep: () => void;
  onDrop: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 rounded-xl bg-status-warning-soft px-3.5 py-2.5 text-body-sm text-fg-primary"
    >
      <p>{gone ? T.stale.gone : T.stale.changed}</p>
      <div className="flex flex-wrap gap-2">
        {gone ? null : (
          <button type="button" className={pillClass("secondary")} onClick={onKeep}>
            {T.stale.keep}
          </button>
        )}
        <button type="button" className={pillClass("secondary")} onClick={onDrop}>
          {T.stale.drop}
        </button>
      </div>
    </div>
  );
}

export function Confirm({
  ask,
  onYes,
  onClose,
}: {
  ask: { title: string; body: string; confirm: string } | null;
  onYes: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={ask !== null}
      onClose={onClose}
      title={ask?.title ?? ""}
      closeLabel={T.close}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {T.cancel}
          </Button>
          <Button
            onClick={() => {
              onClose();
              onYes();
            }}
          >
            {ask?.confirm}
          </Button>
        </div>
      }
    >
      <p className="text-body text-fg-primary">{ask?.body}</p>
    </Modal>
  );
}

/** Delete and Block customer, for a role that may: each asks first. */
export function RemoveAndBlock({
  kind,
  row,
  what,
  rights,
  moderation,
  onSaved,
}: {
  kind: Kind;
  row: Author & { id: string; updated_at: string };
  what: string;
  rights: ReviewRights;
  moderation: Moderation;
  onSaved: () => void;
}) {
  const [asking, setAsking] = useState<"remove" | "block" | null>(null);
  const { run, busy } = moderation;
  const ask =
    asking === "remove"
      ? T.removeAsk
      : asking === "block"
        ? { ...T.blockAsk, title: T.blockAsk.title(nameOf(row)) }
        : null;
  return (
    <>
      {rights.remove ? (
        <button
          type="button"
          className={pillClass("ghost")}
          aria-label={T.actions.of(T.actions.remove, what)}
          disabled={busy}
          onClick={() => setAsking("remove")}
        >
          {T.actions.remove}
        </button>
      ) : null}
      {rights.block && !row.author_blocked ? (
        <button
          type="button"
          className={pillClass("ghost")}
          aria-label={T.actions.of(T.actions.block, what)}
          disabled={busy}
          onClick={() => setAsking("block")}
        >
          {T.actions.block}
        </button>
      ) : null}
      <Confirm
        ask={ask}
        onClose={() => setAsking(null)}
        onYes={() =>
          asking === "remove"
            ? run({ id: row.id, write: removeWrite(kind, row), done: T.done.removed, onSaved })
            : run({ id: row.id, write: blockWrite(kind, row.id), done: T.done.blocked })
        }
      />
    </>
  );
}
