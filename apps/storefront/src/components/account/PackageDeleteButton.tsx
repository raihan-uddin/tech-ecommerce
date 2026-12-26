"use client";

import { cx } from "@technova/ui";
import { useEffect, useRef, useState } from "react";
import { deletePackage } from "../../lib/actions/builder-account.ts";
import { ActionForm } from "../ActionForm.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Delete with an inline confirmation (issue 925), like the alert cancel: the button reveals
 * "Delete this package? Delete / Keep" in the card. Focus moves to "Keep" so a stray Enter never
 * deletes; Esc closes it and gives focus back to the button.
 */
export function PackageDeleteButton({
  id,
  locale,
  label,
  ariaLabel,
  confirmPrompt,
  yesLabel,
  noLabel,
}: {
  id: string;
  locale: "en" | "bn";
  label: string;
  ariaLabel: string;
  confirmPrompt: string;
  yesLabel: string;
  noLabel: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const noRef = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);

  useEffect(() => {
    if (confirming) noRef.current?.focus();
    else if (restore.current) {
      restore.current = false;
      triggerRef.current?.focus();
    }
  }, [confirming]);

  const dismiss = () => {
    restore.current = true;
    setConfirming(false);
  };

  if (!confirming) {
    return (
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        onClick={() => setConfirming(true)}
        className={cx(
          "inline-flex min-h-11 items-center rounded-sm text-body-sm font-semibold text-status-danger-text hover:underline md:min-h-8",
          focus,
        )}
      >
        {label}
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label={confirmPrompt}
      data-testid="package-delete-confirm"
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
        <ActionForm action={deletePackage}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="id" value={id} />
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
