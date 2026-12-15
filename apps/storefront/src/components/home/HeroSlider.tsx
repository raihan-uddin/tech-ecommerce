"use client";

import { cx } from "@technova/ui";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

/**
 * The slide tabs of Hero A (Figma 198:20): a 52 px bar along the bottom of the slider, the active
 * tab with a 3 px top border. Every slide is server-rendered; this only switches which one shows.
 * No auto-rotation: slides change when the shopper picks a tab. Tablet and phone show the first
 * slide only (TT-01, M01), so the tabs are desktop only.
 */
export function HeroSlider({
  label,
  tabs,
  slides,
  className,
  tabsBelow,
}: {
  /** Accessible name of the tab list. */
  label: string;
  tabs: string[];
  slides: ReactNode[];
  className?: string;
  /** The tab bar under the slides instead of over their bottom edge (artwork must stay clear). */
  tabsBelow?: boolean;
}) {
  const id = useId();
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const many = slides.length > 1;

  function onKey(e: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const to =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? tabs.length - 1
          : step
            ? (active + step + tabs.length) % tabs.length
            : null;
    if (to === null) return;
    e.preventDefault();
    setActive(to);
    refs.current[to]?.focus();
  }

  return (
    <div className={cx("relative", className)}>
      {slides.map((slide, i) => (
        <div
          key={i}
          id={`${id}-panel-${i}`}
          {...(many ? { role: "tabpanel", "aria-labelledby": `${id}-tab-${i}` } : {})}
          // Below lg only the first slide shows; on desktop the picked one.
          className={cx(
            // Tabs below: the panel is as tall as its slide. `h-full` would make it as tall as the
            // whole slider (a grid cell stretched to the row), reserving the tab bar's height
            // twice: an empty strip under the slide, the bar pushed out of the box.
            !tabsBelow && "h-full",
            i !== active && "lg:hidden",
            i > 0 && "max-lg:hidden",
          )}
        >
          {slide}
        </div>
      ))}
      {many ? (
        <div
          role="tablist"
          aria-label={label}
          onKeyDown={onKey}
          className={cx(
            "flex h-13 bg-overlay max-lg:hidden",
            !tabsBelow && "absolute inset-x-0 bottom-0",
          )}
        >
          {tabs.map((tab, i) => (
            <button
              key={i}
              ref={(el) => {
                refs.current[i] = el;
              }}
              id={`${id}-tab-${i}`}
              type="button"
              role="tab"
              aria-selected={i === active}
              aria-controls={`${id}-panel-${i}`}
              tabIndex={i === active ? 0 : -1}
              onClick={() => setActive(i)}
              className={cx(
                "min-w-0 flex-1 border-t-3 px-2 text-body focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
                i === active
                  ? "border-brand-accent font-semibold text-fg-inverse"
                  : "border-transparent font-medium text-fg-inverse-subtle hover:text-fg-inverse",
              )}
            >
              {tab}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
