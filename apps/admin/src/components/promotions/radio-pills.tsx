"use client";

import { cx } from "@technova/ui";
import { useRef, type KeyboardEvent } from "react";

/**
 * A choice of one, drawn as pills (% off / ৳ off). A radio group for the keyboard too: one tab
 * stop, the arrow keys move the choice (WAI-ARIA radio group).
 */
export function RadioPills<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: readonly { value: V; label: string }[];
  onChange: (value: V) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  // One tab stop: the chosen pill, or the first when none is chosen.
  const stop = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const next = (index + step + options.length) % options.length;
    onChange(options[next]!.value);
    group.current?.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus();
  }
  return (
    <div ref={group} role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={i === stop ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKeyDown(e, i)}
          className={cx(
            "rounded-full px-3.5 py-1.5 text-body-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
            value === o.value
              ? "bg-brand-primary text-brand-on-primary"
              : "border border-line-default bg-surface-card text-fg-primary",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
