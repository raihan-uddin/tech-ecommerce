"use client";

import { cx, Toggle } from "@technova/ui";
import { IconPrinter, IconTrash, IconX } from "@technova/ui/icons";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { comparePath } from "../../lib/compare.ts";
import { getCompare, loadCompare, setCompare } from "../../lib/compare-store.ts";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const toolButton = cx(
  "inline-flex min-h-11 items-center gap-1.5 rounded-button border border-line-default bg-surface-card px-3 text-body font-medium text-fg-secondary hover:text-fg-primary md:min-h-9",
  focus,
);

/** "/compare" or "/bn/compare" + the list's query. */
const pageHref = (prefix: string, ids: readonly string[]) =>
  `${prefix}${comparePath(ids).replace(/^\/compare/, "")}`;

/**
 * The compare page's frame (T-05 198:5863, M12 30:15438; issue 193): the title, the toolbar
 * (highlight differences, share, print, clear all) and the table. The page is built from
 * `?ids=`; this keeps the browser's list in step with it: opening a link makes it the shopper's
 * list, and `/compare` without ids opens the stored list. The rows that differ are tinted while
 * "Highlight differences only" is on (`data-highlight`, read by the rows).
 */
export function CompareView({
  ids,
  prefix,
  heading,
  share,
  labels,
  children,
}: {
  ids: readonly string[];
  prefix: string;
  heading: ReactNode;
  /** The Share button (server-rendered with the page's link). */
  share: ReactNode;
  labels: { differencesOnly: string; print: string; clearAll: string };
  children: ReactNode;
}) {
  const router = useRouter();
  const [highlight, setHighlight] = useState(true);

  useEffect(() => {
    if (ids.length) {
      setCompare(ids);
      return;
    }
    const stored = getCompare() ?? loadCompare();
    if (stored.length) router.replace(pageHref(prefix, stored));
  }, [ids, prefix, router]);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        {heading}
        {ids.length ? (
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Toggle
              label={labels.differencesOnly}
              checked={highlight}
              onChange={(e) => setHighlight(e.currentTarget.checked)}
              className="me-2"
            />
            {share}
            <button type="button" onClick={() => window.print()} className={toolButton}>
              <IconPrinter size={16} />
              {labels.print}
            </button>
            <button
              type="button"
              onClick={() => {
                setCompare([]);
                router.push(prefix);
              }}
              className={toolButton}
            >
              <IconTrash size={16} />
              {labels.clearAll}
            </button>
          </div>
        ) : null}
      </div>
      <div data-highlight={highlight} className="group/compare">
        {children}
      </div>
    </>
  );
}

/** The × over a product's column: takes it out of the list and reloads the page without it. */
export function CompareRemove({
  id,
  ids,
  prefix,
  label,
}: {
  id: string;
  ids: readonly string[];
  prefix: string;
  label: string;
}) {
  const router = useRouter();
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => {
        const next = ids.filter((x) => x !== id);
        setCompare(next);
        router.push(pageHref(prefix, next));
      }}
      className={cx(
        "absolute end-0 top-0 flex size-11 items-center justify-center rounded-full text-fg-secondary hover:text-fg-primary print:hidden md:size-8",
        focus,
      )}
    >
      <span className="flex size-6 items-center justify-center rounded-full border border-line-default bg-surface-card">
        <IconX size={14} />
      </span>
    </button>
  );
}

export { pageHref };
