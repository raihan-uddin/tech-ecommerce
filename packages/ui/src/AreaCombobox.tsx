"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { exactArea, filterAreas, type AreaChoice } from "./areaMatch.ts";
import { cx } from "./cx.ts";
import { Input } from "./forms.tsx";
import { IconCheck, IconChevronDown, IconX } from "./icons/generated.tsx";

export interface AreaComboboxProps {
  label: string;
  /** Form field name; it carries the stored value (the English name, or the typed text). */
  name: string;
  /** The district's areas. None (not loaded, or no list): a plain text field. */
  options?: readonly AreaChoice[] | undefined;
  /** Stored value: an option's `value`, or free text. */
  value: string;
  onChange: (value: string) => void;
  labels: {
    /** Last item when the text names no option exactly: "Use “{text}” as my area". */
    use: (typed: string) => string;
    /** Announced while the list is open: "{count} areas found". */
    results: (count: number) => string;
    /** The clear button's name. */
    clear: string;
  };
  required?: boolean;
  disabled?: boolean;
  tabletDense?: boolean;
  helper?: ReactNode;
  error?: ReactNode;
}

/**
 * Upazila / thana field (issue 1297): a WAI-ARIA 1.2 combobox with list autocomplete over the
 * district's areas. Typing filters by the English or Bangla name; text that names an option
 * exactly selects it on Enter or blur; anything else is kept as typed (the last item says so).
 *
 * Without JavaScript, or before the list loads, it is a plain text input with the field's name,
 * so a typed area is still submitted. Once an option is chosen, a hidden input carries its value
 * (the English name) and the visible text is the name in the page's language.
 */
