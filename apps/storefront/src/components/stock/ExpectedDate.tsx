"use client";

import { cx } from "@technova/ui";
import { useSyncExternalStore, type ReactNode } from "react";
import { isExpected } from "../../lib/catalog/expected-date.ts";

const never = () => () => {};

/**
 * "Expected around {date}" (issue 319), already translated by the server (`children`). The
 * server renders it only while the date has not passed; a cached copy of that HTML can outlive
 * the date (ADR 0006: ISR and the edge serve one copy to everyone), so the browser checks again
 * after hydration, against today in Bangladesh, and hides a promise that is over. Hidden, it
 * keeps its place: nothing on the page moves.
 */
export function ExpectedDate({
  date,
  className,
  children,
}: {
  /** `YYYY-MM-DD`. */
  date: string;
  className?: string;
  children: ReactNode;
}) {
  // The server snapshot is "shown" (the server decided that), so hydration always matches.
  const live = useSyncExternalStore(
    never,
    () => isExpected(date),
    () => true,
  );
  return (
    <span data-testid="expected-date" className={cx(className, !live && "invisible")}>
      {children}
    </span>
  );
}
