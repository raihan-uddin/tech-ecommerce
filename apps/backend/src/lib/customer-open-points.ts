import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  openDeletionRequest,
  requestEmail,
  type DeletionRequest,
} from "./account-deletion-request";
import { fingerprintOf, warningsOf, type Pg, type Warnings } from "./customer-warnings";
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

export type OpenPoints = Warnings & {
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

/** 404 when there is no such customer. */
export async function customerOpenPoints(
  container: MedusaContainer,
  customerId: string,
): Promise<OpenPoints> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const customer = await personalDataCustomer(container, customerId);
  const who = named(customer);
  const rows = async (sql: string, bindings: unknown) => (await pg.raw(sql, bindings)).rows;

  const [request, mail, open, warnings, others, [last], kept] = await Promise.all([
    openDeletionRequest(container, customerId),
    requestEmail(container, customerId),
    openOrders(pg, customerId),
    warningsOf(pg, customerId),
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
