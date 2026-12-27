import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { convertDraftOrderWorkflow } from "@medusajs/medusa/core-flows";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAuditWithRetry } from "../../../../../lib/audit/record";
import { paymentOfDraft, readDraft, refuse } from "../../../../../lib/draft-payment";
import { convertDraftOrderWithPaymentWorkflow } from "../../../../../workflows/orders/convert-draft-order";

/**
 * POST /admin/draft-orders/:id/convert-to-order (`orders.create`): replaces Medusa's route, same
 * request and answer. The differences (issue 1934): 409 while staff have not chosen how the customer
 * pays or the choice does not fit the delivery, and the order comes with its open payment. The order
 * lock is in middlewares.ts: a second click finds an order, no draft.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const draft = await readDraft(req.scope, id);
  if (!draft) {
    // Unknown, or an order already: Medusa's own refusal.
    await convertDraftOrderWorkflow(req.scope).run({ input: { id } });
  } else {
    const payment = await paymentOfDraft(req.scope, draft);
    if ("refusal" in payment) return refuse(res, payment.refusal);
    const { choice } = payment;
    const { result } = await convertDraftOrderWithPaymentWorkflow(req.scope).run({
      input: { id, choice },
    });
    await recordAuditWithRetry(req.scope, {
      actor: auditActor(req),
      action: "draft-orders.convert-to-order",
      entity_type: "draft-orders",
      entity_id: id,
      after: { payment_method: choice, amount: result.amount },
    });
  }
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: req.queryConfig.fields,
    filters: { id },
  });
  res.json({ order: data[0] });
}
