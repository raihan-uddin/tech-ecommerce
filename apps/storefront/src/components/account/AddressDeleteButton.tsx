"use client";

import { cx } from "@technova/ui";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { deleteAddress } from "../../lib/actions/account.ts";
import { ActionForm } from "../ActionForm.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** Busy while the address is being deleted: a second press sends nothing. */
function Yes({ children }: { children: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      aria-disabled={pending}
      aria-busy={pending}
      onClick={(e) => {
        if (pending) e.preventDefault();
      }}
      className={cx(
        "inline-flex min-h-11 items-center justify-center rounded-button bg-status-danger px-3 text-body-sm font-semibold text-status-on-danger hover:brightness-95 aria-disabled:opacity-60 md:min-h-9",
        focus,
      )}
    >
      {children}
    </button>
  );
}

/**
 * Delete an address with an inline confirmation (issue 2113), like the alert and package ones:
 * the button reveals "Delete this address? Delete / Keep" in the card. Focus moves to "Keep" so a
 * stray Enter never deletes; Esc closes it and gives focus back to the button.
 */
export function AddressDeleteButton({
  id,
  locale,
  label,
  ariaLabel,
  confirmPrompt,
  yesLabel,
  noLabel,
  className,
}: {
  id: string;
  locale: "en" | "bn";
  label: string;
  ariaLabel: string;
  confirmPrompt: string;
  yesLabel: string;
  noLabel: string;
  /** The card's own action style. */
  className: string;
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
        className={className}
      >
        {label}
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label={confirmPrompt}
      data-testid="address-delete-confirm"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          dismiss();
        }
      }}
      className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-line-default bg-surface-page px-3 py-2"
    >
      <span className="text-caption font-medium text-fg-primary">{confirmPrompt}</span>
      <div className="flex items-center gap-2">
        <ActionForm action={deleteAddress}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="id" value={id} />
          <Yes>{yesLabel}</Yes>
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
