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
  /**
   * What one press adds (default 1). The value stays `min` plus whole steps, so with a step the
   * highest value is the last one on the step at or under `max`.
   */
  step?: number;
  disabled?: boolean;
  onChange?: (value: number) => void;
  /** Form field name: renders a hidden input carrying the value. */
  name?: string;
  /**
   * "lg": the product-page stepper, 117 x 46 with a 35 px value box (198:3442).
   * "compact": 38 px, cart table and drawer (T-06 198:6766).
   */
  size?: "md" | "lg" | "compact";
  className?: string;
}

/**
 * Quantity Stepper (Figma 47:19565, compact 198:6766): − value + with min/max, arrow keys,
 * Home/End, and the value announced politely. Client component.
 */
export function QuantityStepper({
  label,
  decreaseLabel,
  increaseLabel,
  value,
  min = 1,
  defaultValue = min,
  max = 99,
  step = 1,
  disabled = false,
  onChange,
  name,
  size = "md",
  className,
}: QuantityStepperProps) {
  const [inner, setInner] = useState(defaultValue);
  const current = value ?? inner;
  // The last value on the step at or under `max` (never under `min`).
  const top = min + Math.max(0, Math.floor((max - min) / step)) * step;
  const set = (v: number) => {
    const clamped = Math.min(top, Math.max(min, v));
    // Snapped to the step, so a value that started off it (an older cart line) gets back on.
    const next = min + Math.round((clamped - min) / step) * step;
    if (next === current) return;
    if (value === undefined) setInner(next);
    onChange?.(next);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = {
      ArrowUp: current + step,
      ArrowRight: current + step,
      ArrowDown: current - step,
      ArrowLeft: current - step,
      Home: min,
      End: top,
    };
    const target = keys[e.key];
    if (target === undefined || disabled) return;
    e.preventDefault();
    set(target);
  };
  const compact = size === "compact";
  const iconSize = compact ? 14 : 16;
  // tap-target: a 44 px hit area around the button without changing its visual box (issue 761).
  const btn = cx(
    "tap-target inline-flex items-center justify-center text-fg-secondary hover:text-fg-primary disabled:cursor-not-allowed disabled:opacity-40 " +
      "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring rounded-button",
    compact ? "h-7.5 w-8.5" : "size-10",
  );
  return (
    <div
      className={cx(
        "inline-flex w-fit items-center rounded-input border border-line-strong bg-surface-card",
        compact && "h-9.5 large-text:h-auto",
        disabled && "opacity-50",
        className,
      )}
    >
      <button
        type="button"
        className={btn}
        aria-label={decreaseLabel}
        disabled={disabled || current <= min}
        onClick={() => set(current - step)}
      >
        <IconMinus size={iconSize} />
      </button>
      <div
        role="spinbutton"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuenow={current}
        aria-valuemin={min}
        aria-valuemax={top}
        aria-disabled={disabled || undefined}
        aria-live="polite"
        onKeyDown={onKeyDown}
        className={cx(
          "flex items-center justify-center text-center text-body font-semibold text-fg-primary tabular-nums focus-visible:outline-2 focus-visible:outline-focus-ring rounded-xs",
          compact ? "h-9 min-w-6.75 px-2" : size === "lg" ? "min-w-8.75 px-1 py-3" : "min-w-8 px-1",
        )}
      >
        {current}
      </div>
      <button
        type="button"
        className={btn}
        aria-label={increaseLabel}
        disabled={disabled || current >= top}
        onClick={() => set(current + step)}
      >
        <IconPlus size={iconSize} />
      </button>
      {name ? <input type="hidden" name={name} value={current} /> : null}
    </div>
  );
}
