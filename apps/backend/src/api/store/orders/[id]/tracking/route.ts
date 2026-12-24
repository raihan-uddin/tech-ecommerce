import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { orderReturnStates } from "../../../../../lib/order-return";
import {
  TRACKING_FIELDS,
  trackingView,
  type TrackingOrderRow,
} from "../../../../../lib/order-tracking";

export type { TrackingStatus } from "../../../../../lib/order-tracking";

/**
 * GET /store/orders/:id/tracking (#624, #341 launch part): status and courier tracking for the
 * signed-in customer's **own** order (anyone else gets 404, so order ids reveal nothing).
 * The body is built by `trackingView` (src/lib/order-tracking.ts), plus `returns` (issue 230).
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [...TRACKING_FIELDS, "customer_id"],
    filters: { id: req.params.id },
  });
  const order = data[0] as unknown as
    (TrackingOrderRow & { customer_id: string | null }) | undefined;
  if (!order || !order.customer_id || order.customer_id !== req.auth_context.actor_id) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  }
  const [view, returns] = await Promise.all([
    trackingView(req.scope, order),
    orderReturnStates(req.scope, order),
  ]);
  res.json({ order: { id: order.id, ...view, returns } });
}
