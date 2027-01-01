import { cx } from "@technova/ui";
import type { ButtonHTMLAttributes, ReactNode } from "react";

/**
 * A small round button with a name for screen readers. `off` keeps it in the tab order (an arrow
 * at the end of its list, or while a move is saved), so the keyboard's place is not lost.
 */
export function IconButton({
  label,
  off = false,
  onClick,
  children,
  ...rest
}: {
  label: string;
  off?: boolean;
  onClick: () => void;
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) {
  return (
    <button
      type="button"
      {...rest}
      aria-label={label}
      title={label}
      aria-disabled={off || undefined}
      onClick={() => {
        if (!off) onClick();
      }}
      className={cx(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full text-fg-secondary transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring",
        off ? "cursor-not-allowed opacity-40" : "hover:bg-surface-tile hover:text-fg-primary",
      )}
    >
      {children}
    </button>
  );
}

/** Six dots: this row can be dragged. Only a hint for the mouse; the arrows do the same. */
export function Grip() {
  return (
    <span
      aria-hidden
      className="grid shrink-0 cursor-grab grid-cols-2 gap-0.5 px-1 active:cursor-grabbing"
    >
      {[0, 1, 2, 3, 4, 5].map((dot) => (
        <span key={dot} className="size-0.75 rounded-full bg-fg-muted" />
      ))}
    </span>
  );
}
