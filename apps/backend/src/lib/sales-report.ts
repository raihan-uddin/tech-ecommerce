import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { getOrdersListWorkflow } from "@medusajs/medusa/core-flows";
import { dhakaDay } from "./order-queue";
import { overReturns } from "./order-return";
import { getStoreStatus, STORE_STATUSES, type StoreStatus } from "./order-status";
import { paymentFeeOf } from "./settings/schemas";

/**
 * Sales report of Insights (issue 452, first slice of #446), read only.
 *
 * - Orders: placed orders (not drafts, not deleted) in the period (Dhaka days, both included),
 *   less the cancelled ones. Revenue: the sum of their totals, as the order queue shows each total
 *   (products, delivery and fees, after discounts). Average: revenue ÷ orders.
 * - The period before: as many days, ending the day before `from`.
 * - By status: every placed order of the period by its store status (lib/order-status.ts), with
 *   the order queue's rule for returns that are over, so the counts match the queue's tabs.
 * - Top products and brands: the product lines of the period's orders that are not cancelled (the
 *   online-payment fee line is no product), by revenue of the line totals, then units.
 *
 * Figures are as ordered: returns are not taken off. No customer data leaves this file.
 */

export const REPORT_MAX_DAYS = 366;
export const REPORT_DEFAULT_DAYS = 30;
export const REPORT_TOP = 10;
/** Orders read per page, and most orders one period may hold before it is refused. */
const PAGE = 500;
export const REPORT_MAX_ORDERS = 20000;

const DAY_MS = 24 * 60 * 60 * 1000;

export type SalesTotals = { orders: number; revenue: number; average: number };
export type TopRow = { id: string | null; name: string | null; units: number; revenue: number };
export type SalesReport = {
  from: string;
  to: string;
  previous: { from: string; to: string };
  current: SalesTotals;
  before: SalesTotals;
  by_status: Record<StoreStatus, number>;
  top_products: TopRow[];
  top_brands: TopRow[];
};

export type ReportOrder = {
  status?: string | null;
  canceled_at?: unknown;
  payment_status?: string | null;
  fulfillment_status?: string | null;
  total?: unknown;
  items?: {
    product_id?: string | null;
    product_title?: string | null;
    title?: string | null;
    quantity?: unknown;
    total?: unknown;
    metadata?: Record<string, unknown> | null;
  }[];
  returns?: { id?: string; status?: string | null; canceled_at?: unknown }[] | null;
};

const money = (n: number) => Math.round(n * 100) / 100;
const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const dhakaToday = (now: Date) =>
  new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** The period asked for, checked, and the period before it. Throws INVALID_DATA. */
export function reportRange(
  query: { from?: string; to?: string },
  now = new Date(),
): { from: string; to: string; previous: { from: string; to: string } } {
  const to = query.to ?? dhakaToday(now);
  const from = query.from ?? shiftDay(to, -(REPORT_DEFAULT_DAYS - 1));
  if (!dhakaDay(from) || !dhakaDay(to)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "from and to are days like 2026-12-10");
  }
  const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
  if (days < 1) throw new MedusaError(MedusaError.Types.INVALID_DATA, "from is after to");
  if (days > REPORT_MAX_DAYS) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `A report covers at most ${REPORT_MAX_DAYS} days.`,
    );
  }
  const prevTo = shiftDay(from, -1);
  return { from, to, previous: { from: shiftDay(prevTo, -(days - 1)), to: prevTo } };
}

export function totalsOf(orders: readonly ReportOrder[]): SalesTotals {
  const live = orders.filter((o) => getStoreStatus(o) !== "cancelled");
  const revenue = money(live.reduce((sum, o) => sum + Number(o.total ?? 0), 0));
  return {
    orders: live.length,
    revenue,
    average: live.length ? money(revenue / live.length) : 0,
  };
}

export function statusCounts(orders: readonly ReportOrder[]): Record<StoreStatus, number> {
  const counts = Object.fromEntries(STORE_STATUSES.map((s) => [s, 0])) as Record<
    StoreStatus,
    number
  >;
  for (const o of orders) counts[getStoreStatus(o)] += 1;
  return counts;
}

/** Sums lines by `keyOf`, most revenue first (then units, then name), the first REPORT_TOP. */
function rank<T>(
  lines: readonly T[],
  keyOf: (line: T) => { id: string | null; name: string | null },
  amounts: (line: T) => { units: number; revenue: number },
): TopRow[] {
  const rows = new Map<string, TopRow>();
  for (const line of lines) {
    const { id, name } = keyOf(line);
    const row = rows.get(id ?? "") ?? { id, name, units: 0, revenue: 0 };
    const a = amounts(line);
    row.units += a.units;
    row.revenue += a.revenue;
    rows.set(id ?? "", row);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, revenue: money(r.revenue) }))
    .sort(
      (a, b) =>
        b.revenue - a.revenue || b.units - a.units || (a.name ?? "").localeCompare(b.name ?? ""),
    )
    .slice(0, REPORT_TOP);
}

