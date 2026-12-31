import { createHash } from "node:crypto";
import { uncountedOf } from "./payments/unsettled-payments";

// What the Owner has to read and confirm before an erase (issue 223). In a file of its own: the page
// reads it (customer-open-points.ts), and the erase reads it again inside its transaction
// (personal-data.ts).

export type Pg = {
  raw(sql: string, bindings: unknown): Promise<{ rows: Record<string, unknown>[] }>;
};

export type Warnings = {
  /** Orders with a return that staff have not finished or cancelled. */
  open_returns: number[];
  /** Delivered products still under warranty, the longest cover first. `until`: YYYY-MM-DD. */
  warranty: { order: number; title: string; until: string }[];
  /** Whole taka the customer still has to pay, per order (cancelled orders never). */
  unpaid: { order: number; amount: number }[];
  /**
   * Whole taka the shop holds above the order's total, per order: a refund to check. Also online
   * money that no order counts; `order` is null when it was paid and no order was made.
   */
  owed: { order: number | null; amount: number }[];
};

/**
 * The points the Owner has to confirm before an erase, as one value: the erase sends back the one
 * that was on the screen, so a point that came in since is noticed.
 */
export function fingerprintOf(p: Warnings): string | null {
  const points = [p.open_returns, p.warranty, p.unpaid, p.owed];
  if (!points.some((list) => list.length)) return null;
  return createHash("sha256").update(JSON.stringify(points)).digest("hex");
}

/**
 * One query after the other: a transaction has one connection. Every query is bound to this
 * customer's id and starts from IDX_order_customer_id, or to one order (issue 2059).
 */
export async function warningsOf(
  pg: Pg,
  of: { customerId: string } | { orderId: string },
): Promise<Warnings> {
  const [whose, id] = "orderId" in of ? ["o.id", of.orderId] : ["o.customer_id", of.customerId];
  const rows = async (sql: string, bindings: unknown[]) => (await pg.raw(sql, bindings)).rows;
  const returns = await rows(
    `select distinct o.display_id from "return" r join "order" o on o.id = r.order_id
        where ${whose} = ? and o.deleted_at is null and o.is_draft_order = false
          and r.deleted_at is null and r.canceled_at is null
          and r.status in ('open', 'requested', 'partially_received')
        order by o.display_id`,
    [id],
  );
  // A cancelled order has nothing left to pay, but may still hold the customer's money.
  const money = await rows(
    `select display_id, due from (
         select o.display_id,
                round((case when o.status = 'canceled' or o.canceled_at is not null then 0
                       else coalesce((s.totals->>'current_order_total')::numeric, 0) end)
                  - coalesce((s.totals->>'paid_total')::numeric, 0)
                  + coalesce((s.totals->>'refunded_total')::numeric, 0)) as due
           from "order" o
           join order_summary s
             on s.order_id = o.id and s.version = o.version and s.deleted_at is null
          where ${whose} = ? and o.deleted_at is null and o.is_draft_order = false
       ) t where due <> 0 order by display_id`,
    [id],
  );
  // The storefront's rule (lib/warranty.ts): whole months from the first delivery, a Dhaka day.
  // No months, or something that is not a number, gives no date.
  const warranty = await rows(
    `select display_id, title, to_char(until, 'YYYY-MM-DD') as until from (
         select o.display_id, li.title,
                (d.day + make_interval(months =>
                  case when jsonb_typeof(p.metadata->'warranty') = 'number'
                       then nullif(least((p.metadata->>'warranty')::numeric, 1200)::int, 0)
                  end))::date as until
           from "order" o
           join lateral (
             select (min(f.delivered_at) at time zone 'Asia/Dhaka')::date as day
               from order_fulfillment ofl join fulfillment f on f.id = ofl.fulfillment_id
              where ofl.order_id = o.id and ofl.deleted_at is null and f.deleted_at is null
                and f.delivered_at is not null and f.canceled_at is null
           ) d on d.day is not null
           join order_item oi
             on oi.order_id = o.id and oi.version = o.version and oi.deleted_at is null
            and oi.delivered_quantity > oi.return_received_quantity
           join order_line_item li on li.id = oi.item_id
           join product p on p.id = li.product_id
          where ${whose} = ? and o.deleted_at is null and o.is_draft_order = false
            and o.canceled_at is null
       ) t
        where until >= (now() at time zone 'Asia/Dhaka')::date
        order by t.until desc, display_id, title`,
    [id],
  );
  const uncounted = await uncountedOf("orderId" in of ? { orderIds: [of.orderId] } : of, pg);
  const amounts = money.map((r) => ({ order: Number(r.display_id), amount: Number(r.due) }));
  return {
    open_returns: returns.map((r) => Number(r.display_id)),
    warranty: warranty.map((r) => ({
      order: Number(r.display_id),
      title: String(r.title),
      until: String(r.until),
    })),
    unpaid: amounts.filter((a) => a.amount > 0),
    owed: [
      ...amounts.filter((a) => a.amount < 0).map((a) => ({ ...a, amount: -a.amount })),
      ...uncounted.map((u) => ({ ...u, amount: Math.ceil(u.amount) })),
    ],
  };
}
