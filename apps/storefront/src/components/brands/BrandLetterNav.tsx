"use client";

import { cx } from "@technova/ui";
import { useEffect, useState } from "react";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export interface BrandLetter {
  letter: string;
  href: string;
  /** Accessible name, for example "Brands starting with D". */
  name: string;
  /** A letter with no brands is text, not a jump link. */
  enabled: boolean;
}

/**
 * The All Brands A–Z bar (F-09 252:44112). One track, the letter in view filled.
 * Below the desktop header it sticks to the top and scrolls sideways (no mobile frame;
 * issue 166). The current letter follows the group nearest the top of the page.
 */
export function BrandLetterNav({ label, letters }: { label: string; letters: BrandLetter[] }) {
  const first = letters.find((item) => item.enabled)?.letter ?? "";
  const [current, setCurrent] = useState(first);

  useEffect(() => {
    const root = document.getElementById("main");
    if (!root) return;
    let frame = 0;
    const mark = () => {
      // Past this line, a group counts as the one the reader is in. Clears the sticky bar.
      const line = 96;
      const groups = [...root.querySelectorAll<HTMLElement>("[data-brand-group]")].filter(
        (el) => !el.hidden,
      );
      if (!groups.length) return;
      let chosen = groups[0]!;
      for (const el of groups) {
        if (el.getBoundingClientRect().top - line <= 0) chosen = el;
        else break;
      }
      const letter = chosen.dataset.brandGroup;
      if (letter) setCurrent(letter);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(mark);
    };
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    document.getElementById("brand-search")?.addEventListener("input", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      document.getElementById("brand-search")?.removeEventListener("input", schedule);
    };
  }, []);

  return (
    <nav
      aria-label={label}
      className="w-full min-w-0 overflow-x-hidden max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:bg-surface-page max-lg:py-2"
    >
      <ul className="flex w-full min-w-0 gap-0.5 overflow-x-auto overscroll-x-contain rounded-lg border border-line-default bg-surface-card px-1.5 py-1.5">
        {letters.map((item) => {
          const on = item.enabled && item.letter === current;
          return (
            <li key={item.letter} data-brand-letter={item.letter} className="shrink-0">
              {item.enabled ? (
                <a
                  href={item.href}
                  aria-label={item.name}
                  aria-current={on ? "location" : undefined}
                  onClick={() => setCurrent(item.letter)}
                  className={cx(
                    "flex size-11 items-center justify-center rounded-md text-body font-medium lg:size-8",
                    on ? "bg-brand-primary text-brand-on-primary" : "text-fg-primary",
                    focusRing,
                  )}
                >
                  <span aria-hidden="true">{item.letter}</span>
                </a>
              ) : (
                <span className="flex size-11 items-center justify-center rounded-md text-body text-fg-muted lg:size-8">
                  <span className="sr-only">{item.name}, </span>
                  {item.letter}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
