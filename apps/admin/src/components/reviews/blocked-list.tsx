"use client";

import { formatDate } from "@technova/ui";
import Link from "next/link";
import { useState } from "react";
import { isCustomerId } from "../../lib/admin-api.ts";
import { REVIEWS as T } from "../../lib/messages.ts";
import { unblockWrite, type Block } from "../../lib/reviews.ts";
import { ResponsiveTable, cardClass, pillClass, type Column } from "../ui/index.ts";
import { Alert, Confirm, isolated } from "./parts.tsx";
import type { Moderation } from "./use-moderation.ts";

/** Customers who may not write reviews or questions, with Unblock. */
export function BlockedList({
  blocks,
  moderation,
}: {
  blocks: readonly Block[];
  moderation: Moderation;
}) {
  const [asking, setAsking] = useState<Block | null>(null);
  const { run, busy, problem } = moderation;
  const nameOf = (b: Block) => b.customer_name ?? T.customer;
  const columns: Column<Block>[] = [
    {
      key: "customer",
      header: T.columns.customer,
      phone: "title",
      cell: (b) =>
        isCustomerId(b.customer_id) ? (
          <Link
            href={`/customers/${b.customer_id}`}
            className="rounded-sm font-semibold break-words text-fg-primary hover:text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            <bdi>{nameOf(b)}</bdi>
          </Link>
        ) : (
          <bdi>{nameOf(b)}</bdi>
        ),
    },
    { key: "since", header: T.columns.since, cell: (b) => formatDate(b.created_at) },
    {
      key: "actions",
      header: <span className="sr-only">{T.columns.actions}</span>,
      align: "end",
      cell: (b) => (
        <button
          type="button"
          className={pillClass("secondary")}
          aria-label={T.actions.of(T.actions.unblock, nameOf(b))}
          disabled={busy}
          onClick={() => setAsking(b)}
        >
          {T.actions.unblock}
        </button>
      ),
    },
  ];
  return (
    <div className={cardClass}>
      <p className="text-body-sm text-fg-muted">{T.blockedHelp}</p>
      {problem ? <Alert>{problem.text}</Alert> : null}
      <ResponsiveTable
        caption={T.list.blocks}
        columns={columns}
        rows={blocks}
        rowKey={(b) => b.id}
      />
      <Confirm
        ask={
          asking ? { ...T.unblockAsk, title: T.unblockAsk.title(isolated(nameOf(asking))) } : null
        }
        onClose={() => setAsking(null)}
        onYes={() => {
          if (!asking) return;
          run({
            id: asking.id,
            write: unblockWrite(asking.id),
            done: T.done.unblocked,
            already: { kind: "gone", text: T.done.alreadyUnblocked },
          });
        }}
      />
    </div>
  );
}
