"use client";

import { cx } from "@technova/ui";
import { IconCheck, IconChevronDown, IconPlus, IconX } from "@technova/ui/icons";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { UI } from "../../lib/messages.ts";
import { moveActive, rankBy, type Match } from "../../lib/ui.ts";
import { boxClass } from "./field.tsx";
import { Highlighted } from "./highlighted.tsx";
import { useRecent } from "./use-recent.ts";

export type ComboOption = {
  value: string;
  label: string;
  meta?: string;
  /** The option's own name when `label` is a path ("Cameras › Dome"): typing it is "exact" too. */
  name?: string;
};

type Base = {
  label: string;
  hideLabel?: boolean;
  options: readonly ComboOption[];
  placeholder?: string;
  helper?: ReactNode;
  error?: string | null;
  disabled?: boolean;
  /** Announced as required (aria-required); the form still checks it. */
  required?: boolean;
  /** Remember picks in this browser under this key; shown as "Recent" while nothing is typed. */
  recentKey?: string;
  /** Values offered as "Suggested" while nothing is typed (e.g. the brand named in the title). */
  suggested?: readonly string[];
  /** Offers "Create ‘query’" when nothing is exactly that; called with the typed text. */
  onCreate?: (query: string) => void;
  /** A name `onCreate` could not add: it stays in the box, to try again, until something is typed. */
  notAdded?: string | null;
  /** Shown when nothing matches, e.g. "No brand matches. Check the spelling or create it." */
  noMatch?: string;
  /** Most options drawn at once. Default 50. */
  limit?: number;
  /** Told what is typed, for a list searched on the server (brands): `options` then follow. */
  onQuery?: (query: string) => void;
  /** With `onQuery`: said at the foot of the open list when the server holds more than it sent. */
  more?: string;
  /**
   * With `onQuery`: the answer for what is typed is not in yet. "Searching…" is said instead of
   * "Nothing matches", and "Create …" waits for the answer (it may hold that very name).
   */
  loading?: boolean;
};

export type ComboboxProps = Base &
  (
    | { multiple?: false; value: string | null; onChange: (value: string | null) => void }
    | { multiple: true; value: readonly string[]; onChange: (value: string[]) => void }
  );

type Row =
  | { kind: "option"; option: ComboOption; match: Match; group: string }
  | { kind: "create"; query: string; group: string };

/**
 * A searchable picker, single or multi (chips), WAI-ARIA combobox with a listbox. While empty it
 * shows Recent and Suggested first; typing ranks fuzzy matches and marks the matched letters.
 */
