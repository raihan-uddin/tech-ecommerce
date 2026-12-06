"use client";

import { useState, type ReactNode } from "react";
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
  children,
}: {
  request: LoadMoreRequest;
  total: number;
  label: string;
  busyLabel: string;
  errorLabel: string;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cursor, setCursor] = useState({
    page: request.state.page,
    limit: request.state.limit,
    total,
  });
  const [grid, setGrid] = useState<ReactNode>(null);
  const next = nextLoadMore(cursor);

  return (
    <>
      {grid ?? children}
      {next ? (
        <div className="flex flex-col items-start gap-2">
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
                  setGrid(result.grid);
                  setCursor({ page: result.page, limit: result.limit, total: result.total });
                  const heading = document.getElementById("listing-heading");
                  if (heading) heading.textContent = result.showing;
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
