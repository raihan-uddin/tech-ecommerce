"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Modal, Tabs, cx, formatNumber, formatPrice } from "@technova/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { SEO_CENTER } from "../../lib/messages.ts";
import type { Overview, OverviewRow } from "../../lib/products-list.ts";
import { formatDhaka } from "../../lib/promotions.ts";
import {
  IMPACT,
  ISSUE_TYPES,
  feedLinks,
  productSeoHref,
  reportState,
  sendRefusal,
  sentToday,
  type FeedsAnswer,
  type Impact,
  type IndexNowAnswer,
  type IssueType,
  type IssuesAnswer,
  type SeoRights,
  type SitemapsAnswer,
} from "../../lib/seo-center.ts";
import { QueryView } from "../screen-state.tsx";
import { CrawlersCard } from "./crawlers-card.tsx";
import { IndexingCard } from "./indexing-card.tsx";
import { LINK, Pill } from "./parts.tsx";
import { RedirectsCard } from "./redirects-card.tsx";
import { TemplatesCard } from "./templates-card.tsx";
import {
  Card,
  PageHeader,
  ResponsiveTable,
  StatTile,
  pillClass,
  useToast,
  type Column,
} from "../ui/index.ts";

const T = SEO_CENTER;
/** The few products the card lists; "See all" opens the products list on that tab. */
const MISSING_SHOWN = 8;
const MISSING_LIST = "/catalogue?tab=missing_seo";

const issuesQuery = {
  queryKey: ["seo-issues"],
  queryFn: () => adminFetch<IssuesAnswer>("/admin/seo/issues?limit=1"),
};
const sitemapsQuery = {
  queryKey: ["seo-sitemaps"],
  queryFn: () => adminFetch<SitemapsAnswer>("/admin/seo/sitemaps"),
};
const indexNowQuery = {
  queryKey: ["seo-indexnow"],
  queryFn: () => adminFetch<IndexNowAnswer>("/admin/seo/indexnow"),
};
const missingQuery = {
  queryKey: ["seo-missing"],
  queryFn: () =>
    adminFetch<Overview>(`/admin/products-overview?tab=missing_seo&limit=${MISSING_SHOWN}`),
};

const IMPACT_TONE: Record<Impact, string> = {
  high: "bg-status-danger-soft text-status-danger-text",
  medium: "bg-status-warning-soft text-status-warning-text",
  low: "bg-surface-tile text-fg-secondary",
};

/** One of the card's "do it now" buttons; the API refuses it for a role without content.publish. */
function useAction(path: `/admin/${string}`, done: string, refresh: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: () => adminFetch<unknown>(path, { method: "POST", body: {} }),
    onSuccess: () => {
      toast({ variant: "success", tone: "dark", message: done });
      void qc.invalidateQueries({ queryKey: [refresh] });
    },
    onError: (e) =>
      toast({
        variant: "error",
        message: e instanceof ApiError && e.status === 409 ? T.busy : T.failed,
      }),
  });
}

/**
 * SEO & growth (issue 587): the old SEO Center on the existing routes. Overview in A09's
 * arrangement (144:1931); templates, redirects, the indexing list and crawlers each on a tab
 * (`?tab=`). Search engine accounts and metrics settings hold keys and stay in the old admin.
 */
export function SeoCenter({ rights, oldAdmin }: { rights: SeoRights; oldAdmin: string | null }) {
  const router = useRouter();
  const search = useSearchParams();
  const items = [
    { id: "overview", label: T.tabs.overview, panel: <Overview rights={rights} /> },
    {
      id: "templates",
      label: T.tabs.templates,
      panel: <TemplatesCard canEdit={rights.settings} />,
    },
    { id: "redirects", label: T.tabs.redirects, panel: <RedirectsCard canEdit={rights.publish} /> },
    ...(rights.catalogue
      ? [{ id: "indexing", label: T.tabs.indexing, panel: <IndexingCard /> }]
      : []),
    { id: "crawlers", label: T.tabs.crawlers, panel: <CrawlersCard canEdit={rights.settings} /> },
  ];
  const asked = search.get("tab");
  const tab = items.some((i) => i.id === asked) ? asked! : "overview";
  return (
    <main className="flex flex-col gap-4">
      <PageHeader
        title={T.title}
        meta={T.meta}
        actions={
          oldAdmin ? (
            <a
              href={oldAdmin}
              target="_blank"
              rel="noreferrer"
              className={pillClass("secondary")}
              title={T.moreHelp}
            >
              {T.more}
              <span className="sr-only">{` (${T.moreHelp})`}</span>
            </a>
          ) : null
        }
      />
      <Tabs
        variant="pill"
        label={T.tabs.label}
        items={items}
        value={tab}
        onChange={(id) =>
          router.replace(id === "overview" ? "/seo" : `/seo?tab=${id}`, { scroll: false })
        }
      />
    </main>
  );
}

