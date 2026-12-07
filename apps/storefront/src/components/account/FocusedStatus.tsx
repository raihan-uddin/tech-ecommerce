"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A status line that takes focus when it appears: after a form removes the row that had focus,
 * keyboard and screen-reader users land here instead of at the top of the page (issue 925).
 */
export function FocusedStatus({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <p ref={ref} role="status" tabIndex={-1} className={className}>
      {children}
    </p>
  );
}
