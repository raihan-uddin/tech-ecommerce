"use client";

import {
  useLayoutEffect,
  useRef,
  type InputHTMLAttributes,
  type Ref,
  type TextareaHTMLAttributes,
} from "react";
import { boxClass, Field, type FieldProps } from "./field.tsx";

type Own = FieldProps & { value: string; onValueChange: (value: string) => void };

/** One line of text with a live counter, live validation and suggestion chips. */
export function TextField({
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
  onValueChange,
  className,
  ...rest
}: Own & { ref?: Ref<HTMLInputElement> } & Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "value" | "onChange" | "maxLength"
  >) {
  return (
    <Field
      {...{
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
      }}
      value={value}
      onPick={onValueChange}
    >
      {({ id, describedBy, invalid }) => (
        <input
          {...rest}
          id={id}
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className={`${boxClass(invalid)} ${className ?? ""}`}
        />
      )}
    </Field>
  );
}

/**
 * A textarea that grows with its text (no inner scrollbar), from `minRows` lines. Same counter,
 * validation and suggestions as TextField.
 */
export function Textarea({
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
  onValueChange,
  minRows = 3,
  className,
  ref: outer,
  ...rest
}: Own & { minRows?: number; ref?: Ref<HTMLTextAreaElement> } & Omit<
    TextareaHTMLAttributes<HTMLTextAreaElement>,
    "value" | "onChange" | "maxLength" | "rows"
  >) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // The border is outside scrollHeight.
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [value]);
  return (
    <Field
      {...{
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
      }}
      value={value}
      onPick={onValueChange}
    >
      {({ id, describedBy, invalid }) => (
        <textarea
          {...rest}
          ref={(el) => {
            ref.current = el;
            if (typeof outer === "function") outer(el);
            else if (outer) outer.current = el;
          }}
          id={id}
          rows={minRows}
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className={`${boxClass(invalid)} resize-none overflow-hidden ${className ?? ""}`}
        />
      )}
    </Field>
  );
}