type Line = { product_id: string | null; title: string | null; units: number; revenue: number };

export function productLines(orders: readonly ReportOrder[]): Line[] {
  return orders
    .filter((o) => getStoreStatus(o) !== "cancelled")
    .flatMap((o) => o.items ?? [])
    .filter((i) => !paymentFeeOf(i as Parameters<typeof paymentFeeOf>[0]))
    .map((i) => ({
      product_id: i.product_id ?? null,
      title: i.product_title ?? i.title ?? null,
      units: Number(i.quantity ?? 0),
      revenue: Number(i.total ?? 0),
    }));
}

export function topProducts(lines: readonly Line[]): TopRow[] {
  return rank(
    lines,
    (l) => ({ id: l.product_id, name: l.title }),
    (l) => l,
  );
}

/** `brands`: product id → its brand. A product with no brand is one row with id and name null. */
export function topBrands(
  lines: readonly Line[],
  brands: ReadonlyMap<string, { id: string; name: string }>,
): TopRow[] {
  return rank(
    lines,
    (l) => brands.get(l.product_id ?? "") ?? { id: null, name: null },
    (l) => l,
  );
}

const FIELDS = [
  "id",
  "status",
  "canceled_at",
  "total",
  "items.product_id",
  "items.product_title",
  "items.title",
  "items.quantity",
  "items.total",
  "items.metadata",
  "returns.id",
  "returns.status",
  "returns.canceled_at",
];

/** Every placed order of the period (Dhaka days), page by page, with the queue's return rule. */
export async function loadReportOrders(
  container: MedusaContainer,
  range: { from: string; to: string },
): Promise<ReportOrder[]> {
  const created = { $gte: dhakaDay(range.from)!, $lt: dhakaDay(range.to, true)! };
  const orders: ReportOrder[] = [];
  for (let skip = 0; ; skip += PAGE) {
    const { result } = await getOrdersListWorkflow(container).run({
      input: {
        fields: FIELDS,
        variables: {
          filters: { is_draft_order: false, created_at: created },
          order: { created_at: "ASC", id: "ASC" },
          skip,
          take: PAGE,
        },
      },
    });
    const { rows, metadata } = result as unknown as {
      rows: ReportOrder[];
      metadata: { count: number };
    };
    if (metadata.count > REPORT_MAX_ORDERS) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `This period holds more than ${REPORT_MAX_ORDERS} orders. Choose a shorter period.`,
      );
    }
    orders.push(...rows);
    if (!rows.length || orders.length >= metadata.count) break;
  }
  // Medusa can keep "partially received" after the last product arrived (issue 1900), as the queue.
  const partly = orders.flatMap((o) =>
    (o.returns ?? []).filter((r) => r.status === "partially_received").map((r) => r.id!),
  );
  const over = await overReturns(container, partly);
  return orders.map((o) => ({ ...o, returns: o.returns?.filter((r) => !over.has(r.id!)) }));
}

async function brandsOf(container: MedusaContainer, productIds: string[]) {
  if (!productIds.length) return new Map<string, { id: string; name: string }>();
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { rows } = (await pg.raw(
    `select l.product_id, b.id, b.name
       from product_product_brand_brand l
       join brand b on b.id = l.brand_id and b.deleted_at is null
      where l.deleted_at is null and l.product_id = any(?)`,
    [productIds],
  )) as { rows: { product_id: string; id: string; name: string }[] };
  return new Map(rows.map((r) => [r.product_id, { id: r.id, name: r.name }]));
}

export async function salesReport(
  container: MedusaContainer,
  query: { from?: string; to?: string },
  now = new Date(),
): Promise<SalesReport> {
  const range = reportRange(query, now);
  const [current, before] = await Promise.all([
    loadReportOrders(container, range),
    loadReportOrders(container, range.previous),
  ]);
  const lines = productLines(current);
  const ids = [...new Set(lines.map((l) => l.product_id).filter((id): id is string => !!id))];
  return {
    from: range.from,
    to: range.to,
    previous: range.previous,
    current: totalsOf(current),
    before: totalsOf(before),
    by_status: statusCounts(current),
    top_products: topProducts(lines),
    top_brands: topBrands(lines, await brandsOf(container, ids)),
  };
}
