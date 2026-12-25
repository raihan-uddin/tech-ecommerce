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
  clear,
  seeAll,
  children,
}: {
  title: string;
  /** Short text on the button; `label` is its full accessible name. */
  clear: { text: string; label: string };
  /** "See all": the /recently-viewed page (issue 1070). */
  seeAll: { href: string; label: string };
  children: ReactNode;
}) {
  const [visible, setVisible] = useState(true);
  if (!visible) return null;
  return (
    <section aria-labelledby="recent-heading" className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <SectionTitle id="recent-heading" title={title} className="min-w-0 flex-1" />
        <a
          href={seeAll.href}
          data-testid="recent-see-all"
          className="tap-target shrink-0 rounded-xs text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {seeAll.label}
        </a>
        <button
          type="button"
          aria-label={clear.label}
          data-testid="clear-history"
          className="tap-target shrink-0 rounded-xs text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          onClick={() => {
            const { cookie } = clearHistoryResult(window.location.protocol === "https:");
            document.cookie = cookie;
            setVisible(false);
          }}
        >
          {clear.text}
        </button>
      </div>
      {children}
    </section>
  );
}
