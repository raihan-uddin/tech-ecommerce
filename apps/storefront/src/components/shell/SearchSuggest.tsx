"use client";

import { formatNumber, formatPrice } from "@technova/ui";
import { IconChevronLeft, IconChevronRight, IconRefresh, IconX } from "@technova/ui/icons";
import Image from "next/image";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RECENT_SEARCHES_KEY } from "../../lib/recent-searches.ts";
import { normaliseSuggestQuery } from "../../lib/suggest-query.ts";
import type { SearchSuggestions } from "../../app/api/search/suggest/route.ts";
import { NoPhoto } from "../product/NoPhoto.tsx";

export interface SearchSuggestLabels {
  /** Accessible name of the panel. */
  panel: string;
  recent: string;
  /** "Remove {q}" with {q} filled in per row. */
  removeRecent: string;
  categories: string;
  /** Brands with results (index only). */
  brands: string;
  /** Before a query: the biggest categories. */
  popular: string;
  products: string;
  /** "See all {n} results for “{q}”". */
  seeAll: string;
  empty: string;
  callForPrice: string;
  /** After a price per metre ("/ m"): cables sold by length. */
  perMetre: string;
  /** The phone overlay's back arrow. */
  close: string;
  /** The phone overlay's x in the field. */
  clear: string;
}

const RECENT_MAX = 5;
const MIN_QUERY = 2;
/** Wait after the last keystroke before asking (issue 162). */
const DEBOUNCE_MS = 150;
/** Below md the panel is a full-screen overlay (M05 27:15325). */
const PHONE = "(width < 48rem)";
/** Marks the history entry the overlay adds, so the browser's Back closes it. */
const OVERLAY_STATE = "tnSearchOverlay";

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(values, k) ? values[k]! : m));

