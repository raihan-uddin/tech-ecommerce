import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx.ts";

/** Figma Badge (2:243): Discount, New, Info, Accent. */
export type BadgeVariant = "discount" | "new" | "info" | "accent";

const variants: Record<BadgeVariant, string> = {
  discount: "bg-status-danger text-status-on-danger",
  new: "bg-status-success text-status-on-success",
  info: "bg-brand-primary-soft text-brand-primary-text",
  accent: "bg-brand-accent-soft text-brand-accent-text",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: ReactNode;
}

export function Badge({ variant = "info", className, children, ...rest }: BadgeProps) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-badge px-2 py-0.5 text-caption font-semibold",
        variants[variant],
        className,
      )}
      {...rest}
    >
      {children}
    </span>
  );
}
