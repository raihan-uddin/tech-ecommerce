import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { Input, type InputProps } from "./forms.tsx";
import { formatPrice } from "./format.ts";

export type PhoneInputProps = Omit<InputProps, "type" | "inputMode" | "prefix"> & {
  /** Bangladesh dial prefix inside the field (auth). Checkout leaves this off. */
  dial?: boolean;
};

/**
 * Flag and +880. One country at launch, so there is no picker and no chevron that would suggest
 * one (review of #990).
 */
function BdDialPrefix() {
  return (
    <span className="inline-flex items-center gap-2 text-body font-semibold text-fg-primary">
      <svg
        width={22}
        height={16}
        viewBox="0 0 22 16"
        aria-hidden
        focusable="false"
        className="shrink-0"
      >
        <rect width="22" height="16" rx="1" fill="#006A4E" /> {/* tn-allow-hardcoded */}
        <circle cx="9" cy="8" r="5" fill="#F42A41" /> {/* tn-allow-hardcoded */}
      </svg>
      <span>+880</span>
      <span aria-hidden className="h-6 w-px bg-line-strong" />
    </span>
  );
}

/**
 * BD mobile number field (checkout T-07, login/register): 11 digits
 * "01XXXXXXXXX", phone keypad (inputMode tel, so "+" works), autofill as a national number. Validate
 * with `normalizeBdMobile` / `isValidBdMobile`; pass the translated error
 * ("Please enter a valid 11-digit mobile number"). Server component.
 */
export function PhoneInput({
  placeholder = "01XXXXXXXXX",
  dial = false,
  ...rest
}: PhoneInputProps) {
  return (
    <Input
      {...rest}
      type="tel"
      inputMode="tel"
      autoComplete="tel-national"
      maxLength={20}
      placeholder={placeholder}
      prefix={dial ? <BdDialPrefix /> : undefined}
    />
  );
}

