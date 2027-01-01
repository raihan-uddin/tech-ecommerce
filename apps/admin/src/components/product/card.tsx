"use client";

import { Alert, Button } from "@technova/ui";
import { useId, type FormEvent, type ReactNode } from "react";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import { useProduct } from "./context.ts";

/** What a card's Save row shows. `saved` is false while nothing was saved yet. */
export type SaveState = { isPending: boolean; error: Error | null; saved: boolean };

const CARD =
  "flex flex-col gap-4 rounded-tile border border-line-default bg-surface-card p-6 shadow-card";

/**
 * One card of the product screen (B06 Basics card): a form that saves on its own. Without the
 * right, `onSave` is left out and the card has no Save button.
 */
export function Card({
  id,
  title,
  children,
  save,
  onSave,
  after,
}: {
  /** The section's address on the screen (`#status`), for links to it. */
  id?: string;
  title: ReactNode;
  children: ReactNode;
  save: SaveState;
  onSave?: () => void;
  /** Below the card's form, with forms of its own (the price tiles, issue 2314). */
  after?: ReactNode;
}) {
  const titleId = useId();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (onSave && !save.isPending) onSave();
  }
  return (
    <section id={id} aria-labelledby={titleId} className={`${CARD} scroll-mt-4`}>
      <h2 id={titleId} className="text-h3 text-fg-primary">
        {title}
      </h2>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {children}
        {onSave ? <SaveRow save={save} /> : null}
      </form>
      {after}
    </section>
  );
}

function SaveRow({ save }: { save: SaveState }) {
  const { reload } = useProduct();
  const state = save.error instanceof ApiError ? save.error.state : save.error ? "error" : null;
  return (
    <div className="flex flex-col gap-3">
      {state === "conflict" ? (
        <Alert
          variant="warning"
          live
          title={SCREEN_STATES.conflict.title}
          action={
            <Button variant="secondary" onClick={() => void reload()}>
              {SCREEN_STATES.conflict.action}
            </Button>
          }
        >
          {SCREEN_STATES.conflict.body}
        </Alert>
      ) : state && state !== "session" ? (
        <Alert variant="error" live title={SCREEN_STATES[state].title}>
          {SCREEN_STATES[state].body}
        </Alert>
      ) : null}
      <div className="flex items-center gap-3">
        <Button type="submit" loading={save.isPending}>
          {save.isPending ? PRODUCT.saving : PRODUCT.save}
        </Button>
        <p role="status" className="text-body-sm text-status-success-text">
          {save.saved ? PRODUCT.saved : ""}
        </p>
      </div>
    </div>
  );
}
