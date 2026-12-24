"use client";

import type { ReactNode } from "react";
import { useEarlyTap } from "../useEarlyTap.ts";

/**
 * Opens the mobile menu <dialog> (rendered once by the layout) as a modal: the browser then traps
 * focus, closes on Esc and returns focus here. Used by the header and the bottom bar.
 * Swap for the packages/ui Drawer once issue 653 merges.
 */
export function MenuButton({
  dialogId,
  className,
  children,
  label,
}: {
  dialogId: string;
  className?: string;
  children: ReactNode;
  /** Accessible name when the button shows only an icon. */
  label?: string;
}) {
  const opener = useEarlyTap(() =>
    (document.getElementById(dialogId) as HTMLDialogElement | null)?.showModal(),
  );
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-controls={dialogId}
      aria-label={label}
      className={className}
      {...opener}
    >
      {children}
    </button>
  );
}
