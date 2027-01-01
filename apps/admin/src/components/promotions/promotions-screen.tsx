"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { Tabs, cx, formatPrice } from "@technova/ui";
import { IconBolt, IconGift, IconInfo, IconPlus } from "@technova/ui/icons";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { PROMOTIONS } from "../../lib/messages.ts";
import {
  campaignOf,
  claimedTotal,
  couponState,
  formatRun,
  isSaleForEveryone,
  isFlashList,
  isSimpleCoupon,
  minimumOf,
  oldAdminLink,
  promotionRights,
  runState,
  timeLeft,
  type FlashProduct,
  type PriceList,
  type Promotion,
  type RunState,
} from "../../lib/promotions.ts";
import { QueryView } from "../screen-state.tsx";
import {
  EmptyCard,
  PageHeader,
  ResponsiveTable,
  StatTile,
  cardClass,
  pillClass,
  type Column,
} from "../ui/index.ts";
import { useNow } from "./use-now.ts";

const T = PROMOTIONS;
export type PromotionRights = ReturnType<typeof promotionRights>;
type FlashAnswer = { flash_deal: { enabled: boolean; showing: boolean; products: FlashProduct[] } };

/** The most the screen reads of each list; past it, a note says so. */
const PAGE = 200;

type SaleLists = { lists: PriceList[]; fetched: number; total: number };

/** Sale price lists staff can run as campaigns: not the bulk-price list, not for a customer group. */
async function loadSaleLists(): Promise<SaleLists> {
  const { price_lists, count } = await adminFetch<{ price_lists: PriceList[]; count?: number }>(
    `/admin/price-lists?limit=${PAGE}&order=-created_at`,
  );
  return {
    lists: price_lists.filter(isSaleForEveryone),
    fetched: price_lists.length,
    total: count ?? price_lists.length,
  };
}

/** "The newest 200 of 240 are shown", when a list stops at the page size. */
function ListCut({ fetched, total }: { fetched: number; total: number }) {
  if (total <= fetched) return null;
  return <p className="text-caption text-fg-muted">{T.listCut(fetched, total)}</p>;
}

const TONE: Record<RunState, string> = {
  live: "bg-status-success-soft text-status-success-text",
  upcoming: "bg-brand-primary-soft text-brand-primary-text",
  draft: "bg-surface-tile text-fg-secondary",
  ended: "bg-surface-tile text-fg-muted",
};

export function StatePill({ state, children }: { state: RunState; children?: React.ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-semibold whitespace-nowrap",
        TONE[state],
      )}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {children ?? T.state[state]}
    </span>
  );
}

export const discountText = (type: string, value: number) =>
  type === "percentage" ? T.campaigns.percentOff(value) : T.campaigns.amountOff(formatPrice(value));

/**
 * Promotions (B08 150:1309): sale campaigns, flash deals and, for the Owner, coupons. The tabs
 * follow `?tab=`. Nothing here is worked out that the API does not say: no revenue or ROI.
 */
