import { formatNumber } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import {
  actionLabel,
  attentionRows,
  catalogueRows,
  healthRows,
  oldAdminPage,
  queueRange,
  timeAgo,
  todayTiles,
  type AttentionInput,
  type AuditEntry,
  type CodCash,
  type DemandSummary,
  type Link,
  type Listed,
  type Queue,
  type ReorderReport,
  type SystemStatus,
  type Unsettled,
} from "../../lib/home.ts";
import { readAdmin } from "../../lib/home-data.ts";
import { HOME } from "../../lib/messages.ts";
import { CardLink, CountRow, HomeCard, QueueRow, StatLink, Unavailable } from "./home-ui.tsx";

/**
 * Home's sections (issue 2360, slice 5). Each reads its own routes on the server and streams in
 * on its own (the page wraps each in Suspense). The page decides which sections a role sees; the
 * API still answers for every read.
 */

type Has = (key: string) => boolean;
const old = (host: string) => (path: `/${string}`) => oldAdminPage(host, path);

/**
 * Orders waiting: to confirm, pack and send (orders.view), cash to settle (payments.mark_paid).
 * The meta line says which orders the counts cover: the queue's date range and its cap.
 */
export async function TodaySection({ has, host }: { has: Has; host: string }) {
  const orders = has("orders.view");
  const cash = has("payments.mark_paid");
  const [queue, pickup, cod] = await Promise.all([
    orders ? readAdmin<Queue>("/admin/order-queue?limit=1") : null,
    orders ? readAdmin<Queue>("/admin/order-queue?limit=1&delivery=pickup") : null,
    cash ? readAdmin<CodCash>("/admin/cod-cash") : null,
  ]);
  const tiles = todayTiles(queue, pickup, cod, old(host));
  // A read the role may make that failed is said next to the tiles it has (never nothing).
  const failed = (orders && (queue === null || pickup === null)) || (cash && cod === null);
  if (!tiles.length && !failed) return null;
  return (
    <section aria-label={HOME.today.title} className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 className="text-body-lg font-bold text-fg-primary">{HOME.today.title}</h2>
        {queue ? <p className="text-caption text-fg-muted">{queueRange(queue)}</p> : null}
      </div>
      {tiles.length ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          {tiles.map((t) => (
            <StatLink key={t.id} item={t} />
          ))}
        </div>
      ) : null}
      {failed ? <Unavailable /> : null}
    </section>
  );
}

type Overview = { counts: Record<string, number> };

/** The catalogue overview's counts: one read serves Catalogue health and the product checks. */
export const readOverview = () => readAdmin<Overview>("/admin/products-overview?tab=all&limit=1");

/** Needs attention: every kind of waiting work the role may see, most urgent first. */
export async function AttentionSection({
  has,
  host,
  overview,
}: {
  has: Has;
  host: string;
  overview: Promise<Overview | null> | null;
}) {
  const skip = Promise.resolve(null);
  const asked = [
    has("orders.view"),
    has("settings.view"),
    has("reviews.moderate"),
    has("reviews.moderate"),
    has("demand.view"),
    has("stock.view"),
    overview !== null,
  ];
  const results = await Promise.all([
    asked[0] ? readAdmin<Unsettled>("/admin/unsettled-payments") : skip,
    asked[1] ? readAdmin<SystemStatus>("/admin/system-status") : skip,
    asked[2] ? readAdmin<Listed>("/admin/reviews?status=pending&limit=1") : skip,
    asked[3] ? readAdmin<Listed>("/admin/questions?status=pending&limit=1") : skip,
    asked[4] ? readAdmin<DemandSummary>("/admin/demand/summary") : skip,
    asked[5] ? readAdmin<ReorderReport>("/admin/reorder-points/report") : skip,
    overview ?? skip,
  ] as const);
  const [unsettled, system, reviews, questions, demand, reorder, over] = results;
  const input: AttentionInput = {
    unsettled,
    system,
    reviews,
    questions,
    demand,
    reorder,
    checks: over?.counts.needs_check ?? null,
  };
  const rows = attentionRows(input, old(host));
  // A read that failed is said, so "All clear" never hides work that could not be counted.
  const failed = results.some((v, i) => asked[i] && v === null);
  return (
    <HomeCard title={HOME.attention.title} className="h-full">
      {rows.length ? (
        <ul className="flex flex-col gap-2.5">
          {rows.map((r) => (
            <QueueRow key={r.id} item={r} />
          ))}
        </ul>
      ) : null}
      {failed ? <Unavailable /> : null}
      {rows.length || failed ? null : (
        <div className="flex items-center gap-3 rounded-xl bg-status-success-soft p-3.5">
          <span
            aria-hidden
            className="inline-flex size-9 items-center justify-center rounded-full bg-status-success text-status-on-success"
          >
            <IconCheck size={18} />
          </span>
          <div className="flex flex-col gap-0.75">
            <p className="text-body font-semibold text-fg-primary">{HOME.attention.clear}</p>
            <p className="text-caption text-fg-secondary">{HOME.attention.clearHint}</p>
          </div>
        </div>
      )}
    </HomeCard>
  );
}

