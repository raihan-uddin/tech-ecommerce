import { createHash } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  openDeletionRequest,
  requestEmail,
  type DeletionRequest,
} from "./account-deletion-request";
import { uncountedOf } from "./payments/unsettled-payments";
import {
  ADDRESSES_WITH_PHONE,
  keptForOthers,
  named,
  openOrders,
  personalDataCustomer,
  SAME_EMAIL,
  SAME_PHONE,
  type KeptForOthers,
} from "./personal-data";

// What is still running with a customer, shown to the Owner before an erase (issue 223). Open
// orders refuse the erase (lib/personal-data.ts); returns, warranties and amounts are a warning
// the Owner has to confirm. Every query is bound to this customer's id and starts from
// IDX_order_customer_id, except the search for other records of the same person.

/** `deleted`: the record has no page; the card is on the page of its newest order, `order_id`. */
type OtherRecord = { id: string; has_account: boolean; deleted: boolean; order_id: string | null };

export type OpenPoints = {
  /** The customer record was deleted (issue 2010); its details may still be on the orders. */
  deleted: boolean;
  /** Of a deleted record: the newest order. Its page has the card, the customer has no page. */
  last_order_id: string | null;
  /** The personal data was erased before. */
  erased: boolean;
  /** The customer's open request to delete the account; its id goes with the erase. */
  request: DeletionRequest | null;
  /** Numbers of orders that are neither delivered nor cancelled: the erase is refused. */
  open_orders: number[];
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
  /** Names exactly the returns, warranties and amounts above; null when there are none. */
  fingerprint: string | null;
  /** Other customer records with the same email or mobile, also only on their order or address. */
  other_records: OtherRecord[];
  /** What the erase leaves because another record or order has the same email or mobile. */
  kept: KeptForOthers;
  /** False: the "your data is deleted" email can't be sent, so staff tell the customer. */
  can_email: boolean;
  /** The account has an email address that was never confirmed: nothing is sent there. */
  email_unconfirmed: boolean;
};

type Pg = {
  raw: (sql: string, bindings: unknown) => Promise<{ rows: Record<string, unknown>[] }>;
};

type Warnings = Pick<OpenPoints, "open_returns" | "warranty" | "unpaid" | "owed">;

/**
 * The points the Owner has to confirm before an erase, as one value: the erase sends back the one
 * that was on the screen, so a point that came in since is noticed.
 */
export function fingerprintOf(p: Warnings): string | null {
  const points = [p.open_returns, p.warranty, p.unpaid, p.owed];
  if (!points.some((list) => list.length)) return null;
  return createHash("sha256").update(JSON.stringify(points)).digest("hex");
}

/** 404 when there is no such customer. */
export async function customerOpenPoints(
  container: MedusaContainer,
  customerId: string,
): Promise<OpenPoints> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const customer = await personalDataCustomer(container, customerId);
  const who = named(customer);
  const rows = async (sql: string, bindings: unknown) => (await pg.raw(sql, bindings)).rows;

  const [request, mail, open, returns, money, warranty, others, [last], kept] = await Promise.all([
    openDeletionRequest(container, customerId),
    requestEmail(container, customerId),
    openOrders(pg, customerId),
    rows(
      `select distinct o.display_id from "return" r join "order" o on o.id = r.order_id
        where o.customer_id = ? and o.deleted_at is null and o.is_draft_order = false
          and r.deleted_at is null and r.canceled_at is null
          and r.status in ('open', 'requested', 'partially_received')
        order by o.display_id`,
      [customerId],
    ),
    // A cancelled order has nothing left to pay, but may still hold the customer's money.
    rows(
      `select display_id, due from (
         select o.display_id,
                round((case when o.status = 'canceled' or o.canceled_at is not null then 0
                       else coalesce((s.totals->>'current_order_total')::numeric, 0) end)
                  - coalesce((s.totals->>'paid_total')::numeric, 0)
                  + coalesce((s.totals->>'refunded_total')::numeric, 0)) as due
           from "order" o
           join order_summary s
             on s.order_id = o.id and s.version = o.version and s.deleted_at is null
          where o.customer_id = ? and o.deleted_at is null and o.is_draft_order = false
       ) t where due <> 0 order by display_id`,
      [customerId],
    ),
    // The storefront's rule (lib/warranty.ts): whole months from the first delivery, a Dhaka day.
    // No months, or something that is not a number, gives no date.
    rows(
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
          where o.customer_id = ? and o.deleted_at is null and o.is_draft_order = false
            and o.canceled_at is null
       ) t
        where until >= (now() at time zone 'Asia/Dhaka')::date
        order by t.until desc, display_id, title`,
      [customerId],
    ),
    rows(
      `select id, has_account, deleted_at is not null as deleted,
              case when deleted_at is not null then
                (select o.id from "order" o
                  where o.customer_id = customer.id and o.deleted_at is null
                    and o.is_draft_order = false
                  order by o.created_at desc limit 1)
              end as order_id
         from customer
        where id <> :id
          and (${SAME_EMAIL} or ${SAME_PHONE}
               or id in (select customer_id from ${ADDRESSES_WITH_PHONE} theirs))
        order by created_at, id`,
      who,
    ),
    rows(
      `select id from "order"
        where customer_id = ? and deleted_at is null and is_draft_order = false
        order by created_at desc limit 1`,
      [customerId],
    ),
    keptForOthers(container, customer),
  ]);
  const uncounted = await uncountedOf(customerId);

  const amounts = money.map((r) => ({ order: Number(r.display_id), amount: Number(r.due) }));
  const warnings: Warnings = {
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
  return {
    deleted: !!customer.deleted_at,
    last_order_id: customer.deleted_at && last?.id ? String(last.id) : null,
    erased: !!(customer.metadata as { erased_at?: string } | null)?.erased_at,
    request,
    open_orders: open,
    ...warnings,
    fingerprint: fingerprintOf(warnings),
    other_records: others.map((r) => ({
      id: String(r.id),
      has_account: r.has_account === true,
      deleted: r.deleted === true,
      order_id: r.order_id ? String(r.order_id) : null,
    })),
    kept,
    can_email: mail.can_email,
    email_unconfirmed: mail.unconfirmed,
  };
}
