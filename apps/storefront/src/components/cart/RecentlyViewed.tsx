"use client";

import { SectionTitle } from "@technova/ui";
import { useState, type ReactNode } from "react";
import { clearHistoryResult } from "../../lib/recently-viewed.ts";

/**
 * Recently viewed row with Clear history (issue 141). The parent omits this for a first-time
 * visitor, so the empty state does not reserve height. Clearing expires the cookie and removes
 * the row.
 */
export function RecentlyViewed({
  title,
  clearLabel,
  children,
}: {
  title: string;
  clearLabel: string;
  children: ReactNode;
}) {
  const [visible, setVisible] = useState(true);
  if (!visible) return null;
  return (
    <section aria-labelledby="recent-heading" className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <SectionTitle id="recent-heading" title={title} className="min-w-0 flex-1" />
        <button
          type="button"
          data-testid="clear-history"
          className="tap-target shrink-0 rounded-xs text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          onClick={() => {
            const { cookie } = clearHistoryResult(window.location.protocol === "https:");
            document.cookie = cookie;
            setVisible(false);
          }}
        >
          {clearLabel}
        </button>
      </div>
      {children}
    </section>
  );
}
