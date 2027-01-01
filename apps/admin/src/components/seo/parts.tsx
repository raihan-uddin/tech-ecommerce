"use client";

import { cx, formatNumber } from "@technova/ui";
import type { ReactNode } from "react";
import { ApiError } from "../../lib/api-state.ts";
import { SEO_CENTER } from "../../lib/messages.ts";
import { pageRange } from "../../lib/seo-center.ts";
import { pillClass } from "../ui/index.ts";

/** Pieces the SEO & growth cards share (issue 587). */
export const LINK =
  "font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export function Pill({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full px-2.5 py-1 text-caption font-semibold whitespace-nowrap",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A card's Save refused: one of our sentences, never the API's text. */
export function saveErrorText(e: unknown): string {
  if (e instanceof ApiError && e.status === 400) return SEO_CENTER.saveErrors.invalid;
  if (e instanceof ApiError && e.state === "forbidden") return SEO_CENTER.saveErrors.forbidden;
  return SEO_CENTER.saveErrors.failed;
}

/** "1–50 of 120" with Previous and Next, for the lists paged by offset. */
export function Pager({
  offset,
  shown,
  count,
  size,
  onOffset,
}: {
  offset: number;
  shown: number;
  count: number;
  size: number;
  onOffset: (offset: number) => void;
}) {
  if (count <= size) return null;
  const r = pageRange(offset, shown, count);
  const T = SEO_CENTER.paging;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-body-sm text-fg-secondary">
        {T.range(formatNumber(r.from), formatNumber(r.to), formatNumber(r.count))}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className={pillClass("secondary")}
          disabled={offset === 0}
          onClick={() => onOffset(Math.max(0, offset - size))}
        >
          {T.previous}
        </button>
        <button
          type="button"
          className={pillClass("secondary")}
          disabled={offset + size >= count}
          onClick={() => onOffset(offset + size)}
        >
          {T.next}
        </button>
      </div>
    </div>
  );
}