export function AreaCombobox({
  label,
  name,
  options,
  value,
  onChange,
  labels,
  required,
  disabled,
  tabletDense,
  helper,
  error,
}: AreaComboboxProps) {
  const id = useId();
  const listId = `${id}-list`;
  const optionId = (i: number) => `${id}-opt-${i}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // The text while the shopper types (also the stored value meanwhile). Null once an option is
  // chosen or the field is left, so typing an English name on a Bangla page does not turn into
  // the Bangla name under the cursor. A value set from outside (a new district clears the area)
  // ends it.
  const [typing, setDraft] = useState<string | null>(null);
  const draft = typing === value ? typing : null;

  const list = options?.length ? options : undefined;
  const selected = draft === null ? list?.find((o) => o.value === value) : undefined;
  // A chosen option lists everything; typed text filters.
  const query = draft ?? (selected ? "" : value);
  const hits = list ? filterAreas(list, query) : [];
  const exact = list ? exactArea(list, query) : undefined;
  const typed = query.trim();
  const offerTyped = !!list && !!typed && !exact;
  const count = hits.length + (offerTyped ? 1 : 0);
  const expanded = open && !!list && !disabled && count > 0;

  // Bring the opened list on screen (its scroll margin clears a phone's sticky bottom bar).
  useEffect(() => {
    if (expanded) document.getElementById(listId)?.scrollIntoView?.({ block: "nearest" });
  }, [expanded, listId]);
  useEffect(() => {
    if (!expanded || active < 0) return;
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
    // optionId only depends on `id`, which never changes.
  }, [expanded, active]);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const choose = (i: number) => {
    onChange(i < hits.length ? hits[i]!.value : typed);
    setDraft(null);
    close();
  };
  const openAt = (i: number) => {
    setOpen(true);
    setActive(i);
  };
  const selectedIndex = selected ? hits.indexOf(selected) : -1;

  const combobox = list
    ? {
        role: "combobox",
        "aria-expanded": expanded,
        "aria-controls": listId,
        "aria-autocomplete": "list" as const,
        "aria-activedescendant": expanded && active >= 0 ? optionId(active) : undefined,
        // The browser's address suggestions would cover the list.
        autoComplete: "off",
        onClick: () => {
          if (!open) openAt(selectedIndex);
        },
        onBlur: () => {
          close();
          setDraft(null);
          if (exact && !selected) onChange(exact.value);
        },
        onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!expanded) openAt(e.key === "ArrowUp" ? count - 1 : Math.max(selectedIndex, 0));
            else if (!e.altKey) {
              setActive((a) =>
                e.key === "ArrowDown" ? Math.min(a + 1, count - 1) : Math.max(a - 1, 0),
              );
            }
          } else if (e.key === "Enter") {
            if (expanded && active >= 0) {
              e.preventDefault();
              choose(active);
            } else if (exact && !selected) {
              e.preventDefault();
              choose(hits.indexOf(exact));
            }
          } else if (e.key === "Escape" && expanded) {
            e.preventDefault();
            close();
          }
        },
      }
    : { autoComplete: "address-level3" };

  const row =
    "flex min-h-11 cursor-pointer items-center gap-2 px-3.5 py-2 text-body text-fg-primary hover:bg-surface-page data-active:bg-surface-page md:min-h-9";

  return (
    <div>
      <Input
        ref={inputRef}
        label={label}
        // The hidden input below carries a chosen option's value.
        name={selected ? undefined : name}
        required={required}
        disabled={disabled}
        tabletDense={tabletDense}
        helper={helper}
        error={error}
        value={draft ?? (selected ? selected.label : value)}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next);
          if (!list) return;
          setDraft(next);
          // Highlight the option the text names, else the first hit, so Enter takes it.
          const nextHits = filterAreas(list, next);
          const nextExact = exactArea(list, next);
          openAt(nextExact ? nextHits.indexOf(nextExact) : 0);
        }}
        {...combobox}
        suffix={
          list && !disabled ? (
            (draft ?? value) ? (
              <button
                type="button"
                aria-label={labels.clear}
                // Keep the focus in the field.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange("");
                  setDraft("");
                  openAt(-1);
                  inputRef.current?.focus();
                }}
                className="tap-target flex size-5 items-center justify-center rounded-sm text-fg-muted hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <IconX size={16} />
              </button>
            ) : (
              <IconChevronDown size={16} aria-hidden="true" className="pointer-events-none" />
            )
          ) : undefined
        }
        popup={
          list ? (
            <div
              id={listId}
              role="listbox"
              aria-label={label}
              hidden={!expanded}
              // A click on an option must not blur the field first.
              onMouseDown={(e) => e.preventDefault()}
              className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 scroll-mb-4 overflow-y-auto overscroll-contain max-md:scroll-mb-24 rounded-input border border-line-default bg-surface-card py-1 shadow-dropdown"
            >
              {expanded
                ? [
                    ...hits.map((o, i) => (
                      <div
                        key={o.value}
                        id={optionId(i)}
                        role="option"
                        aria-selected={o === selected}
                        data-active={i === active ? "" : undefined}
                        onClick={() => choose(i)}
                        className={row}
                      >
                        <span className="min-w-0 flex-1">{o.label}</span>
                        {o === selected ? (
                          <IconCheck size={16} aria-hidden="true" className="text-brand-primary" />
                        ) : null}
                      </div>
                    )),
                    offerTyped ? (
                      <div
                        key="typed"
                        id={optionId(hits.length)}
                        role="option"
                        aria-selected={false}
                        data-active={hits.length === active ? "" : undefined}
                        onClick={() => choose(hits.length)}
                        className={cx(
                          row,
                          "font-medium",
                          hits.length > 0 && "border-t border-line-default",
                        )}
                      >
                        {labels.use(typed)}
                      </div>
                    ) : null,
                  ]
                : null}
            </div>
          ) : undefined
        }
      />
      {selected ? <input type="hidden" name={name} value={selected.value} /> : null}
      {list ? (
        <span role="status" aria-live="polite" className="sr-only">
          {expanded ? labels.results(hits.length) : ""}
        </span>
      ) : null}
    </div>
  );
}