function Overview({ rights }: { rights: SeoRights }) {
  return (
    <div className="flex flex-col gap-4">
      <Health rights={rights} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <IssuesCard rights={rights} />
          {rights.catalogue ? <MissingSeoCard /> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <IndexNowCard rights={rights} />
          <SitemapsCard rights={rights} />
          <FeedsCard />
        </div>
      </div>
    </div>
  );
}

function reportHint(data: IssuesAnswer | undefined): string {
  const state = reportState(data);
  if (state === "never") return T.report.never;
  if (state === "unfinished") return T.report.unfinished;
  return data?.generated_at ? T.report.done(formatDhaka(data.generated_at)) : T.report.never;
}

/** A09's figure row, with what the shop itself knows (Search Console figures come later). */
function Health({ rights }: { rights: SeoRights }) {
  const issues = useQuery(issuesQuery);
  const sitemaps = useQuery(sitemapsQuery);
  const indexNow = useQuery(indexNowQuery);
  const missing = useQuery({ ...missingQuery, enabled: rights.catalogue });
  const dash = "—";
  const missingCount = missing.data?.counts.missing_seo;
  return (
    <Card title={T.health.title}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile
          label={T.health.issues}
          value={issues.data ? formatNumber(issues.data.total) : dash}
          tone={issues.data && issues.data.total > 0 ? "danger" : "normal"}
          hint={issues.data ? reportHint(issues.data) : undefined}
        />
        {rights.catalogue ? (
          <StatTile
            label={T.health.missingSeo}
            value={typeof missingCount === "number" ? formatNumber(missingCount) : dash}
            hint={
              <a href={MISSING_LIST} className={LINK}>
                {T.health.seeAll}
              </a>
            }
          />
        ) : null}
        <StatTile
          label={T.health.sitemap}
          value={sitemaps.data ? formatNumber(sitemaps.data.en + sitemaps.data.bn) : dash}
          hint={
            sitemaps.data
              ? T.health.english(formatNumber(sitemaps.data.en), formatNumber(sitemaps.data.bn))
              : undefined
          }
        />
        <StatTile
          label={T.health.indexNow}
          value={
            indexNow.data
              ? indexNow.data.enabled
                ? formatNumber(sentToday(indexNow.data.log, new Date()))
                : T.health.off
              : dash
          }
          tone={indexNow.data && !indexNow.data.enabled ? "muted" : "normal"}
        />
      </div>
    </Card>
  );
}

type IssueRow = { type: IssueType; count: number };

function IssuesCard({ rights }: { rights: SeoRights }) {
  const query = useQuery(issuesQuery);
  const run = useAction("/admin/seo/issues/run", T.issues.ran, "seo-issues");
  const columns: Column<IssueRow>[] = [
    { key: "issue", header: T.issues.issue, cell: (r) => T.issues.types[r.type], phone: "title" },
    {
      key: "pages",
      header: T.issues.pages,
      cell: (r) => formatNumber(r.count),
      align: "end",
      phone: "aside",
    },
    {
      key: "impact",
      header: T.issues.impact,
      cell: (r) => (
        <Pill className={IMPACT_TONE[IMPACT[r.type]]}>{T.issues.impacts[IMPACT[r.type]]}</Pill>
      ),
      phone: "tag",
    },
  ];
  return (
    <Card
      title={T.issues.title}
      actions={
        rights.publish ? (
          <button
            type="button"
            className={pillClass("secondary")}
            disabled={run.isPending}
            aria-busy={run.isPending || undefined}
            onClick={() => run.mutate()}
          >
            {run.isPending ? T.issues.running : T.issues.run}
          </button>
        ) : null
      }
    >
      <QueryView query={query}>
        {(data) => (
          <>
            <p className="text-body-sm text-fg-secondary">
              {T.issues.help} {reportHint(data)}.
            </p>
            <ResponsiveTable
              caption={T.issues.caption}
              columns={columns}
              rows={ISSUE_TYPES.map((type) => ({ type, count: data.counts[type] ?? 0 }))}
              rowKey={(r) => r.type}
            />
          </>
        )}
      </QueryView>
    </Card>
  );
}

function MissingSeoCard() {
  const query = useQuery(missingQuery);
  return (
    <Card
      title={T.missing.title}
      actions={
        <a href={MISSING_LIST} className={LINK}>
          {T.health.seeAll}
        </a>
      }
    >
      <p className="text-body-sm text-fg-secondary">{T.missing.help}</p>
      <QueryView
        query={query}
        isEmpty={(d) => d.products.length === 0}
        empty={{ title: T.missing.none }}
      >
        {(data) => (
          <>
            <ul className="flex flex-col divide-y divide-line-default">
              {data.products.map((p: OverviewRow) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0 truncate text-body text-fg-primary">{p.title}</span>
                  <a href={productSeoHref(p.id)} className={cx(LINK, "shrink-0 text-body-sm")}>
                    {T.missing.write}
                    <span className="sr-only">{`: ${p.title}`}</span>
                  </a>
                </li>
              ))}
            </ul>
            {data.count > data.products.length ? (
              <p className="text-caption text-fg-muted">
                {T.missing.more(formatNumber(data.products.length), formatNumber(data.count))}
              </p>
            ) : null}
          </>
        )}
      </QueryView>
    </Card>
  );
}

