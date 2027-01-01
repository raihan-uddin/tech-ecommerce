import { cx } from "@technova/ui";
import type { ReactNode } from "react";
import type { Status } from "../../lib/orders.ts";

/** B05's card pills (149:2313): a 12 px semibold label on a soft tone. */
const TONE = {
  success: "bg-status-success-soft text-status-success-text",
  warning: "bg-status-warning-soft text-status-warning-text",
  danger: "bg-status-danger-soft text-status-danger-text",
  info: "bg-status-info-soft text-status-info-text",
  neutral: "bg-surface-tile text-fg-secondary",
} as const;
export type Tone = keyof typeof TONE;

export const STATUS_TONE: Record<Status, Tone> = {
  new: "warning",
  paid: "info",
  packed: "info",
  shipped: "info",
  delivered: "success",
  returns: "neutral",
  cancelled: "danger",
};

export function Pill({
  tone = "neutral",
  title,
  children,
}: {
  tone?: Tone;
  /** A longer text for the pill (hover and screen readers). */
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      className={cx(
        "inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-caption font-semibold",
        TONE[tone],
      )}
    >
      {children}
      {title ? <span className="sr-only">: {title}</span> : null}
    </span>
  );
}
