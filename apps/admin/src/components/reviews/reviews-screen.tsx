"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Checkbox, Input, Pagination, Tabs, formatNumber } from "@technova/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { CUSTOMERS, REVIEWS as T } from "../../lib/messages.ts";
import { oldAdminPage } from "../../lib/nav.ts";
import { readAgain } from "../../lib/read-again.ts";
import {
  BULK_MAX,
  PAGE_SIZE,
  TABS,
  bulkBody,
  hasKinds,
  kindOf,
  listPath,
  pageCount,
  parseParams,
  reviewError,
  stillTicked,
  toSearch,
  type BulkAnswer,
  type Kind,
  type Listed,
  type ListParams,
  type Question,
  type Review,
  type ReviewRights,
  type Tab,
  type Ticked,
} from "../../lib/reviews.ts";
import { confirmLeave } from "../product/use-leave-warning.ts";
import { RadioPills } from "../promotions/radio-pills.tsx";
import { EmptyState, ErrorState, LoadingState } from "../screen-state.tsx";
import { PageHeader, pillClass, useToast } from "../ui/index.ts";
import { BlockedList } from "./blocked-list.tsx";
import { Alert } from "./parts.tsx";
import { QuestionCard } from "./question-card.tsx";
import { ReviewCard } from "./review-card.tsx";
import {
  REVIEWS_KEY,
  keepPlace,
  once,
  useHeld,
  useModeration,
  useSettling,
} from "./use-moderation.ts";

const BASE = "/reviews";
const hrefFor = (p: ListParams) => {
  const qs = toSearch(p);
  return qs ? `${BASE}?${qs}` : BASE;
};
const NONE: Ticked = new Map();

/** The lists behind the tabs' numbers; Published counts both kinds. */
const COUNTED = [
  { tab: "pending", kind: "reviews" },
  { tab: "unanswered", kind: "questions" },
  { tab: "published", kind: "reviews" },
  { tab: "published", kind: "questions" },
] as const;

/**
 * Reviews & Q&A (issue 427, A11 145:1163): the old admin's Reviews & questions page in this admin,
 * on the same routes. The tab, the kind and the page are in the address; the search is not. The
 * frame's Reported tab has no data behind it yet (nothing on the shop reports a review), and its
 * "Spam suspected" neither, so they are not drawn.
 */