function lastStatus(status: number | null): string {
  if (status === null) return T.indexNow.noAnswer;
  return status >= 200 && status < 300 ? T.indexNow.accepted : T.indexNow.refused(status);
}

function IndexNowCard({ rights }: { rights: SeoRights }) {
  const query = useQuery(indexNowQuery);
  const qc = useQueryClient();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const send = useMutation({
    mutationFn: () =>
      adminFetch<{ urls: number; sent: number; status: number | null }>("/admin/seo/indexnow", {
        method: "POST",
        body: {},
      }),
    onSuccess: (r) =>
      toast(
        r.sent > 0
          ? {
              variant: "success",
              tone: "dark",
              message: T.indexNow.sent(formatNumber(r.sent), formatNumber(r.urls)),
            }
          : { variant: "error", message: T.indexNow.notSent },
      ),
    onError: (e) =>
      toast({
        variant: "error",
        message:
          T.indexNow.errors[
            sendRefusal(e instanceof ApiError ? e.status : 0, !!query.data?.enabled)
          ],
      }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["seo-indexnow"] }),
  });
  const enabled = !!query.data?.enabled;
  return (
    <Card
      title={T.indexNow.title}
      actions={
        query.data ? (
          <Pill
            className={
              enabled
                ? "bg-status-success-soft text-status-success-text"
                : "bg-surface-tile text-fg-secondary"
            }
          >
            {enabled ? T.indexNow.on : T.indexNow.off}
          </Pill>
        ) : null
      }
    >
      <p className="text-body-sm text-fg-secondary">{T.indexNow.help}</p>
      <QueryView query={query}>
        {(data) => {
          const log = data.log;
          return (
            <>
              {!data.enabled ? (
                <p className="text-body-sm text-fg-secondary">{T.indexNow.offHelp}</p>
              ) : null}
              {log ? (
                <ul className="flex flex-col gap-1 text-body-sm text-fg-primary">
                  <li>{T.indexNow.today(formatNumber(sentToday(log, new Date())))}</li>
                  <li>
                    {T.indexNow.last(formatDhaka(log.last_at), formatNumber(log.last_urls))} ·{" "}
                    {lastStatus(log.last_status)}
                  </li>
                  {log.last_submit_all_at ? (
                    <li>{T.indexNow.allAt(formatDhaka(log.last_submit_all_at))}</li>
                  ) : null}
                </ul>
              ) : (
                <p className="text-body-sm text-fg-muted">{T.indexNow.never}</p>
              )}
              {data.key_url ? (
                <p className="text-body-sm">
                  <a href={data.key_url} target="_blank" rel="noreferrer" className={LINK}>
                    {T.indexNow.keyFile}
                  </a>
                </p>
              ) : null}
              {rights.publish && data.enabled ? (
                <div>
                  <button
                    type="button"
                    className={pillClass("secondary")}
                    disabled={send.isPending}
                    aria-busy={send.isPending || undefined}
                    onClick={() => setAsking(true)}
                  >
                    {send.isPending ? T.indexNow.sending : T.indexNow.send}
                  </button>
                </div>
              ) : null}
            </>
          );
        }}
      </QueryView>
      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title={T.indexNow.confirmTitle}
        closeLabel={T.indexNow.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsking(false)}>
              {T.indexNow.cancel}
            </Button>
            <Button
              onClick={() => {
                setAsking(false);
                send.mutate();
              }}
            >
              {T.indexNow.send}
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">{T.indexNow.confirm}</p>
      </Modal>
    </Card>
  );
}

