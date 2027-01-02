"use client";

import { cx } from "@technova/ui";
import { useId, type FormEvent, type ReactNode } from "react";
import { UI } from "../../lib/messages.ts";
import { cardClass, pillClass } from "./classes.ts";

/** A card's own Save (owner, 1 Jan 2027): shown only while the card has changes. */
export type CardSave = {
  /** Something in this card differs from what was loaded (`isDirty` in lib/ui.ts). */
  dirty: boolean;
  pending: boolean;
  onSave: () => void;
  /** The last save went through: "Saved" is announced until the next change. */
  saved?: boolean;
  /** Replaces "Save", e.g. "Save prices". */
  label?: string;
};

/**
 * A card with a title row (actions on the right) and, with `save`, a form whose Save appears only
 * while the card is dirty. A dot beside the title marks unsaved changes. Errors and conflict
 * notices are the card's children: they belong next to the fields.
 */
export function Card({
  title,
  actions,
  save,
  id,
  className,
  before,
  after,
  children,
}: {
  title: ReactNode;
  actions?: ReactNode;
  save?: CardSave;
  id?: string;
  className?: string;
  /** Above the card's form, outside it: parts with forms or Saves of their own (photos). */
  before?: ReactNode;
  /** Below the card's form, outside it (the price tiles, whose editors are forms). */
  after?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const header = (
    <div className="flex min-h-6 items-center gap-2">
      {/* The dot is beside the heading, not in it: the card's name stays the same while dirty. */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <h2 id={titleId} className="min-w-0 text-body-lg font-bold text-fg-primary">
          {title}
        </h2>
        {save?.dirty ? (
          <span
            data-testid="unsaved-dot"
            className="inline-block size-2 shrink-0 rounded-full bg-status-warning"
          >
            <span className="sr-only">{UI.unsaved}</span>
          </span>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
  if (!save) {
    return (
      <section id={id} aria-labelledby={titleId} className={cx(cardClass, className)}>
        {header}
        {before}
        {children}
        {after}
      </section>
    );
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (save && save.dirty && !save.pending) save.onSave();
  }
  const showSave = save.dirty || save.pending;
  const savedText = save.saved && !save.dirty ? UI.saved : "";
  return (
    <section id={id} aria-labelledby={titleId} className={cx(cardClass, className)}>
      {header}
      {before}
      <form noValidate onSubmit={submit} className="flex flex-col gap-3.5">
        {children}
        {/* The status region stays in the page while empty, so screen readers hear "Saved" when it
            comes (review of #2374); with nothing to show the row takes no space. */}
        <div
          className={cx(
            "flex items-center justify-end gap-3",
            !showSave && !savedText && "contents",
          )}
        >
          <p
            role="status"
            className={cx("text-body-sm text-status-success-text", !savedText && "sr-only")}
          >
            {savedText}
          </p>
          {showSave ? (
            <button
              type="submit"
              aria-busy={save.pending || undefined}
              // Not `disabled`: it keeps the focus while saving; `submit` stops a second save.
              aria-disabled={save.pending || undefined}
              className={pillClass(
                "primary",
                "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
              )}
            >
              {save.pending ? UI.saving : (save.label ?? UI.save)}
            </button>
          ) : null}
        </div>
      </form>
      {after}
    </section>
  );
}
