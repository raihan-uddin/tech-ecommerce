import { cx } from "@technova/ui";
import type { ReactNode } from "react";

/**
 * The compact tile of B06's Basics card (149:2625): label, value, and an optional hint or control
 * below. Tiles sit in a `grid grid-cols-2 gap-3 md:grid-cols-4` row.
 */
export function StatTile({
  label,
  value,
  hint,
  tone = "normal",
  children,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  /** The value's colour: `danger` for "No price", `muted` for "Not counted". */
  tone?: "normal" | "muted" | "danger";
  /** An editor in the tile (slice 2's price tiles). */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-1 rounded-xl bg-surface-tile p-3", className)}>
      <p className="text-micro text-fg-muted">{label}</p>
      <p
        className={cx(
          "truncate text-body font-bold",
          tone === "danger"
            ? "text-status-danger-text"
            : tone === "muted"
              ? "text-fg-muted"
              : "text-fg-primary",
        )}
      >
        {value}
      </p>
      {hint ? <p className="text-caption text-fg-secondary">{hint}</p> : null}
      {children}
    </div>
  );
}
