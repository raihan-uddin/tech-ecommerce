import {
  refetchEntity,
  type AuthenticatedMedusaRequest,
  type MedusaResponse,
} from "@medusajs/framework/http";
import type { CreateRefundDTO } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  PaymentEvents,
} from "@medusajs/framework/utils";
import { auditActor } from "../../../../../lib/audit/actor";
import { refundFinished } from "../../../../../lib/payments/gateway-refunds";
import { finishRefunds } from "../../../../../lib/payments/order-refund";

type Body = {
  amount?: number;
  refund_reason_id?: string;
  note?: string;
  idempotency_key?: string;
};

/**
 * POST /admin/payments/:id/refund (`refunds.create`): replaces Medusa's route, same request and
 * answer. The refund itself is Medusa's; the order's side of it is written in one go (issue
 * 2118). When an earlier refund of this payment never reached the order (the server stopped),
 * this request only finishes that one and says so with a 409: staff meant the same refund.
 * The locks, the repeat check and the staff approval are in middlewares.ts.
 */
export async function POST(req: AuthenticatedMedusaRequest<Body>, res: MedusaResponse) {
  const id = req.params.id!;
  if (!res.locals.lockedOrderId) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Payment or its order not found");
  }
  const actor = auditActor(req);
  const finished = await finishRefunds(id, actor, true);
  if (finished.length) {
    res.status(409).json({ type: "not_allowed", ...refundFinished(finished) });
    return;
  }

  await req.scope.resolve(Modules.PAYMENT).refundPayment({
    payment_id: id,
    created_by: req.auth_context.actor_id,
    ...req.validatedBody,
  } as CreateRefundDTO);
  // None: a repeated `idempotency_key`, whose refund is on the order already.
  const made = await finishRefunds(id, actor);
  if (made.length) {
    // The refund is complete by now, so a failing event must not answer "failed".
    await req.scope
      .resolve(Modules.EVENT_BUS)
      .emit({ name: PaymentEvents.REFUNDED, data: { id } })
      .catch(() =>
        req.scope
          .resolve(ContainerRegistrationKeys.LOGGER)
          .warn(`[payments] event ${PaymentEvents.REFUNDED} was not sent for ${id}`),
      );
  }
  const payment = await refetchEntity({
    entity: "payment",
    idOrFilter: id,
    scope: req.scope,
    fields: req.queryConfig.fields,
  });
  res.status(200).json({ payment });
}