export function PromotionsScreen({
  rights,
  storeHost,
}: {
  rights: PromotionRights;
  storeHost: string;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const now = useNow();
  const tab = search.get("tab") ?? "campaigns";
  const lists = useQuery({ queryKey: ["sale-lists"], queryFn: loadSaleLists });
  const coupons = useQuery({
    queryKey: ["coupons"],
    queryFn: () =>
      adminFetch<{ promotions: Promotion[]; count?: number }>(
        `/admin/promotions?limit=${PAGE}&order=-created_at`,
      ),
    enabled: rights.owner,
  });
  const flashLists = (lists.data?.lists ?? []).filter(isFlashList);
  const flash = useQueries({
    queries: flashLists.map((l) => ({
      queryKey: ["flash-deal", l.id],
      queryFn: () => adminFetch<FlashAnswer>(`/admin/price-lists/${l.id}/flash-deal`),
    })),
  });

  const states = (lists.data?.lists ?? []).map((l) => runState(l, now));
  const live = states.filter((s) => s === "live").length;
  const upcoming = states.filter((s) => s === "upcoming").length;
  const showing = flashLists.find((_, i) => flash[i]?.data?.flash_deal.showing);
  const workingCoupons = (coupons.data?.promotions ?? []).filter(
    (p) => couponState(p, now) === "live",
  ).length;

  const items = [
    {
      id: "campaigns",
      label: T.tabs.campaigns,
      panel: <CampaignsPanel query={lists} now={now} rights={rights} storeHost={storeHost} />,
    },
    {
      id: "flash",
      label: T.tabs.flash,
      panel: (
        <FlashPanel
          query={lists}
          flash={flashLists.map((l, i) => ({ list: l, answer: flash[i]?.data }))}
          now={now}
        />
      ),
    },
    ...(rights.owner
      ? [
          {
            id: "coupons",
            label: T.tabs.coupons,
            panel: <CouponsPanel query={coupons} now={now} storeHost={storeHost} />,
          },
        ]
      : []),
  ];

  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader
        title={T.title}
        meta={lists.data ? T.meta(live, upcoming) : undefined}
        actions={
          <>
            {rights.owner ? (
              <Link href="/promotions/coupons/new" className={pillClass("secondary")}>
                <IconGift size={16} aria-hidden />
                {T.newCoupon}
              </Link>
            ) : null}
            {rights.edit ? (
              <Link href="/promotions/campaigns/new" className={pillClass("primary")}>
                <IconPlus size={16} aria-hidden />
                {T.newCampaign}
              </Link>
            ) : null}
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatTile
          className="bg-surface-card shadow-float"
          label={T.tiles.campaigns}
          value={lists.data ? String(live) : "–"}
        />
        <StatTile
          className="bg-surface-card shadow-float"
          label={T.tiles.flash}
          value={showing ? showing.title : T.tiles.flashNone}
          tone={showing ? "normal" : "muted"}
          hint={showing?.ends_at ? T.flash.endsIn(timeLeft(showing.ends_at, now)) : undefined}
        />
        {rights.owner ? (
          <StatTile
            className="bg-surface-card shadow-float"
            label={T.tiles.coupons}
            value={coupons.data ? String(workingCoupons) : "–"}
          />
        ) : null}
      </div>
      <p className="flex items-start gap-2 rounded-xl bg-brand-primary-soft px-3.5 py-2.5 text-body-sm text-fg-primary">
        <IconInfo size={16} aria-hidden className="mt-0.5 shrink-0 text-brand-primary-text" />
        {T.noStacking}
      </p>
      <Tabs
        variant="pill"
        label={T.tabs.label}
        items={items}
        value={tab}
        onChange={(id) =>
          router.replace(id === "campaigns" ? "/promotions" : `/promotions?tab=${id}`, {
            scroll: false,
          })
        }
      />
    </main>
  );
}

function CampaignsPanel({
  query,
  now,
  rights,
  storeHost,
}: {
  query: ReturnType<typeof useQuery<SaleLists>>;
  now: number;
  rights: PromotionRights;
  storeHost: string;
}) {
  const C = T.campaigns;
  const columns: Column<PriceList>[] = [
    {
      key: "name",
      header: C.name,
      phone: "title",
      // Every one opens: a campaign, a first save that stopped half way (finished there), or one
      // made in the old admin (shown read-only, with the way to change it).
      cell: (l) => (
        <Link
          href={`/promotions/campaigns/${l.id}`}
          className="font-semibold text-fg-primary hover:text-brand-primary-text hover:underline"
        >
          {l.title}
        </Link>
      ),
    },
    {
      key: "discount",
      header: C.discount,
      cell: (l) => {
        const c = campaignOf(l);
        return c ? discountText(c.type, c.value) : "–";
      },
    },
    {
      key: "scope",
      header: C.appliesTo,
      cell: (l) => {
        const c = campaignOf(l);
        if (c) return C.scope(c.brand_ids.length, c.category_ids.length, c.product_ids.length);
        const old = oldAdminLink(storeHost, "price-lists", l.id);
        return old ? (
          <a href={old} className="text-brand-primary-text hover:underline">
            {C.oldAdmin}
          </a>
        ) : (
          C.madeElsewhere
        );
      },
    },
    {
      key: "runs",
      header: C.runs,
      cell: (l) => formatRun(l.starts_at ?? null, l.ends_at ?? null, T.run),
    },
    {
      key: "status",
      header: C.status,
      cell: (l) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <StatePill state={runState(l, now)} />
          {isFlashList(l) ? (
            <span className="inline-flex items-center gap-1 text-caption text-fg-secondary">
              <IconBolt size={14} aria-hidden />
              {T.tabs.flash}
            </span>
          ) : null}
        </span>
      ),
    },
  ];
  return (
    <QueryView query={query}>
      {({ lists, fetched, total }) =>
        lists.length === 0 ? (
          <EmptyCard
            title={C.emptyTitle}
            description={C.emptyBody}
            action={
              rights.edit ? (
                <Link href="/promotions/campaigns/new" className={pillClass("primary")}>
                  {T.newCampaign}
                </Link>
              ) : undefined
            }
          />
        ) : (
          <section className={cardClass} aria-label={C.caption}>
            <ResponsiveTable
              caption={C.caption}
              columns={columns}
              rows={lists}
              rowKey={(l) => l.id}
            />
            <ListCut fetched={fetched} total={total} />
          </section>
        )
      }
    </QueryView>
  );
}

const ORDER: RunState[] = ["live", "upcoming", "draft", "ended"];

