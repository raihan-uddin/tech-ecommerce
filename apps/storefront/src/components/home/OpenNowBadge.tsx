"use client";

import { useEffect, useState } from "react";
import type { OpeningHours } from "../../lib/data/settings.ts";
import { openState, type OpenState } from "../../lib/open-state.ts";

/**
 * "Open now" / "Closed now" in Dhaka time. Computed in the browser after the page loads, so the
 * cached (revalidated) home page is never wrong about the time of day; nothing shows before that
 * and when the hours cannot tell.
 */
export function OpenNowBadge({
  hours,
  openLabel,
  closedLabel,
}: {
  hours: OpeningHours[];
  openLabel: string;
  closedLabel: string;
}) {
  const [state, setState] = useState<OpenState | null>(null);
  useEffect(() => {
    const tick = () => setState(openState(hours, new Date()));
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, [hours]);
  if (!state || state.kind === "unknown") return null;
  const open = state.kind === "open";
  return (
    <span
      role="status"
      data-testid="open-now"
      className={
        open
          ? "inline-flex w-fit items-center gap-1.5 rounded-full bg-status-success-soft px-2.5 py-0.5 text-caption font-semibold text-status-success-text"
          : "inline-flex w-fit items-center gap-1.5 rounded-full bg-surface-page px-2.5 py-0.5 text-caption font-semibold text-fg-secondary"
      }
    >
      <span
        aria-hidden="true"
        className={
          open ? "size-2 rounded-full bg-status-success-text" : "size-2 rounded-full bg-fg-muted"
        }
      />
      {open ? openLabel : closedLabel}
    </span>
  );
}
