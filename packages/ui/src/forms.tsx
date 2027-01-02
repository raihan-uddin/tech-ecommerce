import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
} from "react";
import { cx } from "./cx.ts";
import { IconCheck, IconChevronDown } from "./icons/generated.tsx";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

interface FieldProps {
  /** Visible label (required: placeholders are not labels). */
  label: ReactNode;
  /** Help text under the field. */
  helper?: ReactNode;
  /** Error message; marks the field invalid and is announced. */
  error?: ReactNode;
  /** Hide the label visually but keep it for screen readers. */
  hideLabel?: boolean;
  /**
   * A 34 px box on tablets only (md to lg; checkout TT-04 259:35018). Phones keep the 44 px
   * tap target and desktop the usual box.
   */
  tabletDense?: boolean;
}

const tabletDenseClass = "md:max-lg:py-1.5";

function useFieldIds(id?: string) {
  const auto = useId();
  const fieldId = id ?? auto;
  return { fieldId, helperId: `${fieldId}-help`, errorId: `${fieldId}-error` };
}

function describedBy(
  ids: { helperId: string; errorId: string },
  helper: unknown,
  error: unknown,
  extra?: string,
) {
  return (
    [helper ? ids.helperId : null, error ? ids.errorId : null, extra].filter(Boolean).join(" ") ||
    undefined
  );
}

function FieldText({
  ids,
  helper,
  error,
}: {
  ids: { helperId: string; errorId: string };
  helper?: ReactNode;
  error?: ReactNode;
}) {
  return (
    <>
      {helper ? (
        <p id={ids.helperId} className="text-caption text-fg-muted">
          {helper}
        </p>
      ) : null}
      {error ? (
        <p id={ids.errorId} role="alert" className="text-caption text-status-danger-text">
          {error}
        </p>
      ) : null}
    </>
  );
}

/**
 * A field's label with the asterisk of a required field beside it (checkout T-07 198:7698). The
 * mark is a sibling of the label and hidden from assistive technology, so the label's text and
 * the field's accessible name stay exactly the label; `required` on the control is what a screen
 * reader hears.
 */
function withRequiredMark(label: ReactNode, required: boolean | undefined, hideLabel?: boolean) {
  if (!required) return label;
  return (
    <div className={cx("flex items-baseline gap-1", hideLabel && "sr-only")}>
      {label}
      <span aria-hidden="true" className="text-body font-medium text-status-danger-text">
        *
      </span>
    </div>
  );
}

const boxClasses = (
  invalid: boolean,
  disabled?: boolean,
  padded = true,
  compact = false,
  large = false,
) =>
  cx(
    "flex w-full items-center gap-2 text-fg-primary",
    large ? "text-body-lg" : "text-body",
    large ? "rounded-tile" : compact ? "rounded-lg" : "rounded-input",
    padded && (large ? "px-4" : compact ? "px-3" : "px-3.5"),
    large ? "max-md:min-h-13 md:min-h-14 focus-within:shadow-field" : "focus-within:shadow-focus",
    // one class per property, so no two utilities compete
    disabled ? "bg-surface-page" : "bg-surface-card",
    invalid
      ? "border-2 border-status-danger"
      : disabled
        ? "border border-line-default"
        : large
          ? "border-2 border-line-strong focus-within:border-brand-primary"
          : "border border-line-strong focus-within:border-brand-primary",
  );

export interface InputProps
  extends FieldProps, Omit<InputHTMLAttributes<HTMLInputElement>, "prefix" | "size"> {
  /** Fixed text or icon before the value, e.g. "+880". */
  prefix?: ReactNode;
  suffix?: ReactNode;
  /**
   * The request form's field (S-03 235:10562): 44 px box with a 10 px radius and a 13 px
   * semibold label in the secondary colour; a required field's label ends with an asterisk
   * (drawn by CSS, so the label's text stays the field's name).
   */
  compact?: boolean;
  /**
   * `lg` is the auth field (252:47619): 56 px from md (52 px below), radius 14, padding 16,
   * text 16/24, and a 2 px brand border with a 4 px ring. The default stays the checkout field.
   */
  size?: "md" | "lg";
  /** The input element (react-hook-form, or a dialog's first field to focus). */
  ref?: Ref<HTMLInputElement>;
  /** Drawn inside the field's box and positioned against it (a combobox's listbox). */
  popup?: ReactNode;
}

/** Text input with label, helper and error (Figma Input 47:19492). Works with react-hook-form via `ref`. */
export function Input({
  label,
  helper,
  error,
  hideLabel,
  prefix,
  suffix,
  compact = false,
  tabletDense = false,
  size = "md",
  popup,
  id,
  className,
  disabled,
  ...rest
}: InputProps) {
  const ids = useFieldIds(id);
  const large = size === "lg";
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      {withRequiredMark(
        <label
          htmlFor={ids.fieldId}
          className={cx(
            compact && !large
              ? "text-body-sm font-semibold text-fg-secondary"
              : "text-body font-medium text-fg-primary",
            hideLabel && "sr-only",
          )}
        >
          {label}
          {/* The required mark is an element hidden from assistive technology, so it never
              becomes part of the field's accessible name (CSS ::after text would; review of #988). */}
          {compact && !large && rest.required ? <span aria-hidden="true"> *</span> : null}
        </label>,
        // The compact field (S-03) carries its own mark inside the label: never two.
        !(compact && !large) && rest.required,
        hideLabel,
      )}
      <div className={cx(boxClasses(Boolean(error), disabled, true, compact, large), "relative")}>
        {prefix ? <span className="shrink-0 text-fg-secondary">{prefix}</span> : null}
        <input
          id={ids.fieldId}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(ids, helper, error, rest["aria-describedby"])}
          className={cx(
            "w-full min-w-0 bg-transparent outline-none placeholder:text-fg-muted disabled:cursor-not-allowed",
            // lg: the input fills the 52/56 px box, so the whole box is the field (tap target).
            large ? "self-stretch py-0 text-body-lg" : "min-h-11 md:min-h-0",
            large ? null : compact ? "py-2.75" : "py-3",
            tabletDense && !large && tabletDenseClass,
          )}
          {...rest}
        />
        {suffix ? <span className="shrink-0 text-fg-secondary">{suffix}</span> : null}
        {popup}
      </div>
      <FieldText ids={ids} helper={helper} error={error} />
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps
  extends FieldProps, Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> {
  options: readonly SelectOption[];
  /** Optional first, empty option ("Choose…"). */
  placeholder?: string;
  /**
   * `inline` = the listing toolbar's select (Figma 198:2016): the label beside it and, from md
   * a 38 px box with a 6 px radius and a 14 px arrow. On phones the box is 38 px too (M03
   * 198:10830) while the select itself, the tap target, is 44 px.
   */
  variant?: "field" | "inline";
}

