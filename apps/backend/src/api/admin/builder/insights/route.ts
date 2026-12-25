import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { BUILDER_STEPS, funnel, insightsRange } from "../../../../lib/builder/insights";
import { dhakaToday } from "../../../../lib/builder-lead";
import { can, staffAccess } from "../../../../lib/rbac/guard";

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

/**
 * GET /admin/builder/insights?from=YYYY-MM-DD&to=YYYY-MM-DD (`settings.view` or `builder.edit`,
 * issue 569): the Package Builder's numbers for those days in Bangladesh time (default: the last
 * 30 days). `cctv` and `quick_quote` come from the anonymous daily counter (`builder_metric`, one
 * count per page view and event, so a reload counts again); `records` are counted from what the
 * shop already stores (saved packages, quotations, shared links, leads, carts); `orders`,
 * `quote_to_order` and `notify_me` from its orders, draft and cancelled ones left out. `orders`
 * (how many, the averages, the installation share) is only for a role that may see orders
 * (`orders.view`, issue 1637); another role gets the rest without it. Counts and averages only:
 * no customer, cart or order is named.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const q = req.query as { from?: unknown; to?: unknown };
  const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const range = insightsRange(text(q.from), text(q.to), dhakaToday());
  if (!range) {
    res.status(400).json({
      type: "invalid_data",
      message: "Choose a start and end date (YYYY-MM-DD), at most a year apart.",
    });
    return;
  }
  const seesOrders = can(staffAccess(req), "orders.view");
  const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  // Each condition takes the range's two instants, in order.
  const in_ = (column: string) => `${column} >= ? and ${column} < ?`;
  const span = (times: number) =>
    Array.from({ length: times }, () => [range.start, range.end]).flat();
  // An order line that belongs to a builder package (`metadata.package`, lib/builder/cart-package.ts).
  // `oi.deleted_at is null` also lets Postgres use Medusa's index on `order_item.order_id`, which
  // covers live rows only: without it every order read the whole table (issue 1637).
  const packageLine = (extra = "") =>
    `exists (select 1 from order_item oi join order_line_item li on li.id = oi.item_id
      where oi.order_id = o.id and oi.deleted_at is null
        and li.metadata->'package' is not null${extra})`;
  const [metrics, records, orders, quotes, alerts] = await Promise.all([
    pg.raw(
      `select kind, event, sum(count)::int as n from builder_metric
       where day >= ? and day <= ? and deleted_at is null group by kind, event`,
      [range.from, range.to],
    ),
    pg.raw(
      `select
        (select count(*) from saved_package where ${in_("created_at")})::int as saved_packages,
        (select count(*) from quotation where source = 'builder' and ${in_("created_at")})::int as quotations,
        (select count(*) from quotation where source = 'builder' and ${in_("accepted_at")})::int as quotations_accepted,
        (select count(*) from shared_package where deleted_at is null and fingerprint not like 'quotation:%' and ${in_("created_at")})::int as shared_links,
        (select count(*) from builder_lead where kind = 'site_survey' and ${in_("created_at")})::int as site_surveys,
        (select count(*) from builder_lead where kind = 'engineer' and ${in_("created_at")})::int as engineer_requests,
        (select count(distinct metadata->'package'->>'id') from cart_line_item
          where metadata->'package' is not null and ${in_("created_at")})::int as packages_in_carts`,
      span(7),
    ),
    // Orders placed in the range, cancelled and draft ones left out. The installation is never an
    // order line: a package line says how its installation is priced, or `self` / `off` for none.
    // Not read for a role that may not see orders.
    seesOrders &&
      pg.raw(
        `select count(*)::int as total,
        count(*) filter (where has_package)::int as with_package,
        count(*) filter (where installs)::int as with_installation,
        round(avg(total) filter (where has_package), 2)::float as package_aov,
        round(avg(total) filter (where not has_package), 2)::float as other_aov
       from (
        select (os.totals->>'current_order_total')::numeric as total,
          ${packageLine()} as has_package,
          ${packageLine(` and li.metadata->'package'->>'install' in ('band', 'per_door', 'survey', 'phone')`)} as installs
        from "order" o
        left join order_summary os on os.order_id = o.id and os.version = o.version and os.deleted_at is null
        where o.deleted_at is null and o.canceled_at is null and o.is_draft_order = false
          and ${in_("o.created_at")}
       ) placed`,
        span(1),
      ),
    // Quotations made in the range, and how many became an order (through the cart the customer
    // accepted them into) within 7 days of the quote.
    pg.raw(
      `select count(*)::int as quotations,
        count(*) filter (where exists (
          select 1 from order_cart oc join "order" o on o.id = oc.order_id
          where oc.cart_id = q.cart_id and oc.deleted_at is null and o.deleted_at is null
            and o.canceled_at is null and o.is_draft_order = false
            and o.created_at < q.quoted_at + interval '7 days'
        ))::int as ordered_within_7_days
       from quotation q where q.source = 'builder' and q.deleted_at is null and ${in_("q.created_at")}`,
      span(1),
    ),
    // "Notify me" emails sent in the range. Only an alert of a signed-in customer can be followed
    // to an order (same account, same product, placed after the email); a guest's cannot.
    pg.raw(
      `select count(*)::int as notified,
        count(a.customer_id)::int as notified_with_account,
        count(*) filter (where a.customer_id is not null and exists (
          select 1 from "order" o
          join order_item oi on oi.order_id = o.id and oi.deleted_at is null
          join order_line_item li on li.id = oi.item_id
          where o.customer_id = a.customer_id and li.variant_id = a.variant_id
            and o.deleted_at is null and o.canceled_at is null and o.is_draft_order = false
            and o.created_at >= a.notified_at
        ))::int as purchased
       from stock_alert a where a.deleted_at is null and ${in_("a.notified_at")}`,
      span(1),
    ),
  ]);
  const n = (kind: string, event: string) =>
    Number(metrics.rows.find((r) => r.kind === kind && r.event === event)?.n ?? 0);
  const reached = [
    n("cctv", "start"),
    ...Array.from({ length: BUILDER_STEPS - 1 }, (_, i) => n("cctv", `step_${i + 2}`)),
  ];
  res.json({
    from: range.from,
    to: range.to,
    cctv: {
      started: reached[0],
      ...funnel(reached),
      completed: reached[BUILDER_STEPS - 1],
      quote_pdfs: n("cctv", "quote_pdf"),
    },
    quick_quote: { started: n("quick_quote", "start"), completed: n("quick_quote", "complete") },
    records: records.rows[0],
    ...(orders && { orders: orders.rows[0] }),
    quote_to_order: quotes.rows[0],
    notify_me: alerts.rows[0],
  });
}
