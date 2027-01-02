import { formatPrice } from "@technova/ui";
import { HOME } from "./messages.ts";
import { oldAdminPage } from "./nav.ts";
import type { Tab } from "./orders.ts";

/**
 * Home, B01 Command Center (issue 2360, slice 5): what each tile shows, made from the answers of
 * existing Admin API routes. Nothing is counted or decided here that the API does not say; these
 * only pick numbers out of answers and say where each tile leads.
 */

/** A tile or row that leads somewhere. `external`: a screen of the old admin, in a new tab. */
export type Link = { href: string; external?: boolean };

export type Tone = "danger" | "warning" | "info" | "success" | "muted";

/**
 * A number with a label, for Home's tiles, queue rows and health rows. `link` is null when there is
 * nowhere to go (no valid shop host for the old admin): the number still shows.
 */
export type HomeItem = {
  id: string;
  link: Link | null;
  label: string;
  count: number;
  /** A second line (queue rows, tiles). */
  hint?: string;
  /** Replaces the count as the shown value (cash to settle shows taka). */
  value?: string;
  tone: Tone;
};

/** A screen of the old admin as a Home link, in a new tab. Null without a valid host. */
export function oldAdminLink(storeHost: string, path: `/${string}`): Link | null {
  const href = oldAdminPage(storeHost, path);
  return href ? { href, external: true } : null;
}

/** The shop's clock: Dhaka, UTC+6 all year. */
function dhaka(now: Date): Date {
  return new Date(now.getTime() + 6 * 60 * 60 * 1000);
}

/** "Good morning" until noon, "Good afternoon" until 5 PM, then "Good evening" (Dhaka time). */
export function greeting(now: Date): string {
  const hour = dhaka(now).getUTCHours();
  if (hour < 12) return HOME.greeting.morning;
  if (hour < 17) return HOME.greeting.afternoon;
  return HOME.greeting.evening;
}

/** "Friday, 1 January", in Dhaka. */
export function dayLine(now: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Asia/Dhaka",
  }).format(now);
}

// --- Orders waiting: GET /admin/order-queue (orders.view), GET /admin/cod-cash (payments.mark_paid) ---

export type QueueCounts = Partial<Record<"new" | "paid" | "packed", number>>;
/** The queue's answer: counts per status over the date range it used, and whether it was capped. */
export type Queue = { counts: QueueCounts; from?: string; to?: string; capped?: boolean };
export type CodCash = { orders: { amount: number | null }[] };

/**
 * The orders waiting at each step, over the queue's date range (not only today's: yesterday's
 * unpacked orders still wait), then cash to settle.
 */
export function todayTiles(
  queue: Queue | null,
  cod: CodCash | null,
  old: (path: `/${string}`) => Link | null,
): HomeItem[] {
  const T = HOME.today;
  const orders = (tab: Tab): Link => ({ href: `/orders?tab=${tab}` });
  const tiles: HomeItem[] = [];
  if (queue) {
    const c = queue.counts;
    tiles.push(
      {
        id: "new",
        label: T.new,
        hint: T.newHint,
        count: c.new ?? 0,
        tone: "warning",
        link: orders("new"),
      },
      {
        id: "paid",
        label: T.paid,
        hint: T.paidHint,
        count: c.paid ?? 0,
        tone: "info",
        link: orders("paid"),
      },
      {
        id: "packed",
        label: T.packed,
        hint: T.packedHint,
        count: c.packed ?? 0,
        tone: "success",
        link: orders("packed"),
      },
    );
  }
  if (cod) {
    const known = cod.orders.filter((o) => typeof o.amount === "number");
    const unknown = cod.orders.length - known.length;
    const total = known.reduce((sum, o) => sum + (o.amount ?? 0), 0);
    tiles.push({
      id: "cash",
      label: T.cash,
      // An amount our records do not say is never a zero: the total is a floor, or unknown.
      hint: T.cashHint(cod.orders.length, unknown),
      count: cod.orders.length,
      value: !unknown
        ? formatPrice(total)
        : known.length
          ? T.atLeast(formatPrice(total))
          : T.amountUnknown,
      tone: cod.orders.length ? "danger" : "muted",
      link: old("/cash-on-delivery"),
    });
  }
  return tiles;
}