/** Native select (keyboard and screen readers for free), styled like Input. */
export function Select({
  label,
  helper,
  error,
  hideLabel,
  options,
  placeholder,
  variant = "field",
  tabletDense = false,
  id,
  className,
  disabled,
  ...rest
}: SelectProps) {
  const ids = useFieldIds(id);
  const inline = variant === "inline";
  return (
    <div className={cx("flex", inline ? "items-center gap-2" : "flex-col gap-1.5", className)}>
      {withRequiredMark(
        <label
          htmlFor={ids.fieldId}
          className={cx(
            "text-body",
            inline ? "whitespace-nowrap text-fg-secondary" : "font-medium text-fg-primary",
            hideLabel && "sr-only",
          )}
        >
          {label}
        </label>,
        rest.required,
        hideLabel,
      )}
      <div
        className={cx(
          boxClasses(Boolean(error), disabled, false),
          "relative",
          inline && "rounded-sm font-medium max-md:h-9.5 large-text:h-11!",
        )}
      >
        <select
          id={ids.fieldId}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(ids, helper, error)}
          className={cx(
            "w-full appearance-none bg-transparent outline-none disabled:cursor-not-allowed",
            inline
              ? "truncate py-2 pr-8 pl-3 max-md:absolute max-md:inset-x-0 max-md:-inset-y-1 max-md:py-0"
              : "min-h-11 py-3 pr-10 pl-3.5 md:min-h-0",
            tabletDense && tabletDenseClass,
          )}
          {...rest}
        >
          {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
        <IconChevronDown
          size={inline ? 14 : 18}
          className="pointer-events-none absolute right-3 text-fg-secondary"
        />
      </div>
      <FieldText ids={ids} helper={helper} error={error} />
    </div>
  );
}

interface ChoiceProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
  /** Secondary text after the label, e.g. a filter count. */
  meta?: ReactNode;
}

function ChoiceLabel({ label, meta }: { label: ReactNode; meta?: ReactNode }) {
  return (
    <span className="text-body text-fg-secondary peer-checked:text-fg-primary">
      {label}
      {meta ? <span className="ml-1 text-fg-muted">{meta}</span> : null}
    </span>
  );
}

/** Checkbox (Figma 3:316): 18 px box, primary when checked. */
export function Checkbox({ label, meta, className, ...rest }: ChoiceProps) {
  return (
    <label
      className={cx(
        "inline-flex min-h-11 cursor-pointer items-center gap-2.5 md:min-h-0",
        rest.disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <span className="relative inline-flex size-4.5 shrink-0">
        <input
          type="checkbox"
          className={cx(
            "peer size-full appearance-none rounded-xs border border-line-strong bg-surface-card",
            "checked:border-brand-primary checked:bg-brand-primary",
            focusRing,
          )}
          {...rest}
        />
        <IconCheck
          size={16}
          className="pointer-events-none absolute inset-0 m-auto hidden text-brand-on-primary peer-checked:block"
        />
      </span>
      <ChoiceLabel label={label} meta={meta} />
    </label>
  );
}

/** Radio (Figma 47:19585): 18 px circle, 6 px primary ring when selected. */
export function Radio({ label, meta, className, ...rest }: ChoiceProps) {
  return (
    <label
      className={cx(
        "inline-flex min-h-11 cursor-pointer items-center gap-2.5 md:min-h-0",
        rest.disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <input
        type="radio"
        className={cx(
          "peer size-4.5 shrink-0 appearance-none rounded-full border border-line-strong bg-surface-card",
          "checked:border-6 checked:border-brand-primary",
          focusRing,
        )}
        {...rest}
      />
      <ChoiceLabel label={label} meta={meta} />
    </label>
  );
}

/** Toggle switch (Figma 47:19578): a checkbox with role="switch". */
export function Toggle({ label, meta, className, ...rest }: ChoiceProps) {
  return (
    <label
      className={cx(
        "inline-flex min-h-11 cursor-pointer items-center gap-2.5 md:min-h-0",
        rest.disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <span className="relative inline-flex h-5.5 w-10 shrink-0">
        <input
          type="checkbox"
          role="switch"
          className={cx(
            "peer size-full appearance-none rounded-full bg-line-strong checked:bg-brand-primary",
            focusRing,
          )}
          {...rest}
        />
        <span className="pointer-events-none absolute top-0.5 left-0.5 size-4.5 rounded-full bg-surface-card transition-transform peer-checked:translate-x-4.5" />
      </span>
      <ChoiceLabel label={label} meta={meta} />
    </label>
  );
}
