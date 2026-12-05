"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The category intro (Figma 198:1888): one line (two on phones, so the products stay near the
 * top) with "Read more", opened in place. The whole text is always in the HTML, and "Read more"
 * appears only when the text is actually cut off.
 */
export function ReadMore({
  text,
  more,
  less,
  testId,
}: {
  text: string;
  more: string;
  less: string;
  testId?: string;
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
  }, [open]);
  return (
    <div className="flex items-end gap-2 max-md:flex-col max-md:items-start max-md:gap-0">
      <p
        ref={ref}
        data-testid={testId}
        className={`min-w-0 text-body leading-5.5 text-fg-secondary ${open ? "" : "line-clamp-2 md:line-clamp-1"}`}
      >
        {text}
      </p>
      {cut || open ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="tap-target shrink-0 rounded-xs text-body font-medium whitespace-nowrap text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {open ? less : more}
        </button>
      ) : null}
    </div>
  );
}
