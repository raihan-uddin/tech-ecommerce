"use client";

import { Button, ButtonLink, Tabs } from "@technova/ui";
import { useCallback, useRef, useState, type ReactNode } from "react";

export interface HomeTabItem {
  id: string;
  label: string;
  /** Rendered with the page ("All"); the others load when a shopper is about to open them. */
  panel?: ReactNode;
  /** The tab's "View all" link: also offered without JavaScript, and when its cards fail to load. */
  more?: { href: string; label: string };
}

export interface HomeTabsLabels {
  /** The tab list's name. */
  list: string;
  loading: string;
  error: string;
  retry: string;
}

/** Loads one tab's panel (a server action bound to the page's locale). */
type Load = (ids: [string]) => Promise<Record<string, ReactNode> | null>;
type Entry = { state: "loading" } | { state: "error" } | { state: "done"; panel: ReactNode };

/**
 * The home product tabs (issue 1449). "All" is server-rendered with the page; a category tab's
 * cards come from `load` (a server action reading cached rows only), one tab per call, the first
 * time a shopper points at, focuses or touches that tab, or opens it, and are kept for the rest
 * of the visit. Until then the panel holds a placeholder of the size of the panel last shown (no
 * layout shift), busy for assistive technology. A failed load says so when its tab is open (the
 * alert is added then, so it is announced), with Retry and the category's "View all" link.
 */
export function HomeTabs({
  items,
  load,
  labels,
}: {
  items: readonly HomeTabItem[];
  load: Load;
  labels: HomeTabsLabels;
}) {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [selected, setSelected] = useState(items[0]?.id);
  const asked = useRef(new Set<string>());
  const root = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const lazy = new Set(items.filter((t) => t.panel === undefined).map((t) => t.id));

  const fetchTab = useCallback(
    (id: string) => {
      if (asked.current.has(id)) return;
      asked.current.add(id);
      setEntries((e) => ({ ...e, [id]: { state: "loading" } }));
      const fail = () => {
        // It may be asked again: Retry, or opening or pointing at the tab again.
        asked.current.delete(id);
        setEntries((e) => ({ ...e, [id]: { state: "error" } }));
      };
      load([id])
        .then((panels) => {
          if (panels && id in panels) {
            setEntries((e) => ({ ...e, [id]: { state: "done", panel: panels[id] } }));
          } else {
            fail();
          }
        })
        .catch(fail);
    },
    [load],
  );

  /** The tab a pointer, focus or touch is on (Tabs marks each with `data-tab-id`). */
  const intent = (target: EventTarget) => {
    const id = (target as Element).closest?.<HTMLElement>("[data-tab-id]")?.dataset.tabId;
    if (id && lazy.has(id)) fetchTab(id);
  };

  const placeholder = (item: HomeTabItem) => {
    const entry = entries[item.id];
    if (entry?.state === "done") return entry.panel;
    const size = height ? { minHeight: height } : undefined;
    if (entry?.state === "error") {
      return (
        <div className="flex flex-col items-center justify-center gap-3 text-center" style={size}>
          {/* Added when the tab is open, so screen readers announce it. */}
          {selected === item.id ? (
            <p role="alert" className="text-body text-fg-secondary">
              {labels.error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-center gap-3">
            <Button variant="secondary" onClick={() => fetchTab(item.id)}>
              {labels.retry}
            </Button>
            {item.more ? (
              <ButtonLink href={item.more.href} variant="secondary">
                {item.more.label}
              </ButtonLink>
            ) : null}
          </div>
        </div>
      );
    }
    return (
      <div
        aria-busy="true"
        className="animate-pulse rounded-card bg-surface-card motion-reduce:animate-none"
        style={size}
      >
        <span className="sr-only">{labels.loading}</span>
      </div>
    );
  };

  return (
    <div
      ref={root}
      onPointerOverCapture={(e) => intent(e.target)}
      onFocusCapture={(e) => intent(e.target)}
      onTouchStartCapture={(e) => intent(e.target)}
    >
      <Tabs
        variant="chip"
        label={labels.list}
        onChange={(id) => {
          // Keep the size of the panel on screen for a tab still loading.
          const shown = root.current?.querySelector<HTMLElement>(
            '[role="tabpanel"]:not([hidden]) > *',
          );
          if (shown) setHeight(shown.getBoundingClientRect().height);
          setSelected(id);
          if (lazy.has(id)) fetchTab(id);
        }}
        items={items.map((t) => ({
          id: t.id,
          label: t.label,
          panel: t.panel ?? placeholder(t),
        }))}
      />
      {/* Without JavaScript only "All" shows: each category is one link away. */}
      <noscript>
        <ul className="flex flex-wrap gap-x-4 gap-y-2 pt-4">
          {items.flatMap((t) =>
            t.more
              ? [
                  <li key={t.id}>
                    <a href={t.more.href} className="text-body text-brand-primary-text underline">
                      {t.more.label}
                    </a>
                  </li>,
                ]
              : [],
          )}
        </ul>
      </noscript>
    </div>
  );
}