export function Combobox(props: ComboboxProps) {
  const {
    label,
    hideLabel,
    options,
    placeholder,
    helper,
    error,
    disabled,
    required,
    recentKey,
    suggested,
    onCreate,
    notAdded,
    limit = 50,
    onQuery,
  } = props;
  const id = useId();
  const listId = `${id}-list`;
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [written, setQuery] = useState<string | null>(null);
  const query = written ?? notAdded ?? null;
  const [active, setActive] = useState(-1);
  const [recent, remember] = useRecent(recentKey ?? "", 5);
  const chosen = props.multiple ? props.value : props.value ? [props.value] : [];
  const byValue = useMemo(() => new Map(options.map((o) => [o.value, o])), [options]);
  const q = query ?? "";
  useEffect(() => {
    onQuery?.(q);
  }, [q, onQuery]);

  const { rows, capped } = useMemo(() => {
    const out: Row[] = [];
    const none: Match = { score: 0, ranges: [] };
    let capped: boolean;
    if (!q.trim()) {
      const used = new Set<string>();
      const add = (values: readonly string[], group: string) => {
        for (const v of values) {
          const option = byValue.get(v);
          if (option && !used.has(v)) {
            used.add(v);
            out.push({ kind: "option", option, match: none, group });
          }
        }
      };
      if (recentKey) add(recent, UI.combobox.recent);
      add(suggested ?? [], UI.combobox.suggested);
      const rest = options.filter((o) => !used.has(o.value));
      capped = rest.length > limit;
      const group = used.size ? UI.combobox.all : "";
      for (const option of rest.slice(0, limit))
        out.push({ kind: "option", option, match: none, group });
    } else {
      const ranked = rankBy(options, q, (o) => o.label);
      capped = ranked.length > limit;
      for (const r of ranked.slice(0, limit))
        out.push({ kind: "option", option: r.item, match: r.match, group: "" });
      const typed = q.trim().toLowerCase();
      const exact = options.some(
        (o) => o.label.trim().toLowerCase() === typed || o.name?.trim().toLowerCase() === typed,
      );
      if (onCreate && !exact && !props.loading) {
        out.push({ kind: "create", query: q.trim(), group: "" });
      }
    }
    return { rows: out, capped };
  }, [q, options, byValue, recent, recentKey, suggested, onCreate, limit, props.loading]);

  useEffect(() => {
    if (active < 0) return;
    document.getElementById(`${id}-opt-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, id]);

  function pick(row: Row) {
    if (disabled) return;
    if (row.kind === "create") {
      onCreate?.(row.query);
      setQuery(props.multiple ? "" : null);
      setOpen(false);
      return;
    }
    const v = row.option.value;
    if (props.multiple) {
      const on = props.value.includes(v);
      props.onChange(on ? props.value.filter((x) => x !== v) : [...props.value, v]);
      if (!on && recentKey) remember(v);
      setQuery("");
    } else {
      props.onChange(v);
      if (recentKey) remember(v);
      setQuery(null);
      setOpen(false);
      setActive(-1);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // Enter that confirms an IME composition (e.g. Bangla input) must not pick an option. Safari
    // reports that Enter with isComposing false but keyCode 229.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive((i) => moveActive(i, e.key, rows.length));
    } else if ((e.key === "Home" || e.key === "End") && open && !q) {
      e.preventDefault();
      setActive((i) => moveActive(i, e.key, rows.length));
    } else if (e.key === "Enter") {
      if (open && active >= 0 && rows[active]) {
        e.preventDefault();
        pick(rows[active]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        // Closing our own list: a Modal or Drawer around us must not close too. Its Esc listener
        // is on document, where React's root listener also sits, hence stopImmediatePropagation.
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
        setOpen(false);
        setActive(-1);
      } else if (query !== null) {
        setQuery(null);
      }
    } else if (e.key === "Backspace" && props.multiple && !q && props.value.length) {
      props.onChange(props.value.slice(0, -1));
    }
  }

  const empty = open && rows.length === 0;
  const note =
    open && props.loading && q.trim()
      ? UI.combobox.searching
      : empty
        ? (props.noMatch ?? UI.combobox.noMatch)
        : open && capped
          ? UI.combobox.more(limit)
          : open && props.more
            ? props.more
            : "";
  const selectedLabel =
    !props.multiple && props.value ? (byValue.get(props.value)?.label ?? "") : "";
  const describedBy =
    [helper ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") ||
    undefined;
  let lastGroup = "";

  return (
    <div
      className="relative flex min-w-0 flex-col gap-1.5"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
          setActive(-1);
          if (!props.multiple) setQuery(null);
        }
      }}
    >
      <label
        htmlFor={id}
        className={cx("text-body-sm font-semibold text-fg-secondary", hideLabel && "sr-only")}
      >
        {label}
        {props.multiple && props.value.length > 0 ? (
          <span className="ml-2 font-normal text-fg-muted">
            {/* Read as "Tags, 2 chosen", not "Tags2 chosen". */}
            <span className="sr-only">, </span>
            {UI.combobox.selected(props.value.length)}
          </span>
        ) : null}
      </label>
      <div
        className={cx(
          boxClass(Boolean(error)),
          "flex flex-wrap items-center gap-1.5 py-1.5 focus-within:border-brand-primary focus-within:shadow-focus",
          disabled && "bg-surface-page",
        )}
        onMouseDown={(e) => {
          if (disabled) return;
          if (e.target !== input.current) {
            e.preventDefault();
            input.current?.focus();
            setOpen(true);
          }
        }}
      >
        {props.multiple
          ? chosen.map((v) => {
              const text = byValue.get(v)?.label ?? v;
              return (
                <span
                  key={v}
                  className="inline-flex max-w-full items-center gap-1 rounded-full bg-brand-primary-soft py-0.5 pr-1 pl-2.5 text-body-sm text-fg-primary"
                >
                  <span className="truncate">{text}</span>
                  <button
                    type="button"
                    aria-label={UI.combobox.remove(text)}
                    disabled={disabled}
                    onClick={() => props.onChange(props.value.filter((x) => x !== v))}
                    className="inline-flex size-6 items-center justify-center rounded-full text-fg-secondary hover:bg-surface-card hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
                  >
                    <IconX size={14} />
                  </button>
                </span>
              );
            })
          : null}
        <input
          ref={input}
          id={id}
          role="combobox"
          aria-expanded={open && !disabled}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          aria-required={required || undefined}
          autoComplete="off"
          disabled={disabled}
          placeholder={placeholder}
          value={query ?? (props.multiple ? "" : selectedLabel)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(e.target.value.trim() ? 0 : -1);
          }}
          onFocus={() => {
            if (!disabled) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className="min-w-24 flex-1 bg-transparent py-1 text-body text-fg-primary outline-none placeholder:text-fg-muted"
        />
        {!props.multiple && props.value && !disabled ? (
          <button
            type="button"
            aria-label={UI.combobox.clear}
            onClick={() => {
              props.onChange(null);
              setQuery("");
              input.current?.focus();
            }}
            className="inline-flex size-7 items-center justify-center rounded-full text-fg-muted hover:bg-surface-page hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <IconX size={14} />
          </button>
        ) : null}
        <IconChevronDown size={16} className="shrink-0 text-fg-muted" aria-hidden />
      </div>
      {helper ? (
        <p id={`${id}-help`} className="text-caption text-fg-muted">
          {helper}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-caption text-status-danger-text">
          {error}
        </p>
      ) : null}
      <div
        hidden={!open || disabled}
        className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-line-default bg-surface-card p-1 shadow-dropdown"
      >
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          aria-multiselectable={props.multiple || undefined}
        >
          {rows.map((row, i) => {
            const heading = row.group && row.group !== lastGroup ? row.group : null;
            lastGroup = row.group;
            const selected = row.kind === "option" && chosen.includes(row.option.value);
            return (
              <li key={row.kind === "option" ? row.option.value : "__create"} role="presentation">
                {heading ? (
                  <p
                    aria-hidden
                    className="px-3 pt-2 pb-1 text-micro tracking-wide text-fg-muted uppercase"
                  >
                    {heading}
                  </p>
                ) : null}
                <div
                  id={`${id}-opt-${i}`}
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setActive(i)}
                  onClick={() => pick(row)}
                  className={cx(
                    "flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-body text-fg-primary",
                    i === active && "bg-surface-tile ring-1 ring-line-default",
                  )}
                >
                  {row.kind === "create" ? (
                    <>
                      <IconPlus size={16} className="text-brand-primary-text" aria-hidden />
                      <span className="font-semibold text-brand-primary-text">
                        {UI.combobox.create(row.query)}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate">
                        <Highlighted text={row.option.label} ranges={row.match.ranges} />
                      </span>
                      {row.option.meta ? (
                        <span className="shrink-0 text-caption text-fg-muted">
                          {row.option.meta}
                        </span>
                      ) : null}
                      {selected ? (
                        <IconCheck
                          size={16}
                          className="shrink-0 text-brand-primary-text"
                          aria-hidden
                        />
                      ) : null}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {note ? (
          <p
            aria-hidden
            className={cx("px-3 py-2 text-fg-muted", empty ? "text-body-sm" : "text-caption")}
          >
            {note}
          </p>
        ) : null}
      </div>
      {/* Always in the page (outside the popup, which is hidden while closed), so the note is
          announced when it appears (review of #2374). */}
      <p role="status" className="sr-only">
        {note}
      </p>
    </div>
  );
}
