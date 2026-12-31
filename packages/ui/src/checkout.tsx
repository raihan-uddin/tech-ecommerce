import { useId, type ReactNode } from "react";
import { cx } from "./cx.ts";
import { formatPrice } from "./format.ts";
import { IconX } from "./icons/generated.tsx";

export {
  PhoneInput,
  filterPhoneChars,
  limitPhoneDigits,
  type PhoneInputProps,
} from "./PhoneInput.tsx";

export interface RadioCardOption {
  value: string;
  title: ReactNode;
  description?: ReactNode;
  /** Right-hand meta, e.g. price "৳60" or "FREE" / "ফ্রি". */
  meta?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  /**
   * Content right under this card, outside its label (checkout: the delivery address under Home
   * delivery, issue 1283). The caller decides when it shows.
   */
  panel?: ReactNode;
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
        {options.map((o) => {
          const card = (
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
          );
          return o.panel ? (
            <div key={o.value} className="flex min-w-0 flex-col gap-4">
              {card}
              {o.panel}
            </div>
          ) : (
            card
          );
        })}
      </div>
    </fieldset>
  );
}

export interface PaymentMethodOption {
  value: string;
  /** The method's name, e.g. "bKash". */
  title: ReactNode;
  /** One short line under the name, e.g. "From your bKash account". */
  description?: ReactNode;
  /** Shown in the tile beside the name, e.g. <IconCard size={16} />. */
  icon?: ReactNode;
  /**
   * The method's own logo uploaded in admin (T-07 198:7760 "Gateway logo (uploaded in admin)"),
   * drawn in the tile instead of `icon`: on the card colour, never a copied brand colour. Its
   * size in pixels keeps the room for a wide logo while the file loads.
   */
  logo?: { url: string; width: number; height: number };
}

export interface PaymentMethodGroupProps {
  /** Group name (fieldset legend), e.g. "Mobile wallets" / "মোবাইল ওয়ালেট". */
  legend: ReactNode;
  /** Muted note after the name on desktop, e.g. "No online payment needed". */
  hint?: ReactNode;
  /** Radio name: every group of one payment step shares it, so one method is chosen in all. */
  name: string;
  options: readonly PaymentMethodOption[];
  value: string;
  onChange: (value: string) => void;
}

/**
 * One group of payment methods on the checkout payment step (T-07 198:7753 desktop: radio, tile,
 * name and note in a row; M40 171:1258 phone; TT-04 259:35120 tablet: name-only pills; below
 * desktop the radio has no dot and covers its card, as in those frames, so the border and fill
 * show the choice). The cards of a group share the row's full width and wrap when they get narrow
 * (one per row on phones), so a group with one method leaves no empty columns (issue 2267).
 * Native radios: the arrow keys move through every group that shares `name`. The selected card is
 * marked by a ring inside the border: choosing never moves the layout.
 */
export function PaymentMethodGroup({
  legend,
  hint,
  name,
  options,
  value,
  onChange,
}: PaymentMethodGroupProps) {
  return (
    // On tablet the groups share one row (TT-04): each takes room for its number of methods.
    <fieldset
      className="min-w-0 md:max-lg:flex md:max-lg:basis-0 md:max-lg:flex-col"
      style={{ flexGrow: options.length }}
    >
      {/* TT-04 draws no group names: on tablet the legend stays for screen readers only. */}
      <legend className="mb-2.5 text-body-sm font-bold text-fg-secondary md:max-lg:sr-only lg:text-body lg:text-fg-primary">
        {legend}
        {hint ? (
          <span className="ml-2 text-caption font-normal text-fg-muted max-lg:hidden">
            <span aria-hidden>· </span>
            {hint}
          </span>
        ) : null}
      </legend>
      <div className="flex flex-wrap gap-2.5 md:max-lg:flex-1 md:max-lg:flex-nowrap lg:gap-3">
        {options.map((o) => (
          <label
            key={o.value}
            className={cx(
              "relative flex min-w-0 flex-1 basis-56 cursor-pointer items-center gap-2.5 rounded-tile border border-line-default bg-surface-card p-3",
              "md:max-lg:basis-0 md:max-lg:justify-center md:max-lg:rounded-lg md:max-lg:text-center",
              "lg:rounded-xl lg:px-3.5",
              "has-checked:border-brand-primary has-checked:bg-brand-primary-soft has-checked:ring-1 has-checked:ring-brand-primary has-checked:ring-inset",
              "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="size-4 shrink-0 cursor-pointer appearance-none rounded-full border border-line-strong bg-surface-card checked:border-5 checked:border-brand-primary focus-visible:outline-none max-lg:absolute max-lg:inset-0 max-lg:size-full max-lg:opacity-0"
            />
            {o.logo ? (
              <span
                aria-hidden
                className="flex h-7 max-w-20 min-w-7 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line-default bg-surface-card md:max-lg:hidden lg:h-7.5 lg:min-w-7.5"
              >
                {/* Decorative (the name follows). A square logo fills the icon's tile; a wide one
                    widens it, up to 80 px, so that it stays readable. */}
                <img
                  src={o.logo.url}
                  alt=""
                  width={o.logo.width}
                  height={o.logo.height}
                  className="h-full w-auto object-contain"
                />
              </span>
            ) : o.icon ? (
              <span
                aria-hidden
                className="flex size-7 shrink-0 items-center justify-center rounded-md bg-brand-primary text-brand-on-primary md:max-lg:hidden lg:size-7.5"
              >
                {o.icon}
              </span>
            ) : null}
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-body-sm font-bold wrap-break-word text-fg-primary md:max-lg:text-body">
                {o.title}
              </span>
              {o.description ? (
                <span className="text-micro font-normal text-fg-secondary md:max-lg:hidden">
                  {o.description}
                </span>
              ) : null}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface PaymentFailedCardProps {
  /** e.g. "Payment failed" / "পেমেন্ট ব্যর্থ হয়েছে". */
  title: ReactNode;
  /** What happened and what the shopper can do. */
  children: ReactNode;
  /** The buttons, most wanted first (retry, then change method). */
  actions: ReactNode;
}

/**
 * The card a refused or cancelled gateway payment comes back to (F-19 252:45935). The title and
 * text are announced as an alert; the buttons stay outside it. Server component.
 */
export function PaymentFailedCard({ title, children, actions }: PaymentFailedCardProps) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="mx-auto flex w-full max-w-90 flex-col items-center gap-3 rounded-2xl bg-surface-card p-6 shadow-overlay"
    >
      {/* 58 px disc as in Figma; its 30 px cross is drawn at 28, the nearest icon size. */}
      <span
        aria-hidden
        className="flex size-14.5 shrink-0 items-center justify-center rounded-full bg-status-danger text-status-on-danger"
      >
        <IconX size={28} />
      </span>
      <div role="alert" className="flex flex-col items-center gap-3 self-stretch text-center">
        <h2 id={id} className="text-h2 text-fg-primary">
          {title}
        </h2>
        <p className="text-body text-fg-secondary">{children}</p>
      </div>
      <div className="flex flex-col gap-3 self-stretch">{actions}</div>
    </section>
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