export function ReviewsScreen({ rights, storeHost }: { rights: ReviewRights; storeHost: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const toast = useToast();
  const client = useQueryClient();
  const asked = parseParams(new URLSearchParams(search.toString()));
  const tabs = TABS.filter((t) => t !== "blocked" || rights.block);
  const params: ListParams = tabs.includes(asked.tab) ? asked : { ...asked, tab: "pending" };

  // What is typed, and what is searched: 300 ms after the last key.
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [ticked, setTicked] = useState<Ticked>(NONE);

  /** Another list, unless something typed on a card would be lost and the person stays. */
  const go = (next: Partial<ListParams>) => {
    if (!confirmLeave()) return false;
    setTicked(NONE);
    bulk.reset();
    // In place: with one entry for the whole screen, Back leaves it, and then asks.
    router.replace(hrefFor({ ...params, page: 1, ...next }), { scroll: false });
    return true;
  };
  const clearSearch = () => {
    setText("");
    setQ("");
  };

  useEffect(() => {
    const wanted = text.trim().slice(0, 100);
    if (wanted === q) return;
    const timer = setTimeout(() => {
      if (go({})) setQ(wanted);
      else setText(q);
    }, 300);
    return () => clearTimeout(timer);
    // `go` is of this render; only the text matters here.
  }, [text, q]);

  const path = listPath(params, q);
  const list = useQuery({
    queryKey: [...REVIEWS_KEY, "list", path],
    queryFn: () => adminFetch<Listed>(path),
  });
  const counts = useQueries({
    queries: COUNTED.map((c) => {
      const counted = listPath({ ...c, page: 1 }, "", 1);
      return {
        queryKey: [...REVIEWS_KEY, "count", counted],
        queryFn: () => adminFetch<Listed>(counted),
      };
    }),
    combine: (results) => results.map((r) => r.data?.count),
  });
  const countOf = (tab: Tab): number | null => {
    const own = counts.filter((_, i) => COUNTED[i]!.tab === tab);
    return own.length && own.every((n) => n !== undefined)
      ? own.reduce<number>((sum, n) => sum + n!, 0)
      : null;
  };

  const region = useRef<HTMLDivElement>(null);
  const moderation = useModeration(region);
  const pendingRows = params.tab === "pending" ? (list.data?.reviews ?? []) : [];
  const chosen = stillTicked(ticked, pendingRows);
  const bulk = useMutation({
    mutationFn: (rows: typeof chosen) =>
      adminFetch<BulkAnswer>("/admin/reviews/bulk/approve", {
        method: "POST",
        body: bulkBody(rows),
      }),
    onSuccess: async ({ approved, results }) => {
      const refused = results.filter((r) => !r.ok);
      const changed = refused.filter((r) => r.code === "review_changed").length;
      if (approved) toast({ variant: "success", message: T.bulk.done(approved) });
      if (changed) toast({ variant: "warning", message: T.bulk.changed(changed) });
      if (refused.length > changed) {
        toast({ variant: "error", message: T.bulk.failed(refused.length - changed) });
      }
      // What was not approved stays ticked, unless it is not as it was ticked any more.
      await readAgain(client, REVIEWS_KEY);
      keepPlace(region);
    },
    onError: async (err) => {
      const kind = reviewError(err);
      if (kind !== "forbidden" && kind !== "session") await readAgain(client, REVIEWS_KEY);
    },
  });
  const settling = useSettling(list.data?.reviews ?? list.data?.questions ?? []);
  const busy = moderation.busy || bulk.isPending || settling;

  const settings = rights.settings ? oldAdminPage(storeHost, "/settings/theme") : null;
  const kind = kindOf(params);

  const body = (): ReactNode => {
    const data = list.data;
    if (!data) {
      if (!list.isError) return <LoadingState />;
      const state = list.error instanceof ApiError ? list.error.state : "error";
      return <ErrorState state={state} onRetry={() => void list.refetch()} />;
    }
    return (
      <Rows
        // What is typed on the cards belongs to one list.
        key={path}
        data={data}
        params={params}
        searching={!!q}
        rights={rights}
        moderation={{ ...moderation, busy }}
        ticks={{
          chosen,
          set: setTicked,
          ticked,
        }}
        onClear={clearSearch}
        onPage={(page) => router.replace(hrefFor({ ...params, page }), { scroll: false })}
      />
    );
  };

  // Paging links are plain links (packages/ui); inside the app they move without a reload.
  const onLinkClick = (e: MouseEvent<HTMLElement>) => {
    const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
    if (!href?.startsWith(`${BASE}?`) && href !== BASE) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    go({ page: parseParams(new URLSearchParams(href.split("?")[1] ?? "")).page });
  };

  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader
        title={T.title}
        meta={T.meta}
        actions={
          <>
            {settings ? (
              <a
                href={settings}
                target="_blank"
                rel="noopener noreferrer"
                className={pillClass("secondary")}
              >
                {T.settings}
                <span className="sr-only">{T.settingsNote}</span>
              </a>
            ) : null}
            {pendingRows.length ? (
              <button
                type="button"
                className={pillClass("primary")}
                disabled={busy || !chosen.length}
                title={chosen.length ? undefined : T.bulk.hint}
                onClick={once(() => bulk.mutate(chosen))}
              >
                {chosen.length ? T.bulk.approveN(chosen.length) : T.bulk.approve}
              </button>
            ) : null}
          </>
        }
      />
      <Tabs
        variant="chip"
        label={T.tabsLabel}
        value={params.tab}
        onChange={(tab) => {
          if (go({ tab: tab as Tab })) clearSearch();
        }}
        items={tabs.map((t) => {
          const count = countOf(t);
          return {
            id: t,
            label: count === null ? T.tabs[t] : `${T.tabs[t]} ${formatNumber(count)}`,
            panel:
              t !== params.tab ? null : (
                <div className="flex flex-col gap-4">
                  {kind === "blocks" ? null : (
                    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                      <Input
                        className="w-full md:w-80"
                        type="search"
                        label={T.search}
                        placeholder={T.searchHelp}
                        value={text}
                        maxLength={100}
                        autoComplete="off"
                        onChange={(e) => setText(e.target.value)}
                      />
                      {hasKinds(t) ? (
                        <RadioPills<Kind>
                          label={T.kind.label}
                          value={params.kind}
                          options={[
                            { value: "reviews", label: T.kind.reviews },
                            { value: "questions", label: T.kind.questions },
                          ]}
                          onChange={(next) => go({ kind: next })}
                        />
                      ) : null}
                    </div>
                  )}
                  <div
                    ref={region}
                    role="region"
                    aria-label={T.list[kind]}
                    aria-busy={list.isFetching || moderation.busy || bulk.isPending}
                    tabIndex={-1}
                    className="flex flex-col gap-4 focus-visible:outline-none"
                    onClick={onLinkClick}
                  >
                    {list.data && list.isError ? (
                      <Alert>{T.errors[reviewError(list.error)]}</Alert>
                    ) : null}
                    {bulk.isError ? <Alert>{T.errors[reviewError(bulk.error)]}</Alert> : null}
                    {body()}
                  </div>
                </div>
              ),
          };
        })}
      />
    </main>
  );
}