function FlashPanel({
  query,
  flash,
  now,
}: {
  query: ReturnType<typeof useQuery<SaleLists>>;
  flash: { list: PriceList; answer: FlashAnswer | undefined }[];
  now: number;
}) {
  const F = T.flash;
  type Row = (typeof flash)[number] & { state: RunState };
  const columns: Column<Row>[] = [
    {
      key: "name",
      header: F.name,
      phone: "title",
      cell: (r) =>
        campaignOf(r.list) ? (
          <Link
            href={`/promotions/campaigns/${r.list.id}`}
            className="font-semibold text-fg-primary hover:text-brand-primary-text hover:underline"
          >
            {r.list.title}
          </Link>
        ) : (
          <span className="font-semibold">{r.list.title}</span>
        ),
    },
    {
      key: "runs",
      header: F.runs,
      cell: (r) => (
        <span className="flex flex-col">
          {formatRun(r.list.starts_at ?? null, r.list.ends_at ?? null, T.run)}
          {r.state === "live" && r.list.ends_at ? (
            <span className="text-caption text-fg-muted">
              {F.endsIn(timeLeft(r.list.ends_at, now))}
            </span>
          ) : r.state === "upcoming" && r.list.starts_at ? (
            <span className="text-caption text-fg-muted">
              {F.startsIn(timeLeft(r.list.starts_at, now))}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: "claimed",
      header: F.claimed,
      cell: (r) => {
        const products = r.answer?.flash_deal.products;
        if (!products) return "…";
        const total = claimedTotal(products);
        const soldOut = products.filter((p) => p.sold_out).length;
        return (
          <span className="flex flex-col gap-1">
            <span>
              {F.products(products.length)} ·{" "}
              {total ? F.claimedOf(total.claimed, total.quantity) : F.noLimit}
            </span>
            {total ? (
              <span aria-hidden className="h-1.5 w-28 overflow-hidden rounded-full bg-surface-tile">
                <span
                  className="block h-full rounded-full bg-brand-primary"
                  style={{ width: `${Math.min(100, (total.claimed / total.quantity) * 100)}%` }}
                />
              </span>
            ) : null}
            {soldOut ? (
              <span className="text-caption text-fg-muted">{F.soldOut(soldOut)}</span>
            ) : null}
          </span>
        );
      },
    },
    {
      key: "status",
      header: T.campaigns.status,
      cell: (r) => (
        <span className="flex flex-col items-start gap-1">
          <StatePill state={r.state} />
          {r.answer?.flash_deal.showing ? (
            <span className="text-caption text-status-success-text">{F.showing}</span>
          ) : null}
        </span>
      ),
    },
  ];
  return (
    <QueryView query={query}>
      {() => {
        const rows: Row[] = flash
          .map((f) => ({ ...f, state: runState(f.list, now) }))
          .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
        if (!rows.length) {
          return (
            <EmptyCard
              icon={<IconBolt size={20} />}
              title={F.emptyTitle}
              description={F.emptyBody}
            />
          );
        }
        return (
          <section className={cardClass} aria-label={F.caption}>
            <ResponsiveTable
              caption={F.caption}
              columns={columns}
              rows={rows}
              rowKey={(r) => r.list.id}
            />
          </section>
        );
      }}
    </QueryView>
  );
}

function CouponsPanel({
  query,
  now,
  storeHost,
}: {
  query: ReturnType<typeof useQuery<{ promotions: Promotion[]; count?: number }>>;
  now: number;
  storeHost: string;
}) {
  const C = T.coupons;
  const columns: Column<Promotion>[] = [
    {
      key: "code",
      header: C.code,
      phone: "title",
      cell: (p) =>
        isSimpleCoupon(p) ? (
          <Link
            href={`/promotions/coupons/${p.id}`}
            className="font-mono font-semibold text-fg-primary hover:text-brand-primary-text hover:underline"
          >
            {p.code}
          </Link>
        ) : (
          <span className="flex flex-col">
            <span className="font-mono font-semibold">{p.code}</span>
            {oldAdminLink(storeHost, "promotions", p.id) ? (
              <a
                href={oldAdminLink(storeHost, "promotions", p.id)!}
                className="text-caption text-brand-primary-text hover:underline"
              >
                {C.other}
              </a>
            ) : null}
          </span>
        ),
    },
    {
      key: "discount",
      header: C.discount,
      cell: (p) => {
        const m = p.application_method;
        const v = Number(m?.value);
        return m && Number.isFinite(v)
          ? discountText(m.type === "percentage" ? "percentage" : "amount", v)
          : "–";
      },
    },
    {
      key: "minimum",
      header: C.minimum,
      cell: (p) => {
        const min = minimumOf(p);
        return min === null ? C.none : formatPrice(min);
      },
    },
    {
      key: "runs",
      header: C.runs,
      cell: (p) => formatRun(p.campaign?.starts_at ?? null, p.campaign?.ends_at ?? null, T.run),
    },
    { key: "status", header: C.status, cell: (p) => <StatePill state={couponState(p, now)} /> },
  ];
  return (
    <QueryView query={query}>
      {({ promotions, count }) =>
        promotions.length === 0 ? (
          <EmptyCard
            icon={<IconGift size={20} />}
            title={C.emptyTitle}
            description={C.emptyBody}
            action={
              <Link href="/promotions/coupons/new" className={pillClass("primary")}>
                {T.newCoupon}
              </Link>
            }
          />
        ) : (
          <section className={cardClass} aria-label={C.caption}>
            <ResponsiveTable
              caption={C.caption}
              columns={columns}
              rows={promotions}
              rowKey={(p) => p.id}
            />
            <ListCut fetched={promotions.length} total={count ?? promotions.length} />
          </section>
        )
      }
    </QueryView>
  );
}
