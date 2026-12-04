import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx.ts";
import { IconCheck, IconInfo, IconX } from "./icons/generated.tsx";

export type AlertVariant = "success" | "error" | "warning" | "info";

export const alertTone: Record<AlertVariant, { box: string; icon: string }> = {
  success: {
    box: "bg-status-success-soft border-status-success",
    icon: "text-status-success-text",
  },
  error: { box: "bg-status-danger-soft border-status-danger", icon: "text-status-danger-text" },
  warning: {
    box: "bg-status-warning-soft border-status-warning",
    icon: "text-status-warning-text",
  },
  info: { box: "bg-status-info-soft border-status-info", icon: "text-status-info-text" },
};

export function AlertIcon({ variant }: { variant: AlertVariant }) {
  const cls = cx("mt-0.5", alertTone[variant].icon);
  if (variant === "success") return <IconCheck size={18} className={cls} />;
  if (variant === "error") return <IconX size={18} className={cls} />;
  return <IconInfo size={18} className={cls} />;
}

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  variant: AlertVariant;
  title?: ReactNode;
  children: ReactNode;
  /** Inline action (e.g. a "Log in" link) on the right. */
  action?: ReactNode;
  /**
   * Announce when it appears after load (form errors, status changes).
   * Static page notices leave it off.
   */
  live?: boolean;
}

/** Inline alert / notice (Figma Alert 47:19518; checkout "Returning customer?" bar). Server component. */
export function Alert({
  variant,
  title,
  children,
  action,
  live = false,
  className,
  ...rest
}: AlertProps) {
  const role = live ? (variant === "error" ? "alert" : "status") : undefined;
  return (
    <div
      role={role}
      className={cx(
        "flex items-start gap-2.5 rounded-lg border px-4 py-3 text-body text-fg-primary",
        alertTone[variant].box,
        className,
      )}
      {...rest}
    >
      <AlertIcon variant={variant} />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        <div>{children}</div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/** Loading placeholder block. Decorative (aria-hidden); pulse stops under reduced motion. Server component. */
export function Skeleton({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden
      className={cx("rounded-xs bg-line-default motion-safe:animate-pulse", className)}
      {...rest}
    />
  );
}

export interface EmptyStateProps {
  /** Large decorative icon, e.g. <IconCart size={24} /> (56 for size="lg"). */
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Primary action (e.g. "Continue shopping" ButtonLink). */
  action?: ReactNode;
  headingLevel?: 1 | 2 | 3;
  /** Visual scale: `md` (default, compact panels) or `lg` (empty cart F-17 / M36). */
  size?: "md" | "lg";
  className?: string;
}

/** Empty state (empty cart F-17, no search results, empty account lists). Server component. */
export function EmptyState({
  icon,
  title,
  description,
  action,
  headingLevel = 2,
  size = "md",
  className,
}: EmptyStateProps) {
  const H = `h${headingLevel}` as "h1" | "h2" | "h3";
  const large = size === "lg";
  return (
    <div
      className={cx(
        "flex flex-col items-center text-center",
        large ? "justify-center gap-4 px-4 py-10 md:min-h-101 md:py-12" : "gap-3 px-4 py-12",
        className,
      )}
    >
      {icon ? (
        <span
          aria-hidden
          className={cx(
            "flex items-center justify-center bg-brand-primary-soft text-brand-primary-text",
            // 112 circle; on phones it sits in a 140 × 120 frame (M36 138:2013), so 4 px above and below.
            large ? "my-1 size-28 rounded-full md:my-0" : "size-16 rounded-full",
          )}
        >
          {icon}
        </span>
      ) : null}
      <H className={cx(large ? "text-h2 md:text-h1 text-fg-primary" : "text-h3 text-fg-primary")}>
        {title}
      </H>
      {description ? (
        <p
          className={cx(
            large
              ? "max-w-2xl text-body-lg text-fg-secondary"
              : "max-w-100 text-body text-fg-secondary",
          )}
        >
          {description}
        </p>
      ) : null}
      {action ? (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">{action}</div>
      ) : null}
    </div>
  );
}
