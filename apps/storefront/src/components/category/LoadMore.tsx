"use client";

import { formatNumber } from "@technova/ui";
import { useState, type ReactNode } from "react";
import { useListingPending } from "../listing/useListingNav.ts";
import { loadMoreGrid } from "../../lib/actions/load-more.tsx";
import {
  loadMoreHref,
  nextLoadMore,
  replaceListingHistory,
  type LoadMoreRequest,
} from "../../lib/catalog/load-more.ts";

/**
 * Load more on a category listing (issue 742). The grid becomes the next window and the URL is
 * updated with history.replaceState, so Back and reload keep that page and limit.
 */
export function ListingLoadMore({
  request,
  total,
  label,
  busyLabel,
  errorLabel,
  showingLabel,
  children,
}: {
  request: LoadMoreRequest;
  total: number;
  label: string;
  busyLabel: string;
  errorLabel: string;
  /** "Showing {shown} of {total}" (category.loadMoreShowing). */
  showingLabel: string;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cursor, setCursor] = useState({
    page: request.state.page,
    limit: request.state.limit,
    total,
  });
  // Page 2 and on append to what is shown; the first page grows its page size (a superset).
  const [grids, setGrids] = useState<ReactNode[]>([]);
  const [shown, setShown] = useState(() => pageCount(cursor));
  const next = nextLoadMore(cursor);

  return (
    <>
      {grids.length ? grids : children}
      {total > 0 ? (
        <div className="flex flex-col items-start gap-2">
          <p data-testid="load-more-showing" className="text-body-sm text-fg-secondary">
            {showingLabel
              .replace("{shown}", formatNumber(Math.min(shown, total)))
              .replace("{total}", formatNumber(total))}
          </p>
          {next ? (
            <button
              type="button"
              data-testid="load-more"
              disabled={pending}
              aria-busy={pending}
              className="tap-target inline-flex min-h-11 items-center justify-center rounded-md border border-line-default bg-surface-card px-4 text-body font-semibold text-fg-primary hover:border-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60"
              onClick={() => {
                const step = next;
                void (async () => {
                  setPending(true);
                  setFailed(false);
                  try {
                    const result = await loadMoreGrid({
                      ...request,
                      state: { ...request.state, page: step.page, limit: step.limit },
                    });
                    if (!result) {
                      setFailed(true);
                      return;
                    }
                    const append = step.page > 1;
                    setGrids((prev) =>
                      append ? [...(prev.length ? prev : [children]), result.grid] : [result.grid],
                    );
                    setShown((n) => (append ? n + pageCount(result) : pageCount(result)));
                    setCursor({ page: result.page, limit: result.limit, total: result.total });
                    const heading = document.getElementById("listing-heading");
                    if (heading && !append) heading.textContent = result.showing;
                    const limitSelect =
                      document.querySelector<HTMLSelectElement>('select[name="limit"]');
                    if (limitSelect) limitSelect.value = String(result.limit);
                    replaceListingHistory(
                      window.history,
                      loadMoreHref(window.location.href, {
                        page: result.page,
                        limit: result.limit,
                      }),
                    );
                  } catch (err) {
                    console.error("load more failed", err);
                    setFailed(true);
                  } finally {
                    setPending(false);
                  }
                })();
              }}
            >
              {pending ? busyLabel : label}
            </button>
          ) : null}
          {failed ? (
            <p role="alert" className="text-body-sm text-status-danger-text">
              {errorLabel}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** How many products the window `page` of `limit` holds. */
function pageCount(c: { page: number; limit: number; total: number }): number {
  return Math.max(0, Math.min(c.limit, c.total - (c.page - 1) * c.limit));
}

/** The results grid, dimmed while a filter, sort or page-size change is loading. */
export function ListingBusy({ children }: { children: ReactNode }) {
  const pending = useListingPending();
  return (
    <div
      aria-busy={pending}
      className={
        pending
          ? "opacity-50 transition-opacity motion-reduce:transition-none"
          : "transition-opacity"
      }
      data-testid="listing-results"
    >
      {children}
    </div>
  );
}
