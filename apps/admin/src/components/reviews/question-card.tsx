"use client";

import { Checkbox, Select } from "@technova/ui";
import { useEffect, useRef, useState } from "react";
import { timeAgo } from "../../lib/home.ts";
import { REVIEWS as T } from "../../lib/messages.ts";
import { oneClick } from "../../lib/one-click.ts";
import {
  STAFF_TEXT_MAX,
  answerAs,
  answerChange,
  answerForm,
  questionWrite,
  shownAs,
  type AnswerAs,
  type AnswerForm,
  type AnswerNames,
  type Question,
  type ReviewRights,
} from "../../lib/reviews.ts";
import { isDirty } from "../../lib/ui.ts";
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

/**
 * One question (A11) and its answer. Off the page, the answer box is open; on it, "Edit answer"
 * opens it. "Answer as" and the FAQ choice go with the answer.
 */
export function QuestionCard({
  question,
  gone,
  names,
  rights,
  moderation,
  onDraft,
}: {
  question: Question;
  /** It left the list while an answer was being written. */
  gone: boolean;
  names: AnswerNames | undefined;
  rights: ReviewRights;
  moderation: Moderation;
  onDraft: (id: string, row: Question | null) => void;
}) {
  // What was typed or chosen, and the question's version then; null = nothing yet.
  const [draft, setDraft] = useState<{ form: AnswerForm; base: string } | null>(null);
  const { run, busy, settling, problem } = moderation;
  const published = question.status === "published";
  const form = draft?.form ?? answerForm(question);
  const dirty = draft !== null && isDirty(answerForm(question), draft.form);
  const stale = draft !== null && (gone || draft.base !== question.updated_at);
  useLeaveWarning(dirty);
  useEffect(() => {
    onDraft(question.id, dirty ? question : null);
    // Held as it was when the writing began.
  }, [dirty]);

  const close = () => setDraft(null);
  const { closing, dialog } = useDropAsk(dirty);
  const editButton = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    close();
    setTimeout(() => editButton.current?.focus(), 0);
  };
  const edit = (change: Partial<AnswerForm>) =>
    setDraft({ form: { ...form, ...change }, base: draft?.base ?? question.updated_at });
  const change = answerChange(question, form, names);
  const staff = names?.staff ?? null;
  const shop = names?.shop.en ?? T.theShop;
  const who = nameOf(question);
  const what = question.question.slice(0, 80);
  const named = (action: string) => T.actions.of(action, what);
  const rest = (
    <>
      {question.status === "pending" || published ? (
        <button
          type="button"
          {...pressProps(settling, "secondary", () =>
            closing(() =>
              run({
                id: question.id,
                write: questionWrite(question, { status: "hidden" }),
                done: T.done.hidden,
                onSaved: close,
              }),
            ),
          )}
          aria-label={named(T.actions.hide)}
          disabled={busy}
        >
          {T.actions.hide}
        </button>
      ) : null}
      <RemoveAndBlock
        kind="questions"
        row={question}
        what={what}
        dirty={dirty}
        rights={rights}
        moderation={moderation}
        onSaved={close}
      />
    </>
  );

  return (
    <li className={cardClass} data-testid="question">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="min-w-0 text-body-lg font-bold break-words text-fg-primary">
          {T.question} · <ProductName row={question} rights={rights} />
        </h3>
        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          <AuthorNotes row={question} />
          {question.show_in_faq ? <Pill tone="good">{T.inFaq}</Pill> : null}
        </div>
      </div>
      <p className="text-body break-words whitespace-pre-wrap text-fg-primary">
        “<bdi>{question.question}</bdi>”{" "}
        <span className="text-fg-secondary">
          — {T.askedBy} <bdi>{who}</bdi>, {timeAgo(question.created_at, new Date())}
        </span>
      </p>
      {question.answer && (published || stale) ? (
        <div className="rounded-xl bg-surface-tile px-3.5 py-2.5 text-body-sm">
          <p className="font-semibold text-fg-secondary">
            {T.answerBy(question.answered_by ?? T.theShop)}
          </p>
          <p className="break-words whitespace-pre-wrap text-fg-primary">{question.answer}</p>
        </div>
      ) : null}
      {!published || draft ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!change || stale || busy || settling) return;
            run({
              id: question.id,
              write: questionWrite(question, change),
              done: published ? T.done.answerSaved : T.done.answered,
              onSaved: close,
            });
          }}
        >
          <Textarea
            label={T.form.answer}
            helper={T.form.answerHelp}
            maxLength={STAFF_TEXT_MAX}
            minRows={2}
            value={form.text}
            autoFocus={published}
            onValueChange={(text) => edit({ text })}
          />
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <Select
              className="w-full md:w-72"
              label={T.form.as}
              value={answerAs(question, form, names)}
              onChange={(e) => edit({ as: e.target.value as AnswerAs })}
              options={[
                { value: "shop", label: T.form.shop(shop) },
                {
                  value: "staff",
                  label: staff ? T.form.staff(staff) : T.form.staffNone,
                  disabled: !staff,
                },
              ]}
              helper={names && !staff ? T.form.staffHelp : undefined}
            />
            <Checkbox
              className="md:pb-2.5"
              label={T.form.faq}
              checked={form.faq}
              onChange={(e) => edit({ faq: e.target.checked })}
            />
          </div>
          {form.text.trim() ? (
            <p className="text-body-sm text-fg-secondary">
              {T.form.shownAs(shownAs(question, form, names) ?? shop)}
            </p>
          ) : null}
          {stale ? (
            <StaleNotice
              settling={settling}
              gone={gone}
              // Their FAQ choice stays: only the text and the name are this person's.
              onKeep={() =>
                setDraft({
                  form: { ...form, faq: question.show_in_faq },
                  base: question.updated_at,
                })
              }
              onDrop={close}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                {...pressProps(settling, "primary")}
                aria-label={published ? undefined : named(T.actions.publish)}
                disabled={busy || !change}
              >
                {published ? T.form.saveAnswer : T.actions.publish}
              </button>
              {published ? (
                <button
                  type="button"
                  className={pillClass("ghost")}
                  onClick={oneClick(() => closing(cancel))}
                >
                  {T.form.cancel}
                </button>
              ) : (
                rest
              )}
            </div>
          )}
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={pillClass("secondary")}
            ref={editButton}
            aria-label={named(T.actions.editAnswer)}
            disabled={busy}
            onClick={() => edit({})}
          >
            {T.actions.editAnswer}
          </button>
          {rest}
        </div>
      )}
      {dialog}
      {problem?.id === question.id ? <Alert>{problem.text}</Alert> : null}
    </li>
  );
}
