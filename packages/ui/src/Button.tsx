import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx.ts";

/**
 * CTA colour rule (design-review G1): `accent` = buy / commit only;
 * `primary` = main navigation and secondary actions (the master design's
 * "Add to Cart" on cards is primary); `secondary` = outlined; `ghost` = text.
 */
export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost";
export type ButtonSize = "md" | "lg" | "cta" | "cta-sm" | "xl";

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading icon (decorative). */
  icon?: ReactNode;
  /** Stretch to the container width. */
  block?: boolean;
  children: ReactNode;
}

const base =
  "relative inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold " +
  "transition-[filter,background-color,box-shadow] select-none " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring " +
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 disabled:cursor-not-allowed disabled:opacity-50";

const variants: Record<ButtonVariant, string> = {
  primary:
    "bg-brand-primary text-brand-on-primary hover:brightness-95 active:shadow-pressed aria-disabled:hover:brightness-100",
  accent:
    "bg-brand-accent text-brand-on-accent hover:brightness-95 active:shadow-pressed aria-disabled:hover:brightness-100",
  secondary:
    "bg-surface-card text-fg-primary border border-line-strong hover:bg-surface-page active:shadow-pressed",
  ghost: "bg-transparent text-brand-primary-text hover:bg-brand-primary-soft",
};

// md = 40 px (44 px touch target below md), lg = 48 px (Figma 2:234).
// cta = the stock-state buttons (S-02 235:10514): radius 10, padding 13/20, label 15/21, 47 px
// high; cta-sm = the same box with a 13 px label, 44 px high ("Add", 235:10534).
const sizes: Record<ButtonSize, string> = {
  md: "min-h-11 md:min-h-10 rounded-button px-4 py-2.5 text-body",
  lg: "min-h-12 rounded-button px-6 py-3.5 text-body",
  cta: "rounded-lg px-5 py-3.25 text-price-sm leading-5.25",
  "cta-sm": "rounded-lg px-5 py-3.25 text-body-sm",
  // Auth submit (252:47619): 56 px, radius 14, 16 px label. The brand shadow is `shadow-auth` at
  // the call site, so a secondary button at this size stays flat. `lg` stays 48 px.
  xl: "min-h-14 rounded-tile px-6 text-body-lg",
};

export function buttonClasses({
  variant = "primary",
  size = "md",
  block,
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean | undefined;
  className?: string | undefined;
}) {
  return cx(base, variants[variant], sizes[size], block && "w-full", className);
}

function Spinner() {
  return (
    <span
      aria-hidden
      className="absolute inset-0 m-auto size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
    />
  );
}

export interface ButtonProps
  extends CommonProps, Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Shows a spinner, keeps the width, sets aria-busy and blocks clicks. */
  loading?: boolean;
}

export function Button({
  variant,
  size,
  icon,
  block,
  loading = false,
  disabled,
  type = "button",
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClasses({ variant, size, block, className })}
      {...rest}
      disabled={disabled}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      // While loading: no handler and no form submit (implicit Enter submit also
      // dispatches a click on the submit button, so preventDefault covers it).
      onClick={loading ? (e) => e.preventDefault() : onClick}
    >
      <span className={cx("inline-flex items-center gap-2", loading && "invisible")}>
        {icon}
        {children}
      </span>
      {loading ? <Spinner /> : null}
    </button>
  );
}

export interface ButtonLinkProps
  extends CommonProps, Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "children"> {
  href: string;
  /** Links cannot be disabled natively: this sets aria-disabled and removes href. */
  disabled?: boolean;
}

/** A link styled as a button (for navigation, e.g. "See newer model"). */
export function ButtonLink({
  variant,
  size,
  icon,
  block,
  disabled,
  href,
  className,
  children,
  onClick,
  ...rest
}: ButtonLinkProps) {
  return (
    <a
      {...rest}
      href={disabled ? undefined : href}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      className={buttonClasses({ variant, size, block, className })}
    >
      {icon}
      {children}
    </a>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Required accessible name (the button shows only an icon). */
  label: string;
  icon: ReactNode;
  pressed?: boolean;
}

/** 40 px square outlined icon button (card compare / wishlist). */
export function IconButton({
  label,
  icon,
  pressed,
  type = "button",
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={cx(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-button border border-line-strong bg-surface-card text-fg-secondary md:size-10",
        "hover:bg-surface-page hover:text-fg-primary aria-pressed:text-status-danger-text",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50",
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  );
}
