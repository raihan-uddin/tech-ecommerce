"use client";

import { Alert, Button, ButtonLink, Skeleton } from "@technova/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  aboutIn,
  activityKey,
  activityLogHref,
  auditPath,
  diffRows,
  kindOf,
  kindsOf,
  whenOf,
  type AuditAnswer,
  type AuditEntry,
  type Kind,
} from "../../lib/activity.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { ACTIVITY as T, PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import type { Product } from "../../lib/product.ts";
import { stockQuery } from "../../lib/stock.ts";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";

const NO_SAVE = { isPending: false, error: null, saved: false };

/**
 * The last 20 recorded changes of the product, its prices and its stock (issues 2364, 2437): who,
 * when, what, and before → after. Drawn only for a role with `audit.view`; without it nothing is
 * asked (the API would refuse). It reads again after every save on this screen, so a change shows
 * up at once.
 */
export function ActivityCard({ storeHost }: { storeHost: string }) {
  const { product, rights } = useProduct();
  if (!rights.audit) return null;
  return <Loaded product={product} storeHost={storeHost} stockView={rights.stockView} />;
}

function Loaded({
  product,
  storeHost,
  stockView,
}: {
  product: Product;
  storeHost: string;
  stockView: boolean;
}) {
  const { id, updated_at: version } = product;
  const query = useQuery({
    queryKey: [...activityKey(id), version],
    queryFn: () => adminFetch<AuditAnswer>(auditPath(id)),
    // The list stays while the next read runs, instead of a skeleton after each save.
    placeholderData: (previous) => previous,
    refetchOnWindowFocus: false,
  });
  // The names of stock entries; the Stock card's own read.
  const stock = useQuery({ ...stockQuery(id), enabled: stockView });
  const [kind, setKind] = useState<Kind | null>(null);
  const full = activityLogHref(storeHost, id);
  const entries = query.data?.entries ?? [];
  const kinds = kindsOf(entries);
  const shown = kind ? entries.filter((e) => kindOf(e.action) === kind) : entries;

  return (
    <Card id="activity" title={T.title} save={NO_SAVE}>
      <p className="-mt-2 text-body-sm text-fg-secondary">{T.help}</p>
      {query.isPending || (query.isError && query.isFetching) ? (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">{SCREEN_STATES.loading}</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : query.isError ? (
        <Failed error={query.error} onRetry={() => void query.refetch()} />
      ) : entries.length === 0 ? (
        <p className="text-body text-fg-secondary">{T.empty}</p>
      ) : (
        <>
          {kinds.length > 1 ? (
            <div role="group" aria-label={T.filter} className="flex flex-wrap gap-2">
              <Chip on={kind === null} onClick={() => setKind(null)}>
                {T.all}
              </Chip>
              {kinds.map((k) => (
                <Chip key={k} on={kind === k} onClick={() => setKind(kind === k ? null : k)}>
                  {T.kinds[k]}
                </Chip>
              ))}
            </div>
          ) : null}
          <ol className="flex flex-col divide-y divide-line-default">
            {shown.map((e) => (
              <Entry key={e.id} entry={e} about={aboutIn(e, product.variants, stock.data)} />
            ))}
          </ol>
        </>
      )}
      {full ? (
        <div>
          <ButtonLink href={full} variant="ghost" target="_blank" rel="noreferrer">
            {T.fullLog}
            <span className="sr-only">{PRODUCT.newTab}</span>
          </ButtonLink>
        </div>
      ) : null}
    </Card>
  );
}

function Failed({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const state = error instanceof ApiError ? error.state : "error";
  // The role may have lost the right since the page was opened: say so, no Retry.
  if (state === "forbidden") return <p className="text-body text-fg-secondary">{T.forbidden}</p>;
  if (state === "session") return null;
  const text = SCREEN_STATES[state === "conflict" ? "error" : state];
  return (
    <Alert
      variant="error"
      live
      title={text.title}
      action={
        <Button type="button" variant="secondary" onClick={onRetry}>
          {SCREEN_STATES.error.action}
        </Button>
      }
    >
      {text.body}
    </Alert>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={
        "rounded-full border px-3 py-1 text-body-sm font-semibold focus-visible:shadow-focus focus-visible:outline-none " +
        (on
          ? "border-brand-primary bg-brand-primary text-brand-on-primary"
          : "border-line-default bg-surface-page text-fg-secondary hover:border-brand-primary")
      }
    >
      {children}
    </button>
  );
}

function Entry({ entry, about }: { entry: AuditEntry; about: string | null }) {
  const rows = diffRows(entry.before, entry.after);
  const who = entry.actor_email ?? entry.actor_user_id ?? T.system;
  return (
    <li className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="min-w-0 text-body font-semibold break-words text-fg-primary">
          {T.actions[entry.action] ?? <span className="font-mono">{entry.action}</span>}
          {entry.breakglass ? (
            <span className="ml-2 rounded-full bg-status-danger-soft px-2 py-0.5 text-caption text-status-danger-text">
              {T.supportAccess}
            </span>
          ) : null}
        </p>
        <time dateTime={entry.created_at} className="shrink-0 text-caption text-fg-muted">
          {whenOf(entry.created_at)}
        </time>
      </div>
      {about ? <p className="text-body-sm break-words text-fg-primary">{about}</p> : null}
      <p className="text-body-sm break-words text-fg-secondary">
        {who}
        {entry.actor_role ? ` · ${entry.actor_role}` : ""}
      </p>
      {rows.length ? (
        <details className="group">
          <summary className="cursor-pointer text-body-sm font-semibold text-brand-primary-text">
            {T.showChanges(rows.length)}
          </summary>
          <dl className="mt-2 flex flex-col gap-2">
            {rows.map((r) => (
              <div key={r.key} className="rounded-input bg-surface-page p-2 text-body-sm">
                <dt className="font-mono text-caption text-fg-muted">{r.key}</dt>
                <dd className="break-words text-fg-primary">
                  <span className="sr-only">{T.before}: </span>
                  <span className="text-fg-secondary line-through">{r.before}</span>
                  <span aria-hidden="true"> → </span>
                  <span className="sr-only">, {T.after}: </span>
                  <span>{r.after}</span>
                </dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </li>
  );
}
