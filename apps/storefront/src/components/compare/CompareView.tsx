"use client";

import { Checkbox, cx, Toggle } from "@technova/ui";
import { IconChevronLeft, IconPrinter, IconTrash, IconX } from "@technova/ui/icons";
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
 *
 * Phones (M12 30:15438) get their own layout: a compact header ("‹ Compare (2)" and the share
 * icon), the product cards, a "Show differences only" checkbox (the same switch) and the specs
 * as stacked rows. Tablets and desktops keep the table (T-05 198:5863).
 */
export function CompareView({
  ids,
  prefix,
  home,
  heading,
  share,
  phone,
  labels,
  children,
}: {
  ids: readonly string[];
  prefix: string;
  /** Where "‹" goes when the page was opened directly (a shared link): the home page. */
  home: string;
  heading: ReactNode;
  /** The Share button (server-rendered with the page's link). */
  share: ReactNode;
  /** Phones: the header's share icon, the product cards and the stacked spec rows. */
  phone?: { share: ReactNode; cards: ReactNode; rows: ReactNode };
  labels: {
    differencesOnly: string;
    print: string;
    clearAll: string;
    /** "Compare (2)" */
    phoneTitle: string;
    /** "Show differences only" */
    phoneDifferences: string;
    back: string;
  };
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
      {ids.length && phone ? (
        <div className="-my-2 flex items-center gap-1 md:hidden print:hidden">
          <button
            type="button"
            aria-label={labels.back}
            onClick={() => (window.history.length > 1 ? router.back() : router.push(home))}
            className={cx(
              "-ms-3 flex size-11 items-center justify-center rounded-full text-fg-primary hover:bg-surface-page",
              focus,
            )}
          >
            <IconChevronLeft size={20} />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-h3 font-semibold text-fg-primary">
            {labels.phoneTitle}
          </h1>
          {phone.share}
        </div>
      ) : null}
      <div
        className={cx(
          "flex flex-wrap items-end justify-between gap-4",
          ids.length > 0 && phone && "max-md:hidden print:flex",
        )}
      >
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
      <div data-highlight={highlight} className="group/compare flex flex-col gap-5">
        {ids.length && phone ? (
          <div data-testid="compare-phone" className="flex flex-col gap-3 md:hidden print:hidden">
            {phone.cards}
            <Checkbox
              label={labels.phoneDifferences}
              checked={highlight}
              onChange={(e) => setHighlight(e.currentTarget.checked)}
              className="text-body text-fg-secondary"
            />
            {phone.rows}
          </div>
        ) : null}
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
