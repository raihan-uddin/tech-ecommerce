import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { inTurn } from "../cart-owner";
import { gatewayStatus } from "./ask-gateway";
import { REOPENED } from "./execute-note";
import { isGatewayProvider } from "./gateways";

type Row = {
  id: string;
  provider_id: string;
  status: string;
  data: Record<string, unknown> | null;
};
type Pg = { raw<T>(sql: string, bindings: unknown[]): Promise<{ rows: T[] }> };

const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/**
 * The payments an open cart has, without the cancelled ones: none when one of them is not failed.
 * None when the cart has an order, which can exist before the cart is marked: staff look at that.
 */
async function failedPayments(scope: MedusaContainer, cartId: string): Promise<Row[]> {
  const { rows } = await pgOf(scope).raw<Row>(
    `select s.id, s.provider_id, s.status, s.data
       from cart c
       join cart_payment_collection l on l.cart_id = c.id and l.deleted_at is null
       join payment_session s on s.payment_collection_id = l.payment_collection_id
        and s.deleted_at is null and s.status <> 'canceled'
      where c.id = ? and c.completed_at is null and c.deleted_at is null
        and not exists (select 1 from order_cart oc
                         where oc.cart_id = c.id and oc.deleted_at is null)
        and not exists (select 1 from order_payment_collection opc
                         where opc.payment_collection_id = l.payment_collection_id
                           and opc.deleted_at is null)
      order by s.created_at desc`,
    [cartId],
  );
  if (rows.some((s) => s.status !== "error")) return [];
  return rows.filter((s) => isGatewayProvider(s.provider_id));
}

export const hasFailedPayment = async (scope: MedusaContainer, cartId: string) =>
  (await failedPayments(scope, cartId)).length > 0;

/** Whether an open cart waits for a gateway: completing it asks the gateway (issue 2270). */
export async function hasWaitingPayment(scope: MedusaContainer, cartId: string) {
  const { rows } = await pgOf(scope).raw<Pick<Row, "provider_id">>(
    `select s.provider_id
       from cart c
       join cart_payment_collection l on l.cart_id = c.id and l.deleted_at is null
       join payment_session s on s.payment_collection_id = l.payment_collection_id
        and s.deleted_at is null and s.status = 'pending'
      where c.id = ? and c.completed_at is null and c.deleted_at is null`,
    [cartId],
  );
  return rows.some((s) => isGatewayProvider(s.provider_id));
}

/**
 * A payment the gateway once called failed can be paid after all: the shopper tries again on the
 * gateway's own page (issue 2101). Medusa keeps such a session at `error` and never completes the
 * cart with it.
 *
 * So the gateway is asked again, and unless it still says that the payment failed, the session is
 * open again (`pending`): completing the cart then settles it like any open payment. No answer
 * opens it too, because nobody knows whether money was taken. This is the only place that sets a
 * failed payment back; anything else that has to do so calls it.
 *
 * The caller holds the cart's turn (`inTurn`); this never takes it.
 *
 * Only a question: no money is taken here. A cart that is ordered, or has another payment, is left
 * alone. True when a session was opened again.
 */
export async function reopenFailedPayment(scope: MedusaContainer, cartId: string) {
  for (const session of await failedPayments(scope, cartId)) {
    const says = await gatewayStatus(scope, {
      ...session,
      data: { ...session.data, [REOPENED]: true },
    });
    if (says === "error" || says === "canceled") continue;
    // Not when another request replaced or settled it while the gateway was asked.
    const { rows: opened } = await pgOf(scope).raw<{ id: string }>(
      `update payment_session
          set status = 'pending', updated_at = now(),
              data = coalesce(data, '{}'::jsonb) || jsonb_build_object('${REOPENED}', true)
        where id = ? and status = 'error' and deleted_at is null
          and not exists (
            select 1 from payment_session o
             where o.payment_collection_id = payment_session.payment_collection_id
               and o.deleted_at is null and o.status not in ('error', 'canceled'))
        returning id`,
      [session.id],
    );
    if (opened.length) return true;
  }
  return false;
}

/**
 * The same in the cart's turn (`inTurn`), so that no other payment starts meanwhile. Over when it
 * resolves: what comes next takes its own turn. Never for a caller that holds the turn already.
 */
export async function reopenInTurn(scope: MedusaContainer, cartId: string) {
  if (!(await hasFailedPayment(scope, cartId))) return false;
  return inTurn(scope, cartId, () => reopenFailedPayment(scope, cartId));
}
