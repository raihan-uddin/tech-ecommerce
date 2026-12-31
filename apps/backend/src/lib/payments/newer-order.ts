import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

/**
 * SQL: a later order (`newer`) of the same customer, or with the same phone or email as the cart
 * (`cart`, with its addresses `sa` and `ba`) whose payment has no order.
 */
export const newerOrder = (since: string, when: string) => `left join lateral (
         select n.id, n.display_id
           from "order" n
           left join order_address na on na.id = n.shipping_address_id
          where ${when} and n.created_at > ${since} and n.deleted_at is null
            and n.status <> 'canceled'
            and (n.customer_id = cart.customer_id or lower(n.email) = lower(cart.email)
                 or (length(regexp_replace(na.phone, '[^0-9]', '', 'g')) >= 10
                     and right(regexp_replace(na.phone, '[^0-9]', '', 'g'), 10)
                       = right(regexp_replace(coalesce(sa.phone, ba.phone), '[^0-9]', '', 'g'), 10)))
          order by n.created_at limit 1
       ) newer on true`;

/**
 * The cart of this payment, when its shopper has ordered with another cart since the payment was
 * started; else null. No second order may then be placed for them before a person has asked
 * (issue 521).
 */
export async function orderedSince(sessionId: string): Promise<string | null> {
  const pg = appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    raw(sql: string, bindings: unknown[]): Promise<{ rows: { cart_id: string }[] }>;
  };
  const { rows } = await pg.raw(
    `select cart.id as cart_id from payment_session ps
       join cart_payment_collection cpc
         on cpc.payment_collection_id = ps.payment_collection_id and cpc.deleted_at is null
       join cart on cart.id = cpc.cart_id
       left join cart_address sa on sa.id = cart.shipping_address_id
       left join cart_address ba on ba.id = cart.billing_address_id
       ${newerOrder("ps.created_at", "true")}
      where ps.id = ? and ps.deleted_at is null and newer.id is not null limit 1`,
    [sessionId],
  );
  return rows[0]?.cart_id ?? null;
}
