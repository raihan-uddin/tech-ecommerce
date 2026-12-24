"use client";

import { formatNumber, ProductCardSkeleton } from "@technova/ui";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { loadMoreGrid } from "../../lib/actions/load-more.tsx";
import { notify, settle } from "../../lib/safe-action.ts";
import {
  loadMoreHref,
  nextLoadMore,
  replaceListingHistory,
  type LoadMoreRequest,
} from "../../lib/catalog/load-more.ts";
import { useListingPending } from "../listing/useListingNav.ts";

/** Batches that load by themselves when the end of the list nears; then the button takes over. */
const AUTO_LOADS = 2;

/**
 * Hybrid loading on a category listing: when the end of the list comes within 600 px the next
 * page loads by itself, at most twice per visit; after that (and after any error) only the button
 * loads. Pages 2 and on append to the grid; the URL becomes `?upto=N` with history.replaceState,
 * so a reload or Back shows everything loaded so far. The page links stay in the HTML for
 * crawlers (`?page=N`, each self-canonical).
 */
export function ListingLoadMore({
  request,
  total,
  label,
  busyLabel,
  retryLabel,
  errorLabel,
  showingLabel,
  loadedLabel,
  children,
}: {
  request: LoadMoreRequest;
  total: number;
  label: string;
  busyLabel: string;
  retryLabel: string;
  errorLabel: string;
  /** "Showing {shown} of {total}" (category.loadMoreShowing). */
  showingLabel: string;
  /** "Loaded {n} more products" for screen readers (category.loadMoreLoaded). */
  loadedLabel: string;
  children: ReactNode;
}) {
  const { limit } = request.state;
  // What the server rendered: pages 1..upto, or the single page asked for.
  const first = request.state.upto > 1 ? request.state.upto : request.state.page;
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(first);
  const [shown, setShown] = useState(() =>
    request.state.upto > 1
      ? Math.min(request.state.upto * limit, total)
      : Math.max(0, Math.min(limit, total - (request.state.page - 1) * limit)),
  );
  const [grids, setGrids] = useState<ReactNode[]>([]);
  const [announce, setAnnounce] = useState("");
  const sentinel = useRef<HTMLDivElement>(null);
  const autoLoads = useRef(0);
  const busy = useRef(false);
  const next = nextLoadMore({ page, limit, total });

  const load = useCallback(async () => {
    if (!next || busy.current) return;
    busy.current = true;
    setPending(true);
    setFailed(false);
    try {
      const result = await settle(
        () =>
          loadMoreGrid({
            ...request,
            state: { ...request.state, page: next.page, upto: 1 },
          }),
        () => null,
        // Nothing is typed here, but the shopper is reading: the page does not reload by itself.
        () => {
          notify("staleShort");
          return false;
        },
      );
      if (!result) {
        setFailed(true);
        return;
      }
      setGrids((prev) => [...prev, result.grid]);
      setShown((n) => n + result.count);
      setPage(result.page);
      setAnnounce(loadedLabel.replace("{n}", formatNumber(result.count)));
      replaceListingHistory(
        window.history,
        loadMoreHref(window.location.href, { upto: result.page }),
      );
    } catch (err) {
      console.error("load more failed", err);
      setFailed(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, [next, request, loadedLabel]);

  // The first AUTO_LOADS times the end of the list comes near: load without a click.
  const loadRef = useRef(load);
  loadRef.current = load;
  const autoLeft = autoLoads.current < AUTO_LOADS;
  const pageRef = useRef(page);
  pageRef.current = page;
  const hasNext = next !== null;
  useEffect(() => {
    const el = sentinel.current;
    const armedAt = page;
    if (!el || !hasNext || failed || !autoLeft || typeof IntersectionObserver === "undefined")
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        // A notice queued before a load finished must not start another one.
        if (busy.current || pageRef.current !== armedAt || autoLoads.current >= AUTO_LOADS) return;
        autoLoads.current += 1;
        void loadRef.current();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
    // Re-armed after each load (page changes), so a still-visible end triggers the next one.
  }, [hasNext, failed, autoLeft, page]);

  const rows = request.state.view === "list" ? 1 : 3;
  return (
    <>
      {/* One wrapper from the start: the first page's grid is not remounted by the first load. */}
      <div className="flex flex-col gap-3">
        {children}
        {grids}
      </div>
      {pending ? (
        <ul
          aria-hidden="true"
          data-testid="load-more-skeleton"
          className={
            "[overflow-anchor:none] " +
            (rows === 1
              ? "grid grid-cols-1 gap-3"
              : "grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-2.5")
          }
        >
          {Array.from({ length: rows }, (_, i) => (
            <li key={i} className={i === 2 ? "max-md:hidden" : undefined}>
              <ProductCardSkeleton />
            </li>
          ))}
        </ul>
      ) : null}
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
      {total > 0 ? (
        // No scroll anchoring here: appended products must push this block down, not keep it on
        // screen, or the end of the list would stay near and load again at once.
        <div className="flex flex-col items-start gap-2 [overflow-anchor:none]">
          <p data-testid="load-more-showing" className="text-body-sm text-fg-secondary">
            {showingLabel
              .replace("{shown}", formatNumber(Math.min(shown, total)))
              .replace("{total}", formatNumber(total))}
          </p>
          {next ? (
            <>
              {/* Watched for the automatic loads; the button is always there for the rest. */}
              <div ref={sentinel} aria-hidden="true" />
              <button
                type="button"
                data-testid="load-more"
                disabled={pending}
                aria-busy={pending}
                className="tap-target inline-flex min-h-11 items-center justify-center rounded-md border border-line-default bg-surface-card px-4 text-body font-semibold text-fg-primary hover:border-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60"
                onClick={() => void load()}
              >
                {pending ? busyLabel : failed ? retryLabel : label}
              </button>
            </>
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
