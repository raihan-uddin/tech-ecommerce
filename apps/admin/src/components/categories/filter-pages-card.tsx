"use client";

import { formatNumber } from "@technova/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminFetch } from "../../lib/admin-fetch.ts";
import {
  filterPageName,
  filterPagePath,
  filterPagesPath,
  filterPageStatus,
  type FilterPage,
} from "../../lib/categories.ts";
import { CATEGORIES } from "../../lib/messages.ts";
import { pressedTwice } from "../../lib/one-click.ts";
import { readAgain } from "../../lib/read-again.ts";
import { QueryView } from "../screen-state.tsx";
import { Card, pillClass, ResponsiveTable, type Column } from "../ui/index.ts";
import { SaveError } from "./save-error.tsx";

const T = CATEGORIES.pages;
const TONE = {
  indexed: "bg-status-success-soft text-status-success-text",
  noindex: "bg-surface-tile text-fg-secondary",
  off: "bg-status-warning-soft text-status-warning-text",
} as const;

/** A06's "Filter pages that Google may index": what each page is, and whether Google may list it. */
export function FilterPagesCard({
  id,
  canEdit,
  oldAdmin,
}: {
  id: string;
  canEdit: boolean;
  oldAdmin: string | null;
}) {
  const qc = useQueryClient();
  const key = ["filter-pages", id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => adminFetch<{ filter_pages: FilterPage[] }>(filterPagesPath(id)),
  });
  const publish = useMutation({
    mutationFn: (page: FilterPage) =>
      adminFetch(filterPagePath(page.id), {
        method: "POST",
        body: { published: !page.published },
      }),
    onSettled: () => readAgain(qc, key),
  });
  const columns: Column<FilterPage>[] = [
    { key: "page", header: T.page, phone: "title", cell: filterPageName },
    {
      key: "address",
      header: T.address,
      cell: (p) => <span className="break-all">{p.path ?? T.unknown}</span>,
    },
    {
      key: "demand",
      header: T.demand,
      align: "end",
      cell: (p) => (p.search_volume === null ? T.unknown : formatNumber(p.search_volume)),
    },
    {
      key: "status",
      header: T.status,
      phone: "aside",
      cell: (p) => {
        const status = filterPageStatus(p);
        return (
          <span
            className={`inline-block rounded-full px-2.5 py-0.5 text-caption font-semibold whitespace-nowrap ${TONE[status]}`}
          >
            {T.statuses[status]}
          </span>
        );
      },
    },
    ...(canEdit
      ? [
          {
            key: "action",
            header: <span className="sr-only">{T.action}</span>,
            phone: "tag" as const,
            align: "end" as const,
            cell: (p: FilterPage) => (
              <button
                type="button"
                aria-label={`${p.published ? T.hide : T.show}: ${filterPageName(p)}`}
                aria-disabled={publish.isPending || undefined}
                onClick={(e) => {
                  if (!pressedTwice(e, e.currentTarget) && !publish.isPending) publish.mutate(p);
                }}
                className="rounded-full px-2 py-1 text-body-sm font-semibold text-brand-primary-text hover:bg-brand-primary-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                {p.published ? T.hide : T.show}
              </button>
            ),
          },
        ]
      : []),
  ];
  return (
    <Card title={T.title}>
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
      <SaveError error={publish.error} />
      <QueryView query={query}>
        {(data) =>
          data.filter_pages.length ? (
            <ResponsiveTable
              caption={T.title}
              columns={columns}
              rows={data.filter_pages}
              rowKey={(p) => p.id}
              from="lg"
            />
          ) : (
            <p className="text-body text-fg-secondary">{T.empty}</p>
          )
        }
      </QueryView>
      {canEdit && oldAdmin ? (
        <a
          href={oldAdmin}
          target="_blank"
          rel="noopener"
          className={`${pillClass("secondary")} self-start`}
        >
          {T.edit}
          <span className="sr-only"> {CATEGORIES.page.newTab}</span>
        </a>
      ) : null}
    </Card>
  );
}