function readRecent(): string[] {
  try {
    const list: unknown = JSON.parse(window.localStorage.getItem(RECENT_SEARCHES_KEY) ?? "[]");
    return Array.isArray(list)
      ? list.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

function writeRecent(list: string[]) {
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    // Private mode or a full store: recent searches are a convenience only.
  }
}

const heading = "text-caption font-semibold text-fg-muted uppercase";
// T-04: the chosen row is tinted (the left column and the phone overlay are surface-page).
const activeRow = "hover:bg-brand-primary-soft data-active:bg-brand-primary-soft";

/**
 * The header's search field with its suggestions panel (T-04 198:5037; phones M05 27:15325):
 * recent searches (kept in this browser only), matching categories and brands, the first products
 * and "See all N results"; before a query, the shop's biggest categories. A combobox: arrow keys move through the rows, Enter opens the chosen one
 * (or submits the form), Esc closes. On desktop the panel hangs under the search bar with the
 * bar's own left and right edges, its two columns in Figma's 300:480 ratio; on tablets it fills the
 * screen below the field. On phones a tap on the field opens a full-screen overlay (issue 981):
 * the field moves to the top beside a back arrow, the rest of the page is inert, and the back
 * arrow, Esc or the browser's Back close it (a blur does not: on iOS, dismissing the keyboard
 * blurs the field). Without JS the field is a plain search input.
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
  /** Before a query: the biggest categories (asked once, when the panel first opens). */
  const [popular, setPopular] = useState<SearchSuggestions["popular"] | null>(null);
  const [active, setActive] = useState(-1);
  const [box, setBox] = useState<{ left: number; bottom: number; width: number } | null>(null);
  // The phone overlay: `overlay` draws it; `entry` says its history entry is still ours to pop.
  const [overlay, setOverlay] = useState(false);
  const entry = useRef(false);
  /** Set while focus is put back in the field, so that does not open the panel again. */
  const quiet = useRef(false);
  const term = q.replace(/\s+/g, " ").trim();
  const searchHref = (value: string) => `${searchPath}?${new URLSearchParams({ q: value })}`;

  const openPanel = () => {
    setOpen(true);
    if (!compact || entry.current || !window.matchMedia(PHONE).matches) return;
    entry.current = true;
    setOverlay(true);
    window.history.pushState({ ...window.history.state, [OVERLAY_STATE]: true }, "");
  };
  const closePanel = () => {
    setActive(-1);
    // The overlay closes when its history entry is left (the popstate handler below).
    if (entry.current) {
      entry.current = false;
      window.history.back();
    } else setOpen(false);
  };
  /** Leaving from the overlay replaces its history entry, so Back skips it. */
  const go = (url: string) =>
    entry.current ? window.location.replace(url) : window.location.assign(url);

  // A search that is run is remembered, newest first.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const remember = (e: SubmitEvent) => {
      const value = (input.current?.value ?? "").replace(/\s+/g, " ").trim();
      if (!value) return;
      writeRecent([value, ...readRecent().filter((r) => r !== value)]);
      if (entry.current) {
        e.preventDefault();
        window.location.replace(`${searchPath}?${new URLSearchParams({ q: value })}`);
      }
    };
    form.addEventListener("submit", remember);
    return () => form.removeEventListener("submit", remember);
  }, [searchPath]);

  // While the phone overlay is open: the form sits at the top of the screen (the header styles
  // `data-overlay`), everything outside the form and the panel is inert, the page does not
  // scroll, and leaving the overlay's history entry closes it with focus back in the field.
  useLayoutEffect(() => {
    if (!overlay) return;
    const field = input.current;
    const form = field?.form;
    if (!field || !form) return;
    form.setAttribute("data-overlay", "");
    const madeInert: Element[] = [];
    for (let node: Element = form; node.parentElement && node !== document.body;) {
      const parent: Element = node.parentElement;
      for (const sibling of parent.children) {
        if (
          sibling === node ||
          sibling === panel.current ||
          sibling.hasAttribute("inert") ||
          sibling.hasAttribute("data-toast-region")
        )
          continue;
        sibling.setAttribute("inert", "");
        madeInert.push(sibling);
      }
      node = parent;
    }
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onPop = () => {
      entry.current = false;
      setOverlay(false);
      setOpen(false);
      setActive(-1);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      form.removeAttribute("data-overlay");
      for (const el of madeInert) el.removeAttribute("inert");
      document.body.style.overflow = overflow;
      // Focus goes back to the field without opening the panel again.
      quiet.current = true;
      field.focus();
      quiet.current = false;
    };
  }, [overlay]);

  useEffect(() => {
    if (!open || popular) return;
    const abort = new AbortController();
    fetch(`/api/search/suggest?${new URLSearchParams({ locale })}`, { signal: abort.signal })
      .then((res) => (res.ok ? (res.json() as Promise<SearchSuggestions>) : null))
      .then((body) => setPopular(body?.popular ?? []))
      .catch(() => {
        // Aborted or offline: no popular categories.
      });
    return () => abort.abort();
  }, [open, popular, locale]);

  useEffect(() => {
    if (term.length < MIN_QUERY) {
      setData(null);
      return;
    }
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(
        `/api/search/suggest?${new URLSearchParams({ q: normaliseSuggestQuery(term), locale })}`,
        {
          signal: abort.signal,
        },
      )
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
  // Space above a group's heading: T-04 16 px on desktop, M05 16 px with the overlay's 8 px gap.
  const groupGap = compact ? "mt-2" : "mt-3";
  const matchingRecent = recent.filter((r) => r.toLowerCase().includes(term.toLowerCase()));
  // Before a query (or one letter): the biggest categories, as a place to start.
  const starters = term.length < MIN_QUERY ? (popular ?? []) : [];
  // The rows in keyboard order.
  const rows = [
    ...matchingRecent.map((r) => ({ key: `r:${r}`, href: searchHref(r) })),
    ...(results?.categories ?? []).map((c) => ({ key: `c:${c.href}`, href: c.href })),
    ...(results?.brands ?? []).map((b) => ({ key: `b:${b.href}`, href: b.href })),
    ...starters.map((c) => ({ key: `s:${c.href}`, href: c.href })),
    ...(results?.products ?? []).map((p) => ({ key: `p:${p.href}`, href: p.href })),
    ...(results?.total ? [{ key: "all", href: searchHref(term) }] : []),
  ];
  const index = (key: string) => rows.findIndex((r) => r.key === key);
  const optionId = (key: string) => `${listId}-${index(key)}`;
  const listed = rows.length > 0 || results !== null;
  // The overlay is drawn as soon as it opens; the other panels wait for something to list.
  const show = open && (overlay || (box !== null && listed));
  const expanded = show && listed;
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
      {overlay ? (
        <button
          type="button"
          aria-label={labels.close}
          onClick={closePanel}
          className="fixed top-[calc(env(safe-area-inset-top)+--spacing(1))] left-[calc(env(safe-area-inset-left)+--spacing(1.25))] flex size-11 items-center justify-center rounded-md text-fg-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
        >
          <IconChevronLeft size={22} />
        </button>
      ) : null}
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
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(-1);
          openPanel();
        }}
        onFocus={() => {
          if (quiet.current) return;
          setRecent(readRecent());
          openPanel();
        }}
        // A tap on the field that kept focus after the phone overlay closed opens it again.
        onClick={() => {
          if (compact && !open) openPanel();
        }}
        onBlur={(e) => {
          // Focus moving into the panel (a row's remove button) keeps it open, and the phone
          // overlay has its own close control.
          if (!entry.current && !panel.current?.contains(e.relatedTarget)) setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // The first Esc closes the panel and keeps the text; a second one clears the field.
            if (show) e.preventDefault();
            closePanel();
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            if (!rows.length) return;
            e.preventDefault();
            openPanel();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((a) => (a + step + rows.length + (a < 0 && step < 0 ? 1 : 0)) % rows.length);
          } else if (e.key === "Delete" && show && rows[active]?.key.startsWith("r:")) {
            e.preventDefault();
            removeRecent(rows[active].key.slice(2));
          } else if (e.key === "Enter" && show && active >= 0 && rows[active]) {
            e.preventDefault();
            go(rows[active].href);
          }
        }}
        className={`min-h-11 w-full min-w-0 bg-transparent text-body text-ellipsis text-fg-primary outline-none placeholder:text-fg-muted ${
          // The overlay draws its own x (M05), also where the browser has none.
          overlay ? "[&::-webkit-search-cancel-button]:appearance-none" : ""
        }`}
      />
      {overlay && q ? (
        <button
          type="button"
          aria-label={labels.clear}
          onClick={() => {
            setQ("");
            setActive(-1);
            input.current?.focus();
          }}
          className="tap-target flex size-4 shrink-0 items-center justify-center rounded-sm text-fg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <IconX size={16} />
        </button>
      ) : null}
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
              // An empty overlay (nothing typed, no recent searches) is not a list yet.
              role={listed ? "listbox" : undefined}
              aria-label={listed ? labels.panel : undefined}
              // Keep the field focused while a row is pressed, so the panel does not close first.
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                const link = (e.target as Element).closest("a");
                if (!link || !entry.current || e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                go(link.href);
              }}
              style={
                overlay || !box
                  ? undefined
                  : compact
                    ? { top: box.bottom + 8 }
                    : { left: box.left, top: box.bottom + 6, width: box.width }
              }
              className={
                overlay
                  ? "fixed inset-0 z-50 flex flex-col gap-4 overflow-y-auto bg-surface-page pt-[calc(env(safe-area-inset-top)+--spacing(16))] pr-[max(--spacing(4),env(safe-area-inset-right))] pb-[max(--spacing(4),env(safe-area-inset-bottom))] pl-[max(--spacing(4),env(safe-area-inset-left))]"
                  : compact
                    ? "fixed inset-x-0 bottom-0 z-50 flex flex-col gap-4 overflow-y-auto bg-surface-card p-4"
                    : "fixed z-50 flex overflow-hidden rounded-card border border-line-default bg-surface-card shadow-dropdown"
              }
            >
              {matchingRecent.length ||
              results?.categories.length ||
              results?.brands.length ||
              starters.length ? (
                <div
                  className={
                    compact
                      ? "flex flex-col gap-2"
                      : "flex min-w-0 flex-1 basis-75 flex-col gap-1 bg-surface-page p-4"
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
                            className={`flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-sm px-1 text-body text-fg-secondary md:min-h-8 ${activeRow}`}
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
                      <p className={`${heading} ${matchingRecent.length ? groupGap : ""}`}>
                        {labels.categories}
                      </p>
                      {results.categories.map((c) => (
                        <a
                          key={c.href}
                          {...row(`c:${c.href}`)}
                          href={c.href}
                          className={`flex min-h-11 items-center justify-between gap-2 rounded-sm px-1 text-body text-brand-primary-text md:min-h-6 ${activeRow}`}
                        >
                          <span className="truncate">{c.name}</span>
                          <span className="shrink-0 text-fg-muted">{formatNumber(c.count)}</span>
                        </a>
                      ))}
                    </>
                  ) : null}
                  {results?.brands.length ? (
                    <>
                      <p className={`${heading} ${groupGap}`}>{labels.brands}</p>
                      {results.brands.map((b) => (
                        <a
                          key={b.href}
                          {...row(`b:${b.href}`)}
                          href={b.href}
                          className={`flex min-h-11 items-center justify-between gap-2 rounded-sm px-1 text-body text-brand-primary-text md:min-h-6 ${activeRow}`}
                        >
                          <span className="truncate">{b.name}</span>
                          <span className="shrink-0 text-fg-muted">{formatNumber(b.count)}</span>
                        </a>
                      ))}
                    </>
                  ) : null}
                  {starters.length ? (
                    <>
                      <p className={`${heading} ${matchingRecent.length ? groupGap : ""}`}>
                        {labels.popular}
                      </p>
                      {starters.map((c) => (
                        <a
                          key={c.href}
                          {...row(`s:${c.href}`)}
                          href={c.href}
                          className={`flex min-h-11 items-center gap-2 rounded-sm px-1 text-body text-brand-primary-text md:min-h-6 ${activeRow}`}
                        >
                          <span className="truncate">{c.name}</span>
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
                        className={`flex min-h-15 items-center gap-3 rounded-md p-2 ${activeRow}`}
                      >
                        <span
                          className={`flex shrink-0 items-center justify-center overflow-hidden bg-surface-card ${
                            overlay ? "size-12 rounded-md" : "size-11 rounded-sm"
                          }`}
                        >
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
                          ) : (
                            // No photo yet: the same placeholder as the product cards.
                            <NoPhoto iconSize={20} />
                          )}
                        </span>
                        <span className="flex min-w-0 flex-col">
                          {/* Two lines: similar models differ at the end of the name. */}
                          <span
                            lang={p.lang}
                            className={`line-clamp-2 text-fg-primary ${overlay ? "text-caption font-semibold" : "text-body font-medium"}`}
                          >
                            {p.title}
                          </span>
                          <span className="text-body font-semibold text-brand-accent-text">
                            {p.price === null ? labels.callForPrice : formatPrice(p.price)}
                            {p.price !== null && p.perMetre ? (
                              <span className="font-normal text-fg-secondary">
                                {" "}
                                {labels.perMetre}
                              </span>
                            ) : null}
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
                      className={`flex min-h-11 items-center gap-1.5 self-start rounded-sm px-2 text-body font-semibold text-brand-primary-text md:min-h-10 ${activeRow}`}
                    >
                      {fill(labels.seeAll, { n: formatNumber(results.total), q: term })}
                      <IconChevronRight size={14} />
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>,
            // Inside the field's landmark, the header or (home hero B) the main content (page
            // content must sit in a landmark); fixed, so that layout does not clip or move it.
            input.current?.closest("header, main") ?? document.body,
          )
        : null}
    </>
  );
}
