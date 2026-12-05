"use client";

import { formatNumber, formatPrice } from "@technova/ui";
import { IconChevronRight, IconRefresh, IconX } from "@technova/ui/icons";
import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SearchSuggestions } from "../../app/api/search/suggest/route.ts";

export interface SearchSuggestLabels {
  /** Accessible name of the panel. */
  panel: string;
  recent: string;
  /** "Remove {q}" with {q} filled in per row. */
  removeRecent: string;
  categories: string;
  products: string;
  /** "See all {n} results for “{q}”". */
  seeAll: string;
  empty: string;
  callForPrice: string;
}

const RECENT_KEY = "tn_recent_searches";
const RECENT_MAX = 5;
const MIN_QUERY = 2;
/** Wait after the last keystroke before asking (issue 162). */
const DEBOUNCE_MS = 150;

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(values, k) ? values[k]! : m));

function readRecent(): string[] {
  try {
    const list: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list)
      ? list.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

function writeRecent(list: string[]) {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    // Private mode or a full store: recent searches are a convenience only.
  }
}

const heading = "text-caption font-semibold tracking-wide text-fg-muted uppercase";
const activeRow = "data-active:bg-surface-page";

/**
 * The header's search field with its suggestions panel (T-04 198:5037; phones M05 27:15325):
 * recent searches (kept in this browser only), matching categories, the first products and
 * "See all N results". A combobox: arrow keys move through the rows, Enter opens the chosen one
 * (or submits the form), Esc closes. On desktop the panel hangs under the search bar with the
 * bar's own left and right edges, its two columns in Figma's 300:480 ratio; on phones and tablets
 * it fills the screen below the field. Without JS the field is a plain search input.
 */
