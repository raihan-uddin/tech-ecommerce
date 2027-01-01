"use client";

import { cx, formatNumber } from "@technova/ui";
import { PRODUCTS } from "../../lib/messages.ts";
import { needChips, toggleNeed, type Need } from "../../lib/products-list.ts";

const T = PRODUCTS.needs;

/**
 * "Needs work" (issue 2367): one toggle chip per gap, with how many products in this search have
 * it. Several combine (all must hold). Only chips the overview counts are drawn.
 */
export function NeedsWorkChips({
  counts,
  active,
  onChange,
}: {
  counts: Partial<Record<string, number>>;
  active: readonly Need[];
  onChange: (needs: Need[]) => void;
}) {
  const chips = needChips(counts);
  if (!chips.length) return null;
  return (
    <div role="group" aria-label={T.label} className="flex flex-wrap items-center gap-2">
      <span aria-hidden className="text-body-sm font-medium text-fg-secondary">
        {T.label}
      </span>
      {chips.map(({ need, count }) => {
        const on = active.includes(need);
        return (
          <button
            key={need}
            type="button"
            aria-pressed={on}
            title={T.help[need]}
            onClick={() => onChange(toggleNeed(active, need))}
            className={cx(
              "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-body-sm font-medium max-lg:min-h-11",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
              on
                ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                : "border-line-default bg-surface-card text-fg-secondary hover:text-fg-primary",
            )}
          >
            {T.chips[need]} <span className={on ? "" : "text-fg-muted"}>{formatNumber(count)}</span>
          </button>
        );
      })}
    </div>
  );
}