function Rows({
  data,
  params,
  searching,
  rights,
  moderation,
  ticks,
  onClear,
  onPage,
}: {
  data: Listed;
  params: ListParams;
  searching: boolean;
  rights: ReviewRights;
  moderation: ReturnType<typeof useModeration>;
  ticks: { chosen: { id: string }[]; ticked: Ticked; set: (next: Ticked) => void };
  onClear: () => void;
  onPage: (page: number) => void;
}) {
  const reviews = useHeld<Review>(data.reviews ?? []);
  const questions = useHeld<Question>(data.questions ?? []);
  const blocks = data.blocks ?? [];
  const empty = !reviews.shown.length && !questions.shown.length && !blocks.length;

  // The last row of a later page is gone: back to the last page that has rows.
  const pages = pageCount(data.count);
  useEffect(() => {
    if (empty && params.page > pages) onPage(pages);
  }, [empty, params.page, pages]);

  if (empty) {
    if (params.page > pages) return <LoadingState />;
    return searching ? (
      <EmptyState
        title={T.noMatch.title}
        description={T.noMatch.description}
        action={
          <Button variant="secondary" onClick={onClear}>
            {T.clear}
          </Button>
        }
      />
    ) : (
      <EmptyState {...T.empty[params.tab]} />
    );
  }

  const isOn = (id: string) => ticks.chosen.some((c) => c.id === id);
  const full = ticks.chosen.length >= BULK_MAX;
  const tickable = params.tab === "pending" ? (data.reviews ?? []) : [];
  const first = tickable.slice(0, BULK_MAX);
  const tick = (r: Review, on: boolean) => {
    const next = new Map(ticks.ticked);
    if (on) next.set(r.id, r.updated_at);
    else next.delete(r.id);
    ticks.set(next);
  };
  const from = (params.page - 1) * PAGE_SIZE + 1;
  return (
    <>
      {tickable.length ? (
        <Checkbox
          label={T.bulk.selectAll(BULK_MAX)}
          checked={first.every((r) => isOn(r.id))}
          disabled={moderation.busy}
          onChange={(e) =>
            ticks.set(e.target.checked ? new Map(first.map((r) => [r.id, r.updated_at])) : NONE)
          }
        />
      ) : null}
      {blocks.length ? <BlockedList blocks={blocks} moderation={moderation} /> : null}
      <ul className="flex flex-col gap-4 empty:hidden">
        {reviews.shown.map(({ row, gone }) => (
          <ReviewCard
            key={row.id}
            review={row}
            gone={gone}
            rights={rights}
            moderation={moderation}
            tick={
              params.tab === "pending" && !gone
                ? {
                    on: isOn(row.id),
                    disabled: moderation.busy || (full && !isOn(row.id)),
                    set: (on) => tick(row, on),
                  }
                : undefined
            }
            onDraft={reviews.hold}
          />
        ))}
        {questions.shown.map(({ row, gone }) => (
          <QuestionCard
            key={row.id}
            question={row}
            gone={gone}
            names={data.answer_names}
            rights={rights}
            moderation={moderation}
            onDraft={questions.hold}
          />
        ))}
      </ul>
      {pages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-sm text-fg-secondary">
            {CUSTOMERS.paging.showing(
              formatNumber(from),
              formatNumber(Math.min(from + PAGE_SIZE - 1, data.count)),
              formatNumber(data.count),
            )}
          </p>
          <Pagination
            page={params.page}
            totalPages={pages}
            basePath={BASE}
            query={toSearch({ ...params, page: 1 })}
            label={CUSTOMERS.paging.label}
            previousLabel={CUSTOMERS.paging.previous}
            nextLabel={CUSTOMERS.paging.next}
            pageLabel={CUSTOMERS.paging.page}
          />
        </div>
      ) : null}
    </>
  );
}