export interface RadioCardOption {
  value: string;
  title: ReactNode;
  description?: ReactNode;
  /** Right-hand meta, e.g. price "৳60" or "FREE" / "ফ্রি". */
  meta?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface RadioCardGroupProps {
  /** Group label (fieldset legend), e.g. "Delivery method" / "ডেলিভারি পদ্ধতি". */
  legend: ReactNode;
  /** Hide the legend visually when the section already has a heading. */
  hideLegend?: boolean;
  name: string;
  options: readonly RadioCardOption[];
  defaultValue?: string;
  /** Controlled value; pair with onChange (client usage). */
  value?: string;
  onChange?: (value: string) => void;
  /** Grid columns from md up (payment methods use 3). */
  columns?: 1 | 2 | 3;
  required?: boolean;
  className?: string;
}

const cols = { 1: "md:grid-cols-1", 2: "md:grid-cols-2", 3: "md:grid-cols-3" } as const;

/**
 * Radio cards for delivery, pickup and payment (checkout 198:7688): native
 * radios in a fieldset, the whole card is the label, selected card gets the
 * primary border and soft fill. Works as a server component (uncontrolled).
 */
export function RadioCardGroup({
  legend,
  hideLegend,
  name,
  options,
  defaultValue,
  value,
  onChange,
  columns = 1,
  required,
  className,
}: RadioCardGroupProps) {
  return (
    <fieldset className={cx("min-w-0", className)}>
      <legend
        className={cx("mb-3 text-body font-semibold text-fg-primary", hideLegend && "sr-only")}
      >
        {legend}
      </legend>
      <div className={cx("grid grid-cols-1 gap-4", cols[columns])}>
        {options.map((o) => (
          <label
            key={o.value}
            className={cx(
              "flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-line-default bg-surface-card px-4 py-2.5 md:min-h-17 md:py-3.5",
              "has-checked:border-2 has-checked:border-brand-primary has-checked:bg-brand-primary-soft",
              "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring",
              o.disabled && "cursor-not-allowed opacity-50",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              disabled={o.disabled}
              required={required}
              {...(value !== undefined
                ? { checked: value === o.value, onChange: () => onChange?.(o.value) }
                : { defaultChecked: defaultValue === o.value })}
              className="size-4.5 shrink-0 cursor-pointer appearance-none rounded-full border border-line-strong bg-surface-card checked:border-6 checked:border-brand-primary focus-visible:outline-none"
            />
            {o.icon ? (
              <span aria-hidden className="shrink-0 text-fg-secondary">
                {o.icon}
              </span>
            ) : null}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-body font-semibold text-fg-primary">{o.title}</span>
              {o.description ? (
                <span className="text-caption text-fg-secondary">{o.description}</span>
              ) : null}
            </span>
            {o.meta ? (
              <span className="shrink-0 text-body font-semibold text-fg-primary">{o.meta}</span>
            ) : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface OrderSummaryLine {
  label: ReactNode;
  /** Amount in taka; negative for discounts. Omit when `display` is given. */
  amount?: number;
  /** Text instead of an amount, e.g. "FREE" / "ফ্রি". */
  display?: ReactNode;
}

export interface OrderSummaryProps {
  /** e.g. "Your order (4)" / "আপনার অর্ডার (৪)". */
  title: ReactNode;
  /** Item rows (product thumbnails etc.) rendered above the totals. */
  items?: ReactNode;
  /** Subtotal, delivery, discounts… in order. */
  lines: readonly OrderSummaryLine[];
  totalLabel: ReactNode;
  total: number;
  /** Header action, e.g. an "Edit cart" link. */
  action?: ReactNode;
  /**
   * On phones (< lg) a sticky bottom bar owns the Total (M07): the Total row is hidden and the
   * heading is kept for screen readers only.
   */
  compactOnMobile?: boolean;
  /** Terms checkbox, Place order button, trust line. */
  children?: ReactNode;
  className?: string;
}

/** Order summary card (checkout 198:7688 right column, cart). Server component. */
export function OrderSummary({
  title,
  items,
  lines,
  totalLabel,
  total,
  action,
  compactOnMobile = false,
  children,
  className,
}: OrderSummaryProps) {
  return (
    <section
      className={cx(
        "flex flex-col gap-4 rounded-card border border-line-default bg-surface-card p-6",
        compactOnMobile && "max-lg:gap-3 max-lg:p-4",
        className,
      )}
    >
      <div
        className={cx(
          "flex items-center justify-between gap-3",
          // The heading stays in the outline; with no visible row there is no gap to keep.
          compactOnMobile && !action && "max-lg:-mb-3",
        )}
      >
        <h2 className={cx("text-h3 text-fg-primary", compactOnMobile && "max-lg:sr-only")}>
          {title}
        </h2>
        {action}
      </div>
      {items ? <div className="flex flex-col gap-3.5">{items}</div> : null}
      <dl
        className={cx(
          "flex flex-col gap-3.5 border-t border-line-default pt-4 text-body",
          compactOnMobile && "max-lg:gap-2.5 max-lg:border-t-0 max-lg:pt-0",
        )}
      >
        {lines.map((l, i) => {
          const negative = l.amount !== undefined && l.amount < 0;
          return (
            <div key={i} className="flex items-baseline justify-between gap-3">
              <dt className="text-fg-secondary">{l.label}</dt>
              <dd
                className={cx(
                  "tabular-nums",
                  negative ? "text-status-success-text" : "text-fg-primary",
                )}
              >
                {l.display ??
                  (l.amount !== undefined
                    ? negative
                      ? `− ${formatPrice(-l.amount)}`
                      : formatPrice(l.amount)
                    : null)}
              </dd>
            </div>
          );
        })}
        <div
          className={cx(
            "mt-1 flex items-baseline justify-between gap-3 border-t border-line-default pt-4",
            compactOnMobile && "max-lg:hidden",
          )}
        >
          <dt className="text-h3 text-fg-primary">{totalLabel}</dt>
          <dd className="text-h2 tabular-nums text-fg-primary">{formatPrice(total)}</dd>
        </div>
      </dl>
      {children ? <div className="flex flex-col gap-3">{children}</div> : null}
    </section>
  );
}
