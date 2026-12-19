"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx.ts";

export interface TabItem {
  id: string;
  label: ReactNode;
  panel: ReactNode;
}

export interface TabsProps {
  items: readonly TabItem[];
  /**
   * Figma 47:19537: Underline or Pill; Chip = the rounded filter chips above the home product
   * rows (198:217); Card = the product page tabs: filled pills in their own card from tablet up
   * (T-03 198:3466), small rounded chips on phones (TM-03 198:11014). Card panels bring their
   * own card.
   */
  variant?: "underline" | "pill" | "chip" | "card";
  /** Accessible name of the tab list. */
  label: string;
  defaultTab?: string;
  /** Controlled selection. */
  value?: string;
  onChange?: (id: string) => void;
  /** Content between the tab list and the panels, shown with every tab (T-03 198:3479). */
  afterList?: ReactNode;
  className?: string;
}

/**
 * WAI-ARIA tabs (automatic activation): one tab stop, arrow keys move and
 * select, Home/End jump. All panels are rendered (inactive ones `hidden`), so
 * content passed as a panel stays in the HTML for SEO. A caller may pass a
 * placeholder instead and fill it later: the home product tabs load a
 * category's cards when a shopper is about to open it (issue 1449), and those
 * products stay linked from their category pages, the menu and the sitemap.
 * Client component.
 */
export function Tabs({
  items,
  variant = "underline",
  label,
  defaultTab,
  value,
  onChange,
  afterList,
  className,
}: TabsProps) {
  const base = useId();
  const [inner, setInner] = useState(defaultTab ?? items[0]?.id);
  const wanted = value ?? inner;
  // Fall back to the first tab when the requested id does not exist.
  const selected = items.some((t) => t.id === wanted) ? wanted : items[0]?.id;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const select = (i: number) => {
    const item = items[(i + items.length) % items.length];
    if (!item) return;
    if (value === undefined) setInner(item.id);
    onChange?.(item.id);
    refs.current[(i + items.length) % items.length]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const map: Record<string, number> = {
      ArrowRight: i + 1,
      ArrowLeft: i - 1,
      Home: 0,
      End: items.length - 1,
    };
    const next = map[e.key];
    if (next === undefined) return;
    e.preventDefault();
    select(next);
  };

  return (
    <div className={className}>
      <div
        role="tablist"
        aria-label={label}
        className={cx(
          "flex overflow-x-auto",
          variant === "underline"
            ? "gap-6 border-b border-line-default"
            : variant === "chip"
              ? // Padding keeps the focus ring inside the scroll container; the negative margin
                // keeps the chips on the content edge (198:217).
                "-m-0.5 gap-2 p-0.5"
              : variant === "card"
                ? // Phones: the padding keeps the chips' 44 px hit area inside the scroll
                  // container. Tablet up: a card with 8 px padding around the pills.
                  "-my-2.5 gap-2 py-2.5 md:my-0 md:gap-1 md:rounded-card md:border md:border-line-default md:bg-surface-card md:p-2"
                : "w-fit gap-1.5 rounded-lg bg-surface-page p-1.5",
        )}
      >
        {items.map((t, i) => {
          const active = t.id === selected;
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${base}-tab-${t.id}`}
              data-tab-id={t.id}
              aria-selected={active}
              aria-controls={`${base}-panel-${t.id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => select(i)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cx(
                "shrink-0 whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
                // 44 px on touch layouts (issue 761): real size, as the list scrolls; the card
                // variant keeps Figma's size and widens the hit area instead.
                variant === "card" ? "tap-target" : "text-body max-lg:min-h-11 max-lg:min-w-11",
                variant === "chip" ? "font-medium" : "font-semibold",
                variant === "card"
                  ? cx(
                      "rounded-full border px-2.5 py-1.25 text-micro max-md:leading-3.5 md:rounded-md md:border-0 md:px-4.5 md:py-2.5 md:text-body md:font-semibold",
                      active
                        ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                        : "border-line-default bg-surface-card text-fg-secondary hover:text-fg-primary",
                    )
                  : null,
                variant === "card"
                  ? null
                  : variant === "underline"
                    ? cx(
                        "-mb-px border-b-2 py-2.5",
                        active
                          ? "border-brand-primary text-brand-primary-text"
                          : "border-transparent text-fg-secondary hover:text-fg-primary",
                      )
                    : variant === "chip"
                      ? cx(
                          "rounded-full border px-4 py-2",
                          active
                            ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                            : "border-line-default bg-surface-card text-fg-secondary hover:text-fg-primary",
                        )
                      : cx(
                          "rounded-md px-4 py-2.5",
                          active
                            ? "bg-surface-card text-fg-primary shadow-card"
                            : "text-fg-secondary hover:text-fg-primary",
                        ),
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {afterList}
      {items.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`${base}-panel-${t.id}`}
          aria-labelledby={`${base}-tab-${t.id}`}
          hidden={t.id !== selected}
          tabIndex={0}
          className={cx(
            "focus-visible:outline-2 focus-visible:outline-focus-ring",
            variant === "card" ? "pt-3 md:pt-6" : "pt-4",
          )}
        >
          {t.panel}
        </div>
      ))}
    </div>
  );
}
