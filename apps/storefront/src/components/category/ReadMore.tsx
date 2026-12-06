"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Clamped category copy with "Read more", opened in place. The whole text is always in the HTML,
 * and the button appears only when the text is actually cut off.
 *
 * Default (Figma 198:1888, the header intro): one line from md, two on phones, button beside the
 * text. `lines={2}` (Figma 198:2083, below the grid) keeps two lines at every width and, with
 * `stacked`, puts the button under the text.
 */
export function ReadMore({
  text,
  more,
  less,
  testId,
  lines = 1,
  stacked = false,
}: {
  text: string;
  more: string;
  less: string;
  testId?: string;
  /** Desktop line clamp. 1 is the header intro; 2 is the block below the grid. */
  lines?: 1 | 2;
  /** Button under the paragraph (198:2084) instead of beside it. */
  stacked?: boolean;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const p = ref.current;
    if (!p || open) return;
    const check = () => setCut(p.scrollHeight > p.clientHeight);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(p);
    return () => observer.disconnect();
  }, [open, text, lines]);
  const clamp = open ? "" : lines === 2 ? "line-clamp-2" : "line-clamp-2 md:line-clamp-1";
  return (
    <div
      className={
        stacked
          ? "flex flex-col items-start gap-2.5"
          : "flex items-end gap-2 max-md:flex-col max-md:items-start max-md:gap-0"
      }
    >
      <p
        ref={ref}
        data-testid={testId}
        className={
          lines === 2
            ? `w-full min-w-0 text-body text-fg-secondary ${clamp}`
            : `min-w-0 text-body leading-5.5 text-fg-secondary ${clamp}`
        }
      >
        {text}
      </p>
      {cut || open ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`tap-target shrink-0 rounded-xs text-body font-medium whitespace-nowrap text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${stacked ? "self-start" : ""}`}
        >
          {open ? less : more}
        </button>
      ) : null}
    </div>
  );
}
