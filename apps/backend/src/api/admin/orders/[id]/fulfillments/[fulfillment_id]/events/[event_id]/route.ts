import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../../../../lib/audit/actor";
import { withdrawParcelEvent } from "../../../../../../../../lib/parcel-events";

/**
 * DELETE /admin/orders/:id/fulfillments/:fulfillment_id/events/:event_id (`orders.fulfil` at the
 * parcel's location): withdraws an event, also on a delivered or cancelled parcel. Audited.
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const { id, fulfillment_id, event_id } = req.params;
  await withdrawParcelEvent(
    req.scope,
    { orderId: id!, fulfillmentId: fulfillment_id!, eventId: event_id! },
    auditActor(req),
  );
  res.json({ id: event_id, deleted: true });
}
