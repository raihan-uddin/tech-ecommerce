"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { cx } from "./cx.ts";

export interface TooltipProps {
  /** Short supporting text; never essential information (not shown on touch). */
  content: ReactNode;
  /** Render the trigger with the given props (a focusable element). */
  children: (trigger: { "aria-describedby": string | undefined }) => ReactNode;
  side?: "top" | "bottom";
  className?: string;
}

/**
 * Tooltip (Figma 47:19586): shows on hover and keyboard focus, hides on blur,
 * mouse leave and Esc (WCAG 1.4.13), linked by aria-describedby. Client component.
 */
export function Tooltip({ content, children, side = "top", className }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <span
      className={cx("relative inline-flex", className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children({ "aria-describedby": open ? id : undefined })}
      <span
        id={id}
        role="tooltip"
        hidden={!open}
        className={cx(
          "absolute left-1/2 z-40 w-max max-w-60 -translate-x-1/2 rounded-md bg-surface-dark px-3 py-2 text-caption font-semibold text-fg-inverse shadow-dropdown",
          side === "top" ? "bottom-full mb-2" : "top-full mt-2",
        )}
      >
        {content}
      </span>
    </span>
  );
}
