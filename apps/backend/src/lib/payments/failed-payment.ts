import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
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
 * Only a question: no money is taken here. A cart that is ordered, or has another payment, is left
 * alone. True when a session was opened again.
 */
export async function reopenFailedPayment(scope: MedusaContainer, cartId: string) {
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const { rows } = await pg.raw<Row>(
    `select s.id, s.provider_id, s.status, s.data
       from cart c
       join cart_payment_collection l on l.cart_id = c.id and l.deleted_at is null
       join payment_session s on s.payment_collection_id = l.payment_collection_id
        and s.deleted_at is null and s.status <> 'canceled'
      where c.id = ? and c.completed_at is null and c.deleted_at is null
      order by s.created_at desc`,
    [cartId],
  );
  if (rows.some((s) => s.status !== "error")) return false;
  for (const session of rows) {
    if (!isGatewayProvider(session.provider_id)) continue;
    const says = await gatewayStatus(scope, {
      ...session,
      data: { ...session.data, [REOPENED]: true },
    });
    if (says === "error" || says === "canceled") continue;
    // Not when another request replaced or settled it while the gateway was asked.
    const { rows: opened } = await pg.raw<{ id: string }>(
      `update payment_session
          set status = 'pending', updated_at = now(),
              data = coalesce(data, '{}'::jsonb) || jsonb_build_object('${REOPENED}', true)
        where id = ? and status = 'error' and deleted_at is null returning id`,
      [session.id],
    );
    if (opened.length) return true;
  }
  return false;
}

/** Before POST /store/carts/:id/complete, and before the cart's owner is checked. */
export async function reopenBeforeComplete(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    if (req.method === "POST") await reopenFailedPayment(req.scope, req.params.id!);
    next();
  } catch (err) {
    next(err);
  }
}
