"use client";

import { useState, type KeyboardEvent } from "react";
import { cx } from "./cx.ts";
import { IconMinus, IconPlus } from "./icons/generated.tsx";

export interface QuantityStepperProps {
  /** Accessible name of the value, e.g. "Quantity" / "পরিমাণ". */
  label: string;
  /** Button names, translated by the caller (required: no English defaults). */
  decreaseLabel: string;
  increaseLabel: string;
  value?: number;
  defaultValue?: number;
  min?: number;
  /** Upper bound; pass the available stock. */
  max?: number;
  disabled?: boolean;
  onChange?: (value: number) => void;
  /** Form field name: renders a hidden input carrying the value. */
  name?: string;
  /** "lg": the product-page stepper, 117 x 46 with a 35 px value box (198:3442). */
  size?: "md" | "lg";
  className?: string;
}

/**
 * Quantity Stepper (Figma 47:19565): − value + with min/max, arrow keys,
 * Home/End, and the value announced politely. Client component.
 */
export function QuantityStepper({
  label,
  decreaseLabel,
  increaseLabel,
  value,
  defaultValue = 1,
  min = 1,
  max = 99,
  disabled = false,
  onChange,
  name,
  size = "md",
  className,
}: QuantityStepperProps) {
  const [inner, setInner] = useState(defaultValue);
  const current = value ?? inner;
  const set = (v: number) => {
    const next = Math.min(max, Math.max(min, v));
    if (next === current) return;
    if (value === undefined) setInner(next);
    onChange?.(next);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = {
      ArrowUp: current + 1,
      ArrowRight: current + 1,
      ArrowDown: current - 1,
      ArrowLeft: current - 1,
      Home: min,
      End: max,
    };
    const target = keys[e.key];
    if (target === undefined || disabled) return;
    e.preventDefault();
    set(target);
  };
  // tap-target: a 44 px hit area around the 40 px button (issue 761).
  const btn =
    "tap-target inline-flex size-10 items-center justify-center text-fg-secondary hover:text-fg-primary disabled:cursor-not-allowed disabled:opacity-40 " +
    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring rounded-button";
  return (
    <div
      className={cx(
        "inline-flex w-fit items-center rounded-input border border-line-strong bg-surface-card",
        disabled && "opacity-50",
        className,
      )}
    >
      <button
        type="button"
        className={btn}
        aria-label={decreaseLabel}
        disabled={disabled || current <= min}
        onClick={() => set(current - 1)}
      >
        <IconMinus size={16} />
      </button>
      <div
        role="spinbutton"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuenow={current}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-disabled={disabled || undefined}
        aria-live="polite"
        onKeyDown={onKeyDown}
        className={cx(
          "px-1 text-center text-body font-semibold text-fg-primary tabular-nums focus-visible:outline-2 focus-visible:outline-focus-ring rounded-xs",
          size === "lg" ? "min-w-8.75 py-3" : "min-w-8",
        )}
      >
        {current}
      </div>
      <button
        type="button"
        className={btn}
        aria-label={increaseLabel}
        disabled={disabled || current >= max}
        onClick={() => set(current + 1)}
      >
        <IconPlus size={16} />
      </button>
      {name ? <input type="hidden" name={name} value={current} /> : null}
    </div>
  );
}