function SitemapsCard({ rights }: { rights: SeoRights }) {
  const query = useQuery(sitemapsQuery);
  const count = useAction("/admin/seo/sitemaps", T.sitemaps.done, "seo-sitemaps");
  return (
    <Card
      title={T.sitemaps.title}
      actions={
        rights.publish ? (
          <button
            type="button"
            className={pillClass("secondary")}
            disabled={count.isPending}
            aria-busy={count.isPending || undefined}
            onClick={() => count.mutate()}
          >
            {count.isPending ? T.sitemaps.counting : T.sitemaps.count}
          </button>
        ) : null
      }
    >
      <p className="text-body-sm text-fg-secondary">{T.sitemaps.help}</p>
      <QueryView query={query}>
        {(data) => (
          <>
            <p className="text-body-sm text-fg-primary">
              {T.health.english(formatNumber(data.en), formatNumber(data.bn))} ·{" "}
              {data.generated_at
                ? T.sitemaps.counted(formatDhaka(data.generated_at))
                : T.sitemaps.notCounted}
              {reportState(data) === "unfinished" && data.generated_at
                ? ` · ${T.sitemaps.unfinished}`
                : ""}
            </p>
            {data.files.length > 0 ? (
              <ul className="flex flex-col gap-1.5">
                {data.files.map((f) => (
                  <li key={f.path} className="flex items-center gap-2 text-body-sm">
                    <Pill
                      className={
                        f.ok
                          ? "bg-status-success-soft text-status-success-text"
                          : "bg-status-danger-soft text-status-danger-text"
                      }
                    >
                      {f.ok ? T.sitemaps.read : T.sitemaps.notRead}
                    </Pill>
                    <span className="min-w-0 truncate text-fg-primary">{f.path}</span>
                    <span className="ml-auto text-fg-secondary">{formatNumber(f.urls)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </QueryView>
    </Card>
  );
}

function FeedsCard() {
  const query = useQuery({
    queryKey: ["seo-feeds"],
    queryFn: () => adminFetch<FeedsAnswer>("/admin/seo/feeds"),
  });
  return (
    <Card title={T.feeds.title}>
      <p className="text-body-sm text-fg-secondary">{T.feeds.help}</p>
      <QueryView query={query}>
        {(data) => {
          const links = feedLinks(data.site_url);
          const leftOut = Object.entries(data.excluded ?? {}).filter(([, n]) => n > 0);
          return (
            <>
              {data.available ? (
                <div className="flex flex-col gap-1.5 text-body-sm text-fg-primary">
                  <p>{T.feeds.included(formatNumber(data.included ?? 0))}</p>
                  {leftOut.length === 0 ? (
                    <p className="text-fg-secondary">{T.feeds.nothingLeft}</p>
                  ) : (
                    <>
                      <p className="text-fg-secondary">{T.feeds.leftOut}</p>
                      <ul className="flex list-disc flex-col gap-1 pl-5">
                        {leftOut.map(([reason, n]) => (
                          <li key={reason}>
                            {T.feeds.reasons[reason] ?? reason} · {formatNumber(n)}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  <p>
                    {data.shipping === "shown"
                      ? T.feeds.shipping(
                          formatPrice(data.inside ?? 0),
                          formatPrice(data.outside ?? 0),
                        )
                      : T.feeds.noShipping}
                  </p>
                </div>
              ) : (
                <p className="text-body-sm text-fg-muted">{T.feeds.unavailable}</p>
              )}
              {links ? (
                <p className="flex gap-4 text-body-sm">
                  <a href={links.google} target="_blank" rel="noreferrer" className={LINK}>
                    google.xml
                  </a>
                  <a href={links.meta} target="_blank" rel="noreferrer" className={LINK}>
                    meta.csv
                  </a>
                </p>
              ) : null}
            </>
          );
        }}
      </QueryView>
    </Card>
  );
}
