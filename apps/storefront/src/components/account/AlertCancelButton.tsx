"use client";

import { cx } from "@technova/ui";
import { IconTrash } from "@technova/ui/icons";
import { useEffect, useRef, useState } from "react";
import { cancelAlert } from "../../lib/actions/account.ts";
import { ActionForm } from "../ActionForm.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Inline cancel confirmation for a waiting alert (#731): clicking the trash button reveals
 * "Cancel this alert? Yes / No" inside the card (no window.confirm). Focus moves to "No" so an
 * accidental Enter never deletes; Esc closes it and returns focus to the trash button.
 */
export function AlertCancelButton({
  id,
  kind,
  locale,
  removeLabel,
  confirmPrompt,
  yesLabel,
  noLabel,
  returnTo,
}: {
  id: string;
  kind: "stock" | "price";
  locale: "en" | "bn";
  removeLabel: string;
  confirmPrompt: string;
  yesLabel: string;
  noLabel: string;
  /** Cancelled from the dashboard's panel (issue 789): back to the dashboard, not the alerts page. */
  returnTo?: "dashboard";
}) {
  const [confirming, setConfirming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const noRef = useRef<HTMLButtonElement>(null);
  const shouldRestoreFocus = useRef(false);

  useEffect(() => {
    if (confirming) {
      noRef.current?.focus();
    } else if (shouldRestoreFocus.current) {
      shouldRestoreFocus.current = false;
      triggerRef.current?.focus();
    }
  }, [confirming]);

  const dismiss = () => {
    shouldRestoreFocus.current = true;
    setConfirming(false);
  };

  if (!confirming) {
    return (
      <button
        ref={triggerRef}
        type="button"
        aria-label={removeLabel}
        onClick={() => setConfirming(true)}
        className={cx(
          "-m-3 flex size-11 shrink-0 items-center justify-center rounded-md text-fg-secondary hover:text-status-danger-text",
          focus,
        )}
      >
        <IconTrash size={18} />
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label={confirmPrompt}
      data-testid="alert-cancel-confirm"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          dismiss();
        }
      }}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-line-default bg-surface-page px-3 py-2"
    >
      <span className="text-caption font-medium text-fg-primary">{confirmPrompt}</span>
      <div className="flex items-center gap-2">
        <ActionForm action={cancelAlert}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="kind" value={kind} />
          {returnTo ? <input type="hidden" name="return" value={returnTo} /> : null}
          <button
            type="submit"
            className={cx(
              "inline-flex min-h-11 items-center justify-center rounded-button bg-status-danger px-3 text-body-sm font-semibold text-status-on-danger hover:brightness-95 md:min-h-9",
              focus,
            )}
          >
            {yesLabel}
          </button>
        </ActionForm>
        <button
          ref={noRef}
          type="button"
          onClick={dismiss}
          className={cx(
            "inline-flex min-h-11 items-center justify-center rounded-button border border-line-strong bg-surface-card px-3 text-body-sm font-semibold text-fg-primary hover:bg-surface-page md:min-h-9",
            focus,
          )}
        >
          {noLabel}
        </button>
      </div>
    </div>
  );
}
