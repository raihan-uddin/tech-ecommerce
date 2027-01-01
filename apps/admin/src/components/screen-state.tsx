"use client";

import { Button, EmptyState as UiEmptyState, Skeleton } from "@technova/ui";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ApiError, type ApiState } from "../lib/api-state.ts";
import { SCREEN_STATES } from "../lib/messages.ts";

/**
 * The states every R1 screen shares (issue 2310), in the card of the drawn screens (B06, A10).
 * No frame draws them: the look follows those cards and packages/ui.
 */
const CARD = "rounded-tile border border-line-default bg-surface-card p-6 shadow-card";

export function LoadingState() {
  return (
    <div role="status" className={`${CARD} flex flex-col gap-3`}>
      <span className="sr-only">{SCREEN_STATES.loading}</span>
      <Skeleton className="h-6 w-1/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className={CARD}>
      <UiEmptyState title={title} description={description} action={action} />
    </div>
  );
}

/** One sentence for the person, never the API's own text. */
export function ErrorState({ state, onRetry }: { state: ApiState; onRetry?: () => void }) {
  const text = SCREEN_STATES[state];
  const action = "action" in text ? text.action : null;
  return (
    <div role="alert" className={`${CARD} flex flex-col items-start gap-2`}>
      <h2 className="text-h3 text-fg-primary">{text.title}</h2>
      <p className="text-body text-fg-secondary">{text.body}</p>
      {action && onRetry ? (
        <Button variant="secondary" className="mt-2" onClick={onRetry}>
          {action}
        </Button>
      ) : null}
    </div>
  );
}

/** Loading, error and empty for one query; `children` draws the data. */
export function QueryView<T>({
  query,
  isEmpty,
  empty,
  children,
}: {
  query: UseQueryResult<T>;
  isEmpty?: (data: T) => boolean;
  empty?: { title: string; description?: string };
  children: (data: T) => ReactNode;
}) {
  // A Retry after an error shows loading until the new answer.
  if (query.isPending || (query.isError && query.isFetching)) return <LoadingState />;
  if (query.isError) {
    const state = query.error instanceof ApiError ? query.error.state : "error";
    return <ErrorState state={state} onRetry={() => void query.refetch()} />;
  }
  if (empty && isEmpty?.(query.data)) return <EmptyState {...empty} />;
  return <>{children(query.data)}</>;
}
