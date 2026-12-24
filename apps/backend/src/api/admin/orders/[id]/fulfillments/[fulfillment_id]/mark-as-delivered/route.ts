import { refetchEntity } from "@medusajs/framework/http";
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { deliverParcelWorkflow } from "../../../../../../../workflows/orders/deliver-parcel";

/**
 * Replaces core's route, with its body and answer: the parcel's cash is saved with the delivery
 * (issue 1890). Behind `holdOrderLock`, because the amount depends on the order's other parcels.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<{ no_notification?: boolean }>,
  res: MedusaResponse,
) {
  const { id: orderId, fulfillment_id: fulfillmentId } = req.params as Record<string, string>;
  await deliverParcelWorkflow(req.scope).run({
    input: {
      orderId: orderId!,
      fulfillmentId: fulfillmentId!,
      no_notification: req.validatedBody.no_notification,
    },
  });
  const order = await refetchEntity({
    entity: "order",
    idOrFilter: orderId!,
    scope: req.scope,
    fields: req.queryConfig.fields,
  });
  res.json({ order });
}
