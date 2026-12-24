import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { openDeletionRequest } from "./account-deletion-request";
import { named } from "./personal-data";
import { CURRENCY } from "./seed-store";

// One customer's figures for the admin customer page (issue 334). Every query is bound to this
// customer's id (leads: their phone, the only key a lead has) and reads an index, so it stays
// quick however many orders the shop has:
//   order         IDX_order_customer_id (customer_id) where deleted_at is null
//   order_summary IDX_order_summary_order_id_version (order_id, version)
//   return        IDX_return_order_id (order_id)
//   quotation     IDX_quotation_customer_id (customer_id)
//   wishlist_item IDX_wishlist_item_customer_id_variant_id_unique (customer_id, variant_id)
//   builder_lead  IDX_builder_lead_status (status): open leads only, then the phone
// Reviews and alerts have no index that starts with the customer; those tables hold one row per
// customer and product, far fewer than orders, and are read through their "live rows" indexes.

type Pg = {
  raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

export type CustomerSummary = {
  customer_id: string;
  reviews_count: number;
  wishlist_count: number;
  /** Null without `orders.view`. */
  orders: {
    /** Placed orders, cancelled ones included; drafts never. */
    count: number;
    cancelled_count: number;
    last_order_at: string | null;
    /** Returns that were not cancelled (a sign of COD risk). */
    returns_count: number;
    /** Money leaves out cancelled orders and drafts. Whole taka. */
    total_spent: number;
    /** Received so far, less refunds. */
    paid_total: number;
    average_order_value: number | null;
    currency_code: string;
  } | null;
  /** Null without `demand.view`. */
  demand: {
    /** Quotations the customer can still accept. */
    open_quotations: number;
    /** Open installation and engineer requests from this customer's phone. */
    open_leads: number;
    /** Active "notify me" and price alerts. */
    active_alerts: number;
    /** When the customer asked to delete the account, while that is open (issue 223). */
    deletion_requested_at: string | null;
  } | null;
};

const num = (v: unknown) => Number(v ?? 0);

/** 404 when there is no such customer. `see` says which blocks this staff member may read. */
export async function customerSummary(
  container: MedusaContainer,
  customerId: string,
  see: { orders: boolean; demand: boolean },
): Promise<CustomerSummary> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const one = async (sql: string, bindings: unknown[]) => (await pg.raw(sql, bindings)).rows[0]!;

  const { rows } = await pg.raw(
    `select id, email, phone from customer where id = ? and deleted_at is null`,
    [customerId],
  );
  const customer = rows[0] as
    { id: string; email: string | null; phone: string | null } | undefined;
  if (!customer) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Customer not found");

  // Leads store a mobile as 01XXXXXXXXX (lib/personal-data).
  const phone = named(customer).phone;

  const [counts, orders, demand, deletion] = await Promise.all([
    one(
      `select
         (select count(*) from product_review
           where customer_id = ? and deleted_at is null) as reviews,
         (select count(*) from wishlist_item
           where customer_id = ? and deleted_at is null) as wishlist`,
      [customerId, customerId],
    ),
    see.orders
      ? one(
          `select count(*) as placed,
                  count(*) filter (where not live) as cancelled,
                  max(created_at) as last_order_at,
                  coalesce(sum(total) filter (where live), 0) as total_spent,
                  coalesce(sum(paid) filter (where live), 0) as paid_total,
                  (select count(*) from "return" r
                     join "order" ro on ro.id = r.order_id
                    where ro.customer_id = ? and ro.deleted_at is null
                      and ro.is_draft_order = false
                      and r.deleted_at is null and r.status <> 'canceled') as returns
             from (
               select o.created_at,
                      (o.status <> 'canceled' and o.canceled_at is null) as live,
                      coalesce((s.totals->>'current_order_total')::numeric, 0) as total,
                      coalesce((s.totals->>'paid_total')::numeric, 0)
                        - coalesce((s.totals->>'refunded_total')::numeric, 0) as paid
                 from "order" o
                 left join order_summary s
                   on s.order_id = o.id and s.version = o.version and s.deleted_at is null
                where o.customer_id = ? and o.deleted_at is null and o.is_draft_order = false
             ) t`,
          [customerId, customerId],
        )
      : null,
    see.demand
      ? one(
          `select
             (select count(*) from quotation
               where customer_id = ? and deleted_at is null
                 and status = 'quoted' and expires_at > now()) as quotations,
             (select count(*) from builder_lead
               where status = 'open' and deleted_at is null
                 and cast(? as text) is not null and phone = ?) as leads,
             (select count(*) from stock_alert
               where customer_id = ? and status = 'active' and deleted_at is null)
             + (select count(*) from price_alert
                 where customer_id = ? and status = 'active' and deleted_at is null) as alerts`,
          [customerId, phone, phone, customerId, customerId],
        )
      : null,
    see.demand ? openDeletionRequest(container, customerId) : null,
  ]);

  const live = orders ? num(orders.placed) - num(orders.cancelled) : 0;
  return {
    customer_id: customerId,
    reviews_count: num(counts.reviews),
    wishlist_count: num(counts.wishlist),
    orders: orders && {
      count: num(orders.placed),
      cancelled_count: num(orders.cancelled),
      last_order_at: orders.last_order_at
        ? new Date(orders.last_order_at as string).toISOString()
        : null,
      returns_count: num(orders.returns),
      total_spent: num(orders.total_spent),
      paid_total: num(orders.paid_total),
      average_order_value: live ? Math.round(num(orders.total_spent) / live) : null,
      currency_code: CURRENCY,
    },
    demand: demand && {
      open_quotations: num(demand.quotations),
      open_leads: num(demand.leads),
      active_alerts: num(demand.alerts),
      deletion_requested_at: deletion?.created_at ?? null,
    },
  };
}
