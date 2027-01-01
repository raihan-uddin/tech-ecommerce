"use client";

import { cx } from "@technova/ui";
import { useId, useState, type ReactNode } from "react";
import { UI } from "../../lib/messages.ts";
import { counterTone } from "../../lib/ui.ts";

const TONE = {
  normal: "text-fg-muted",
  warning: "text-status-warning-text",
  danger: "text-status-danger-text",
} as const;

export type FieldProps = {
  label: string;
  hideLabel?: boolean;
  helper?: ReactNode;
  /** An error from outside (the API, or Save). Wins over `validate`. */
  error?: string | null | undefined;
  /** Checked as the person types, once they changed the field: a sentence, or null when fine. */
  validate?: (value: string) => string | null;
  /** The counter turns amber past `softLimit` (the SEO card's 53 / 60) and red past `maxLength`. */
  softLimit?: number;
  /** Shows "count / max"; the field still takes more, so the person sees it and shortens it. */
  maxLength?: number;
  /** How the counter counts; default code points. `charCount` for texts limited as readers count. */
  counter?: (value: string) => number;
  /** Suggestions as chips under the field, from the current value; a click puts one in. */
  onSuggest?: (value: string) => readonly string[];
  /** Names the chips group; "Suggestions" by default. */
  suggestLabel?: string;
};

/**
 * Label, counter, help, live error and suggestion chips around one control (B · Modern fields,
 * issue 2360). `children` gets the control's id and the ids it is described by.
 */
export function Field({
  label,
  hideLabel,
  helper,
  error,
  validate,
  softLimit,
  maxLength,
  counter,
  onSuggest,
  suggestLabel,
  value,
  onPick,
  children,
}: FieldProps & {
  value: string;
  onPick: (value: string) => void;
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  const [first] = useState(value);
  if (!touched && value !== first) setTouched(true);
  const live = touched && validate ? validate(value) : null;
  const shown = error || live;
  const count = counter ? counter(value) : [...value].length;
  const counted = maxLength !== undefined || softLimit !== undefined;
  const tone = counterTone(count, softLimit, maxLength);
  const suggestions = (onSuggest?.(value) ?? []).filter((s) => s && s !== value).slice(0, 4);
  const describedBy =
    [helper ? `${id}-help` : null, shown ? `${id}-error` : null, counted ? `${id}-count` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <div className={cx("flex items-baseline justify-between gap-2", hideLabel && "sr-only")}>
        <label htmlFor={id} className="text-body-sm font-semibold text-fg-secondary">
          {label}
        </label>
        {counted ? (
          <span
            id={`${id}-count`}
            data-tone={tone}
            className={cx("text-caption tabular-nums", TONE[tone])}
          >
            {`${count} / ${maxLength ?? softLimit}`}
          </span>
        ) : null}
      </div>
      {children({ id, describedBy, invalid: Boolean(shown) })}
      {helper ? (
        <p id={`${id}-help`} className="text-caption text-fg-muted">
          {helper}
        </p>
      ) : null}
      {shown ? (
        <p id={`${id}-error`} role="alert" className="text-caption text-status-danger-text">
          {shown}
        </p>
      ) : null}
      {suggestions.length ? (
        <div
          role="group"
          aria-label={suggestLabel ?? UI.suggestions}
          className="flex flex-wrap gap-1.5"
        >
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onPick(s)}
              className="max-w-full truncate rounded-full border border-line-default bg-surface-tile px-2.5 py-1 text-caption text-fg-secondary transition-colors hover:border-brand-primary hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The box of an admin input, textarea and combobox. */
export const boxClass = (invalid: boolean) =>
  cx(
    "w-full rounded-xl border bg-surface-card px-3.5 py-2.5 text-body text-fg-primary outline-none transition-[border-color,box-shadow] placeholder:text-fg-muted",
    "focus:border-brand-primary focus:shadow-focus disabled:bg-surface-page",
    invalid ? "border-status-danger" : "border-line-strong hover:border-fg-muted",
  );