/** "2 Dec – 1 Jan", a Dhaka day range of the queue (YYYY-MM-DD), for the section's meta line. */
function shortDay(day: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/**
 * What the three order tiles cover (not cash to settle): the date range the queue used (all dates
 * when it had none), and its cap.
 */
export function queueRange(queue: Queue): string {
  const T = HOME.today;
  const range =
    queue.from && queue.to ? T.range(shortDay(queue.from), shortDay(queue.to)) : T.allDates;
  return queue.capped ? `${range} · ${T.capped}` : range;
}

// --- Needs attention: one row per kind of waiting work, only when something waits ---

export type Unsettled = { payments: unknown[]; unclear_refunds: unknown[]; notes: unknown[] };
export type DemandSummary = { alerts_active: number; requests_open: number };
export type Listed = { count: number };
export type ReorderReport = { count: number };
export type SystemStatus = {
  parts: Record<string, string>;
  emails: { failed: number } | null;
  order_alerts: boolean | null;
};

export type AttentionInput = {
  unsettled?: Unsettled | null;
  demand?: DemandSummary | null;
  reviews?: Listed | null;
  questions?: Listed | null;
  checks?: number | null;
  reorder?: ReorderReport | null;
  system?: SystemStatus | null;
};

/** What waits for staff, most urgent first. A kind whose answer is missing or zero is left out. */
export function attentionRows(
  input: AttentionInput,
  old: (path: `/${string}`) => Link | null,
): HomeItem[] {
  const A = HOME.attention;
  const rows: HomeItem[] = [];
  const add = (item: Omit<HomeItem, "link">, path: `/${string}` | Link) => {
    if (item.count > 0) {
      rows.push({ ...item, link: typeof path === "string" ? old(path) : path });
    }
  };
  const u = input.unsettled;
  if (u) {
    const count = u.payments.length + u.unclear_refunds.length + u.notes.length;
    add(
      { id: "unsettled", label: A.unsettled(count), hint: A.unsettledHint, count, tone: "danger" },
      "/order-queue",
    );
  }
  const s = input.system;
  if (s) {
    const count = systemProblems(s);
    add(
      { id: "system", label: A.system(count), hint: A.systemHint, count, tone: "danger" },
      "/settings/system-status",
    );
  }
  if (input.reviews || input.questions) {
    // A read that failed (or was not made) is left out of the label, never shown as 0.
    const reviews = input.reviews?.count ?? null;
    const questions = input.questions?.count ?? null;
    add(
      {
        id: "reviews",
        label: A.reviews(reviews, questions),
        hint: A.reviewsHint,
        count: (reviews ?? 0) + (questions ?? 0),
        tone: "info",
      },
      // Its own screen (issue 427), on the tab where something waits.
      { href: reviews ? "/reviews" : "/reviews?tab=unanswered" },
    );
  }
  const d = input.demand;
  if (d) {
    add(
      {
        id: "demand",
        label: A.demand(d.requests_open),
        hint: A.demandHint(d.alerts_active),
        count: d.requests_open,
        tone: "info",
      },
      "/demand",
    );
  }
  if (typeof input.checks === "number") {
    add(
      {
        id: "checks",
        label: A.checks(input.checks),
        hint: A.checksHint,
        count: input.checks,
        tone: "warning",
      },
      "/products-overview?tab=needs_check",
    );
  }
  const r = input.reorder;
  if (r) {
    add(
      {
        id: "reorder",
        label: A.reorder(r.count),
        hint: A.reorderHint,
        count: r.count,
        tone: "warning",
      },
      "/stock-by-location",
    );
  }
  return rows;
}

/** Parts that are down, emails that failed, and no one getting order alerts. */
export function systemProblems(s: SystemStatus): number {
  const down = Object.values(s.parts).filter((state) => state === "down").length;
  return down + (s.emails && s.emails.failed > 0 ? 1 : 0) + (s.order_alerts === false ? 1 : 0);
}

// --- Catalogue health: GET /admin/products-overview counts (catalogue.view) ---

/** Each gap, the overview tab that counts it, and the list that shows it. */
const GAPS: readonly {
  id: string;
  tab: string;
  href: string;
  /** Not in the new products list yet: the old admin's list, filtered the same way. */
  old?: true;
}[] = [
  { id: "no_price", tab: "no_price", href: "/catalogue?noprice=1" },
  { id: "needs_photo", tab: "needs_photo", href: "/products-overview?tab=needs_photo", old: true },
  { id: "missing_seo", tab: "missing_seo", href: "/catalogue?tab=missing_seo" },
  { id: "out_of_stock", tab: "out_of_stock", href: "/catalogue?tab=out_of_stock" },
  { id: "low_stock", tab: "low_stock", href: "/catalogue?tab=low_stock" },
  { id: "draft", tab: "draft", href: "/catalogue?tab=draft" },
];

/**
 * The catalogue's gaps as the overview counts them. A stock gap shows only when the overview sent
 * its count (roles with `stock.view`).
 */
export function catalogueRows(
  counts: Record<string, number>,
  old: (path: `/${string}`) => Link | null,
): HomeItem[] {
  const C = HOME.catalogue;
  const rows: HomeItem[] = [];
  for (const gap of GAPS) {
    const count = counts[gap.tab];
    if (typeof count !== "number") continue;
    const link = gap.old ? old(gap.href as `/${string}`) : { href: gap.href };
    const tone: Tone =
      count === 0 ? "success" : gap.id === "draft" || gap.id === "low_stock" ? "warning" : "danger";
    rows.push({ id: gap.id, label: C.gaps[gap.id as keyof typeof C.gaps], count, tone, link });
  }
  return rows;
}

// --- Store health: GET /admin/system-status (settings.view) ---

const PARTS = ["database", "redis", "search", "email", "storage", "purge"] as const;

/** One row per part of the shop's machinery, in plain words. */
export function healthRows(
  s: SystemStatus,
): { id: string; label: string; state: string; tone: Tone }[] {
  const H = HOME.health;
  return PARTS.filter((p) => p in s.parts).map((p) => {
    const state = s.parts[p] ?? "unknown";
    const tone: Tone =
      state === "ok"
        ? "success"
        : state === "down"
          ? "danger"
          : state === "not_configured"
            ? "muted"
            : "warning";
    return {
      id: p,
      label: H.parts[p],
      state: H.states[state as keyof typeof H.states] ?? H.states.unknown,
      tone,
    };
  });
}

// --- Recent activity: GET /admin/audit (audit.view) ---

export type AuditEntry = {
  id: string;
  action: string;
  entity_type: string;
  actor_email: string | null;
  created_at: string;
};

/** "price.update" → "Price update"; "order.cod_call" → "Order cod call". */
export function actionLabel(action: string): string {
  const words = action.replace(/[._-]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : action;
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function timeAgo(at: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(at)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return HOME.activity.justNow;
  if (minutes < 60) return HOME.activity.minutes(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return HOME.activity.hours(hours);
  return HOME.activity.days(Math.floor(hours / 24));
}
