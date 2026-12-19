"use client";

import { Button, Tabs } from "@technova/ui";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

export interface HomeTabItem {
  id: string;
  label: string;
  /** Rendered with the page ("All"); the others load when a shopper is about to open them. */
  panel?: ReactNode;
  /** The tab's "View all" link, also offered without JavaScript (the tabs need it). */
  more?: { href: string; label: string };
}

export interface HomeTabsLabels {
  /** The tab list's name. */
  list: string;
  loading: string;
  error: string;
  retry: string;
}

type Load = (ids: string[]) => Promise<Record<string, ReactNode> | null>;
type Entry = { state: "loading" } | { state: "error" } | { state: "done"; panel: ReactNode };

/**
 * The home product tabs (issue 1449). "All" is server-rendered with the page; a category tab's
 * cards come from `load` (a server action bound to the page's locale, reading cached rows only)
 * the first time a shopper points at, focuses or touches its tab, or when the tab list scrolls
 * into view, and are kept for the rest of the visit. Until then the panel holds a placeholder of
 * the size of the panel last shown (no layout shift), busy for assistive technology; a failed
 * load offers Retry.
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
  const asked = useRef(new Set<string>());
  const root = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();

  const fetchTabs = useCallback(
    (ids: string[]) => {
      const wanted = ids.filter((id) => !asked.current.has(id));
      if (!wanted.length) return;
      for (const id of wanted) asked.current.add(id);
      setEntries((e) => ({
        ...e,
        ...Object.fromEntries(wanted.map((id) => [id, { state: "loading" }])),
      }));
      load(wanted)
        .then((panels) => {
          // A tab without its panel failed: it may be asked again (Retry, or opening it).
          for (const id of wanted) if (!panels || !(id in panels)) asked.current.delete(id);
          setEntries((e) => {
            const next = { ...e };
            for (const id of wanted) {
              next[id] =
                panels && id in panels ? { state: "done", panel: panels[id] } : { state: "error" };
            }
            return next;
          });
        })
        .catch(() => {
          for (const id of wanted) asked.current.delete(id);
          setEntries((e) => ({
            ...e,
            ...Object.fromEntries(wanted.map((id) => [id, { state: "error" }])),
          }));
        });
    },
    [load],
  );
  const lazy = items.filter((t) => t.panel === undefined).map((t) => t.id);

  // The tab list scrolled into view (it is not shown on phones, so they never load them).
  useEffect(() => {
    const ids = items.filter((t) => t.panel === undefined).map((t) => t.id);
    const list = root.current?.querySelector('[role="tablist"]');
    if (!list || !ids.length) return;
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((s) => s.isIntersecting)) {
        observer.disconnect();
        fetchTabs(ids);
      }
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [fetchTabs, items]);

  /** The tab a pointer, focus or touch is on, from Tabs' ids ("…-tab-<id>"). */
  const intent = (target: EventTarget) => {
    const tab = (target as Element).closest?.('[role="tab"]');
    const id = tab?.id.split("-tab-").pop();
    if (id && lazy.includes(id)) fetchTabs([id]);
  };

  const placeholder = (id: string) => {
    const entry = entries[id];
    if (entry?.state === "done") return entry.panel;
    if (entry?.state === "error") {
      return (
        <div
          className="flex flex-col items-center justify-center gap-3 text-center"
          style={height ? { minHeight: height } : undefined}
        >
          <p role="alert" className="text-body text-fg-secondary">
            {labels.error}
          </p>
          <Button variant="secondary" onClick={() => fetchTabs([id])}>
            {labels.retry}
          </Button>
        </div>
      );
    }
    return (
      <div
        aria-busy="true"
        className="animate-pulse rounded-card bg-surface-card motion-reduce:animate-none"
        style={height ? { minHeight: height } : undefined}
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
          fetchTabs([id].filter((x) => lazy.includes(x)));
        }}
        items={items.map((t) => ({
          id: t.id,
          label: t.label,
          panel: t.panel ?? placeholder(t.id),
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