export function SearchSuggest({
  id,
  locale,
  searchPath,
  placeholder,
  compact,
  labels,
}: {
  id: string;
  locale: string;
  /** The results page, e.g. "/search" or "/bn/search". */
  searchPath: string;
  placeholder: string;
  /** The phone and tablet header's field. */
  compact: boolean;
  labels: SearchSuggestLabels;
}) {
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [data, setData] = useState<(SearchSuggestions & { q: string }) | null>(null);
  const [active, setActive] = useState(-1);
  const [box, setBox] = useState<{ left: number; bottom: number; width: number } | null>(null);
  const term = q.replace(/\s+/g, " ").trim();

  // A search that is run is remembered, newest first.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const remember = () => {
      const value = (input.current?.value ?? "").replace(/\s+/g, " ").trim();
      if (value) writeRecent([value, ...readRecent().filter((r) => r !== value)]);
    };
    form.addEventListener("submit", remember);
    return () => form.removeEventListener("submit", remember);
  }, []);

  useEffect(() => {
    if (term.length < MIN_QUERY) {
      setData(null);
      return;
    }
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/search/suggest?${new URLSearchParams({ q: term, locale })}`, {
        signal: abort.signal,
      })
        .then((res) => (res.ok ? (res.json() as Promise<SearchSuggestions>) : null))
        .then((body) => {
          if (body) setData({ ...body, q: term });
        })
        .catch(() => {
          // Aborted by the next keystroke, or offline: the panel keeps what it has.
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [term, locale]);

  // Where the panel goes: under the whole search form (the field's rounded bar).
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = (input.current?.form ?? input.current)?.getBoundingClientRect();
      if (r) setBox({ left: r.left, bottom: r.bottom, width: r.width });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, { passive: true });
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place);
    };
  }, [open]);

  const results = data && data.q === term ? data : null;
  const searchHref = (value: string) => `${searchPath}?${new URLSearchParams({ q: value })}`;
  const matchingRecent = recent.filter((r) => r.toLowerCase().includes(term.toLowerCase()));
  // The rows in keyboard order.
  const rows = [
    ...matchingRecent.map((r) => ({ key: `r:${r}`, href: searchHref(r) })),
    ...(results?.categories ?? []).map((c) => ({ key: `c:${c.href}`, href: c.href })),
    ...(results?.products ?? []).map((p) => ({ key: `p:${p.href}`, href: p.href })),
    ...(results?.total ? [{ key: "all", href: searchHref(term) }] : []),
  ];
  const index = (key: string) => rows.findIndex((r) => r.key === key);
  const optionId = (key: string) => `${listId}-${index(key)}`;
  const show = open && box !== null && (rows.length > 0 || results !== null);
  const row = (key: string) => ({
    id: optionId(key),
    role: "option" as const,
    "aria-selected": index(key) === active,
    ...(index(key) === active ? { "data-active": "" } : {}),
    tabIndex: -1,
  });

  const removeRecent = (value: string) => {
    const next = recent.filter((r) => r !== value);
    setRecent(next);
    writeRecent(next);
    setActive(-1);
  };

  return (
    <>
      <input
        ref={input}
        id={id}
        name="q"
        type="search"
        required
        autoComplete="off"
        enterKeyHint="search"
        placeholder={placeholder}
        role="combobox"
        aria-expanded={show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={show && active >= 0 ? `${listId}-${active}` : undefined}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(-1);
          setOpen(true);
        }}
        onFocus={() => {
          setRecent(readRecent());
          setOpen(true);
        }}
        onBlur={(e) => {
          // Focus moving into the panel (a row's remove button) keeps it open.
          if (!panel.current?.contains(e.relatedTarget)) setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // The first Esc closes the panel and keeps the text; a second one clears the field.
            if (show) e.preventDefault();
            setOpen(false);
            setActive(-1);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            if (!rows.length) return;
            e.preventDefault();
            setOpen(true);
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((a) => (a + step + rows.length + (a < 0 && step < 0 ? 1 : 0)) % rows.length);
          } else if (e.key === "Delete" && show && rows[active]?.key.startsWith("r:")) {
            e.preventDefault();
            removeRecent(rows[active].key.slice(2));
          } else if (e.key === "Enter" && show && active >= 0 && rows[active]) {
            e.preventDefault();
            window.location.assign(rows[active].href);
          }
        }}
        className="min-h-11 w-full min-w-0 bg-transparent text-body text-fg-primary outline-none placeholder:text-fg-muted"
      />
      {/* Announces that suggestions arrived, or that there are none (WCAG 4.1.3; review of #980).
          Always rendered, outside the listbox, so screen readers pick up each change. */}
      <span role="status" className="sr-only">
        {show && results
          ? results.total
            ? fill(labels.seeAll, { n: formatNumber(results.total), q: term })
            : labels.empty
          : ""}
      </span>
      {show
        ? createPortal(
            <div
              ref={panel}
              id={listId}
              role="listbox"
              aria-label={labels.panel}
              // Keep the field focused while a row is pressed, so the panel does not close first.
              onMouseDown={(e) => e.preventDefault()}
              style={
                compact
                  ? { top: box.bottom + 8 }
                  : { left: box.left, top: box.bottom + 6, width: box.width }
              }
              className={
                compact
                  ? "fixed inset-x-0 bottom-0 z-50 flex flex-col gap-4 overflow-y-auto bg-surface-card p-4"
                  : "fixed z-50 flex overflow-hidden rounded-card border border-line-default bg-surface-card shadow-dropdown"
              }
            >
              {matchingRecent.length || results?.categories.length ? (
                <div
                  className={
                    compact
                      ? "flex flex-col gap-2"
                      : "flex min-w-0 flex-1 basis-75 flex-col gap-1 border-e border-line-default p-4"
                  }
                >
                  {matchingRecent.length ? (
                    <>
                      <p className={heading}>{labels.recent}</p>
                      {matchingRecent.map((r) => (
                        <div key={r} className="flex items-center">
                          <a
                            {...row(`r:${r}`)}
                            href={searchHref(r)}
                            className={`flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-sm px-1 text-body text-fg-primary hover:bg-surface-page md:min-h-8 ${activeRow}`}
                          >
                            <IconRefresh size={14} className="shrink-0 text-fg-muted" />
                            <span className="truncate">{r}</span>
                          </a>
                          {/* A listbox holds options only, so this is a pointer shortcut;
                              with a keyboard, Delete on the row does the same. */}
                          <button
                            type="button"
                            aria-hidden="true"
                            tabIndex={-1}
                            title={fill(labels.removeRecent, { q: r })}
                            onClick={() => removeRecent(r)}
                            className="flex size-11 shrink-0 items-center justify-center rounded-sm text-fg-muted hover:text-fg-primary md:size-8"
                          >
                            <IconX size={12} />
                          </button>
                        </div>
                      ))}
                    </>
                  ) : null}
                  {results?.categories.length ? (
                    <>
                      <p className={`${heading} ${matchingRecent.length ? "mt-2" : ""}`}>
                        {labels.categories}
                      </p>
                      {results.categories.map((c) => (
                        <a
                          key={c.href}
                          {...row(`c:${c.href}`)}
                          href={c.href}
                          className={`flex min-h-11 items-center justify-between gap-2 rounded-sm px-1 text-body text-fg-primary hover:bg-surface-page md:min-h-6 ${activeRow}`}
                        >
                          <span className="truncate">{c.name}</span>
                          <span className="shrink-0 text-fg-muted">{formatNumber(c.count)}</span>
                        </a>
                      ))}
                    </>
                  ) : null}
                </div>
              ) : null}
              {results ? (
                <div
                  className={
                    compact
                      ? "flex flex-col gap-2"
                      : "flex min-w-0 flex-1 basis-120 flex-col gap-1 p-4"
                  }
                >
                  <p className={heading}>{labels.products}</p>
                  {results.products.length ? (
                    results.products.map((p) => (
                      <a
                        key={p.href}
                        {...row(`p:${p.href}`)}
                        href={p.href}
                        className={`flex h-15 items-center gap-3 rounded-sm p-2 hover:bg-surface-page ${activeRow}`}
                      >
                        <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-line-default bg-surface-card">
                          {p.image ? (
                            <Image
                              src={p.image}
                              alt=""
                              width={88}
                              height={88}
                              sizes="44px"
                              unoptimized={p.image.endsWith(".svg")}
                              className="size-full object-contain"
                            />
                          ) : null}
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-body text-fg-primary">{p.title}</span>
                          <span className="text-body font-semibold text-brand-accent-text">
                            {p.price === null ? labels.callForPrice : formatPrice(p.price)}
                          </span>
                        </span>
                      </a>
                    ))
                  ) : (
                    <p className="py-2 text-body text-fg-secondary">{labels.empty}</p>
                  )}
                  {results.total ? (
                    <a
                      {...row("all")}
                      href={searchHref(term)}
                      className={`flex min-h-11 items-center gap-1.5 self-start rounded-sm px-2 text-body font-semibold text-brand-primary-text hover:bg-surface-page md:min-h-10 ${activeRow}`}
                    >
                      {fill(labels.seeAll, { n: formatNumber(results.total), q: term })}
                      <IconChevronRight size={14} />
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>,
            // Inside the header landmark (page content must sit in a landmark); fixed, so the
            // header's own layout does not clip or move it.
            input.current?.closest("header") ?? document.body,
          )
        : null}
    </>
  );
}