/** Catalogue health (catalogue.view): each gap with its count, leading to the filtered list. */
export async function CatalogueSection({
  host,
  overview,
}: {
  host: string;
  overview: Promise<Overview | null>;
}) {
  const data = await overview;
  const all: Link = { href: "/catalogue" };
  return (
    <HomeCard
      title={HOME.catalogue.title}
      meta={data ? HOME.catalogue.meta(data.counts.all ?? 0) : undefined}
      action={<CardLink link={all}>{HOME.catalogue.all}</CardLink>}
      className="h-full"
    >
      {data ? (
        <ul className="flex flex-col gap-1">
          {catalogueRows(data.counts, old(host)).map((r) => (
            <CountRow
              key={r.id}
              label={r.label}
              value={formatNumber(r.count)}
              tone={r.tone}
              link={r.link}
            />
          ))}
        </ul>
      ) : (
        <Unavailable />
      )}
    </HomeCard>
  );
}

/** Recent activity (audit.view): the last changes staff and the system made. */
export async function ActivitySection({ host }: { host: string }) {
  const data = await readAdmin<{ entries: AuditEntry[] }>("/admin/audit?limit=6");
  const log = oldAdminPage(host, "/settings/activity-log");
  const now = new Date();
  return (
    <HomeCard
      title={HOME.activity.title}
      action={log ? <CardLink link={log}>{HOME.activity.open}</CardLink> : undefined}
      className="h-full"
    >
      {!data ? (
        <Unavailable />
      ) : data.entries.length === 0 ? (
        <p className="text-body-sm text-fg-muted">{HOME.activity.empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line-default">
          {data.entries.map((e) => (
            <li key={e.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="truncate text-body-sm font-semibold text-fg-primary">
                  {actionLabel(e.action)}
                </p>
                <p className="truncate text-caption text-fg-muted">
                  {e.actor_email ?? HOME.activity.system}
                </p>
              </div>
              <time dateTime={e.created_at} className="shrink-0 text-caption text-fg-muted">
                {timeAgo(e.created_at, now)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </HomeCard>
  );
}

/** Store health (settings.view): each part of the shop's machinery, working or not. */
export async function HealthSection({ host }: { host: string }) {
  const data = await readAdmin<SystemStatus>("/admin/system-status");
  const details = oldAdminPage(host, "/settings/system-status");
  return (
    <HomeCard
      title={HOME.health.title}
      action={details ? <CardLink link={details}>{HOME.health.open}</CardLink> : undefined}
      className="h-full"
    >
      {data ? (
        <ul className="flex flex-col gap-1">
          {healthRows(data).map((r) => (
            <CountRow key={r.id} label={r.label} value={r.state} tone={r.tone} />
          ))}
          {data.emails && data.emails.failed > 0 ? (
            <CountRow
              label={HOME.health.parts.email}
              value={HOME.health.emailsFailed(data.emails.failed)}
              tone="danger"
            />
          ) : null}
        </ul>
      ) : (
        <Unavailable />
      )}
    </HomeCard>
  );
}
