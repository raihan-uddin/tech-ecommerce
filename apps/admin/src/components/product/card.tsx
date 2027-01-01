"use client";

import { Alert, Button } from "@technova/ui";
import { useContext, type ReactNode } from "react";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import { Card as UiCard } from "../ui/index.ts";
import { CardScope, useProduct } from "./context.ts";
import { useLeaveWarning } from "./use-leave-warning.ts";

/** What a card's Save row shows. `saved` is false while nothing was saved yet. */
export type SaveState = { isPending: boolean; error: Error | null; saved: boolean };

/**
 * One card of the product screen (B06 149:2614) on the shared Card: its Save shows only while
 * the card has changes (owner, 1 Jan 2027), and leaving the page then asks first. A failed save
 * says why next to the fields. Without the right, `onSave` is left out: no form and no Save.
 */
export function Card({
  id,
  title,
  children,
  save,
  dirty,
  onSave,
  saveLabel,
  actions,
  before,
  after,
}: {
  /** The section's address on the screen (`#status`), for links to it. */
  id?: string;
  title: ReactNode;
  children: ReactNode;
  save: SaveState;
  /**
   * Something in the card differs from what was saved. Left out (a card not moved over yet),
   * Save shows all the time, as before.
   */
  dirty?: boolean;
  onSave?: () => void;
  saveLabel?: string;
  actions?: ReactNode;
  /** Above the card's form, with Saves or forms of their own (the photo strip). */
  before?: ReactNode;
  /** Below the card's form, with forms of their own (the price tiles, issue 2314). */
  after?: ReactNode;
}) {
  // A failed save keeps its Save: the input is still there to send again.
  const showSave = (dirty ?? true) || save.isPending || save.error !== null;
  useLeaveWarning(Boolean(onSave) && dirty === true);
  return (
    <UiCard
      id={id}
      title={title}
      actions={actions}
      // Clear of the sticky page header (md and up) when a link scrolls here.
      className="md:scroll-mt-(--product-head)"
      before={before}
      after={after}
      save={
        onSave
          ? {
              dirty: showSave,
              pending: save.isPending,
              saved: save.saved,
              label: saveLabel,
              onSave,
            }
          : undefined
      }
    >
      {children}
      {onSave ? <SaveProblem error={save.error} /> : null}
    </UiCard>
  );
}

/** "Changed meanwhile" with Load again, or why the save failed. */
export function SaveProblem({ error }: { error: Error | null }) {
  const { reload } = useProduct();
  const scope = useContext(CardScope);
  const state = error instanceof ApiError ? error.state : error ? "error" : null;
  if (state === "conflict") {
    return (
      <Alert
        variant="warning"
        live
        title={SCREEN_STATES.conflict.title}
        action={
          <Button variant="secondary" onClick={() => void reload(scope)}>
            {SCREEN_STATES.conflict.action}
          </Button>
        }
      >
        {SCREEN_STATES.conflict.body}
      </Alert>
    );
  }
  // The page is already leaving for the sign-in page.
  if (!state || state === "session") return null;
  // A refused or failed save is not a failed read: "could not be loaded" would mislead.
  const text = state === "error" ? PRODUCT.saveError : SCREEN_STATES[state];
  return (
    <Alert variant="error" live title={text.title}>
      {text.body}
    </Alert>
  );
}
