"use client";

import { IconPlus, IconX } from "@technova/ui/icons";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { UI } from "../../lib/messages.ts";
import { insertRow, removeRow } from "../../lib/ui.ts";
import { boxClass } from "./field.tsx";

/**
 * One item per row (key features, what's in the box), B · Modern style. Keyboard: Enter adds a
 * row below, Backspace in an empty row removes it, ↑ ↓ move between rows.
 */
export function ListEditor({
  label,
  items,
  onChange,
  placeholder,
  max,
  maxLength,
  disabled,
}: {
  label: string;
  items: readonly string[];
  onChange: (items: string[]) => void;
  placeholder?: string;
  /** At most this many rows. */
  max?: number;
  maxLength?: number;
  /** Read-only: the rows show, without add and remove. */
  disabled?: boolean;
}) {
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const focusNext = useRef<number | null>(null);
  useEffect(() => {
    if (focusNext.current === null) return;
    inputs.current[focusNext.current]?.focus();
    focusNext.current = null;
  }, [items]);
  const full = max !== undefined && items.length >= max;

  function apply(next: { items: string[]; focus: number }) {
    focusNext.current = next.focus >= 0 ? next.focus : null;
    onChange(next.items);
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>, i: number) {
    // Keys that belong to an IME composition (e.g. Bangla input) are the IME's (keyCode 229:
    // Safari).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (!full) apply(insertRow(items, i));
    } else if (event.key === "Backspace" && items[i] === "" && items.length > 1) {
      event.preventDefault();
      apply(removeRow(items, i));
    } else if (event.key === "ArrowDown" && i < items.length - 1) {
      event.preventDefault();
      inputs.current[i + 1]?.focus();
    } else if (event.key === "ArrowUp" && i > 0) {
      event.preventDefault();
      inputs.current[i - 1]?.focus();
    }
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1.5 text-body-sm font-semibold text-fg-secondary">{label}</legend>
      <ol className="flex flex-col gap-2">
        {items.map((item, i) => (
          <li key={i} className="group flex items-center gap-2">
            <span
              aria-hidden
              className="w-5 shrink-0 text-right text-caption text-fg-muted tabular-nums"
            >
              {i + 1}
            </span>
            <input
              ref={(el) => {
                inputs.current[i] = el;
              }}
              value={item}
              maxLength={maxLength}
              placeholder={placeholder}
              disabled={disabled}
              aria-label={`${label}: ${UI.listEditor.row(i + 1)}`}
              onChange={(e) => onChange(items.map((v, k) => (k === i ? e.target.value : v)))}
              onKeyDown={(e) => onKey(e, i)}
              className={`${boxClass(false)} py-2`}
            />
            <button
              type="button"
              hidden={disabled}
              aria-label={UI.listEditor.remove(i + 1)}
              onClick={() => apply(removeRow(items, i))}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-status-danger-soft hover:text-status-danger-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <IconX size={16} />
            </button>
          </li>
        ))}
      </ol>
      {full || disabled ? null : (
        <button
          type="button"
          onClick={() => apply(insertRow(items, items.length - 1))}
          className="inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1.5 text-body-sm font-semibold text-brand-primary-text transition-colors hover:bg-brand-primary-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <IconPlus size={16} />
          {UI.listEditor.add}
        </button>
      )}
    </fieldset>
  );
}
