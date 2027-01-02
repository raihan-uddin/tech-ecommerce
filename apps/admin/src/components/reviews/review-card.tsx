"use client";

import { Checkbox, Rating, formatDate } from "@technova/ui";
import { useEffect, useRef, useState } from "react";
import { REVIEWS as T } from "../../lib/messages.ts";
import { oneClick } from "../../lib/one-click.ts";
import { STAFF_TEXT_MAX, reviewWrite, type Review, type ReviewRights } from "../../lib/reviews.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { Textarea, cardClass, pillClass } from "../ui/index.ts";
import {
  Alert,
  AuthorNotes,
  Pill,
  ProductName,
  RemoveAndBlock,
  StaleNotice,
  nameOf,
  useDropAsk,
} from "./parts.tsx";
import { pressProps, type Moderation } from "./use-moderation.ts";

/** One review (A11): who, stars, product, the text, the shop's reply and what staff may do. */
export function ReviewCard({
  review,
  gone,
  rights,
  moderation,
  tick,
  onDraft,
}: {
  review: Review;
  /** It left the list while a reply was being written. */
  gone: boolean;
  rights: ReviewRights;
  moderation: Moderation;
  /** The bulk approve box, on the pending tab. */
  tick?: { on: boolean; disabled: boolean; set: (on: boolean) => void };
  onDraft: (id: string, row: Review | null) => void;
}) {
  // The reply being written and the review's version when it was opened; null = not open.
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null);
  const { run, busy, settling, problem } = moderation;
  const published = review.status === "approved";
  const reply = draft?.text.trim() ?? "";
  const dirty = draft !== null && reply !== (review.reply ?? "");
  const stale = draft !== null && (gone || draft.base !== review.updated_at);
  useLeaveWarning(dirty);
  useEffect(() => {
    onDraft(review.id, dirty ? review : null);
    // Held as it was when the writing began.
  }, [dirty]);

  const who = nameOf(review);
  const close = () => setDraft(null);
  const { closing, dialog } = useDropAsk(dirty);
  const replyButton = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    close();
    setTimeout(() => replyButton.current?.focus(), 0);
  };
  const send = (change: Parameters<typeof reviewWrite>[1], done: string) =>
    run({ id: review.id, write: reviewWrite(review, change), done, onSaved: close });
  const named = (action: string) => T.actions.of(action, who);

  return (
    <li className={cardClass} data-testid="review">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {tick ? (
          <Checkbox
            label={<span className="sr-only">{T.bulk.select(who)}</span>}
            checked={tick.on}
            disabled={tick.disabled}
            onChange={(e) => tick.set(e.target.checked)}
          />
        ) : null}
        <h3 className="min-w-0 text-body-lg font-bold break-words text-fg-primary">
          <bdi>{who}</bdi>
        </h3>
        <Rating value={review.rating} label={T.rated(review.rating)} />
        <p className="min-w-0 text-body-sm break-words text-fg-secondary">
          {T.on} <ProductName row={review} rights={rights} /> · {formatDate(review.created_at)}
        </p>
        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          <AuthorNotes row={review} />
          {/* The shop takes a review only from a customer who received the product. */}
          <Pill tone="good">{T.verified}</Pill>
        </div>
      </div>
      <div className="flex flex-col gap-1 text-body text-fg-primary">
        {review.title ? (
          <p className="font-semibold break-words">
            <bdi>{review.title}</bdi>
          </p>
        ) : null}
        <p className="break-words whitespace-pre-wrap">
          <bdi>{review.text}</bdi>
        </p>
      </div>
      {review.reply ? (
        <div className="rounded-xl bg-surface-tile px-3.5 py-2.5 text-body-sm">
          <p className="font-semibold text-fg-secondary">{T.shopReply}</p>
          <p className="break-words whitespace-pre-wrap text-fg-primary">{review.reply}</p>
        </div>
      ) : null}
      {draft ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!dirty || !reply || reply.length > STAFF_TEXT_MAX || stale || busy || settling) {
              return;
            }
            send(
              { ...(published ? {} : { status: "approved" }), reply },
              published ? T.done.replied : T.done.approved,
            );
          }}
        >
          <Textarea
            label={T.form.reply}
            helper={T.form.replyHelp}
            maxLength={STAFF_TEXT_MAX}
            value={draft.text}
            autoFocus
            onValueChange={(text) => setDraft({ ...draft, text })}
          />
          {stale ? (
            <StaleNotice
              settling={settling}
              gone={gone}
              onKeep={() => setDraft({ ...draft, base: review.updated_at })}
              onDrop={close}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                {...pressProps(settling, "primary")}
                disabled={busy || !dirty || !reply || reply.length > STAFF_TEXT_MAX}
              >
                {published ? T.form.saveReply : T.form.approveReply}
              </button>
              {published && review.reply ? (
                <button
                  type="button"
                  {...pressProps(settling, "secondary", () =>
                    closing(() => send({ reply: null }, T.done.replyRemoved)),
                  )}
                  disabled={busy}
                >
                  {T.actions.removeReply}
                </button>
              ) : null}
              <button
                type="button"
                className={pillClass("ghost")}
                onClick={oneClick(() => closing(cancel))}
              >
                {T.form.cancel}
              </button>
            </div>
          )}
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {published ? null : (
            <button
              type="button"
              {...pressProps(settling, "primary", () =>
                send({ status: "approved" }, T.done.approved),
              )}
              aria-label={named(T.actions.approve)}
              disabled={busy}
            >
              {T.actions.approve}
            </button>
          )}
          <button
            type="button"
            className={pillClass("secondary")}
            ref={replyButton}
            aria-label={named(review.reply ? T.actions.editReply : T.actions.reply)}
            disabled={busy}
            onClick={() => setDraft({ text: review.reply ?? "", base: review.updated_at })}
          >
            {review.reply ? T.actions.editReply : T.actions.reply}
          </button>
          {review.status === "pending" || published ? (
            <button
              type="button"
              {...pressProps(settling, "secondary", () =>
                send({ status: "hidden" }, T.done.hidden),
              )}
              aria-label={named(T.actions.hide)}
              disabled={busy}
            >
              {T.actions.hide}
            </button>
          ) : null}
          <RemoveAndBlock
            kind="reviews"
            row={review}
            what={who}
            dirty={dirty}
            rights={rights}
            moderation={moderation}
            onSaved={close}
          />
        </div>
      )}
      {dialog}
      {problem?.id === review.id ? <Alert>{problem.text}</Alert> : null}
    </li>
  );
}
