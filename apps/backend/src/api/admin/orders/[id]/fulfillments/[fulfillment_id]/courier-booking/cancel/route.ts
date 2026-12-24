import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../../../../lib/audit/actor";
import { cancelBooking, withBookingLock } from "../../../../../../../../lib/courier-api/booking";
import { CourierError } from "../../../../../../../../lib/courier-api/provider";

export const CourierCancelBody = z.object({ reason: z.string().trim().min(1).max(200) }).strict();

/**
 * POST /admin/orders/:id/fulfillments/:fulfillment_id/courier-booking/cancel {reason}
 * (`orders.fulfil`): cancels a parcel booked by API on the courier's side, for the couriers
 * whose API can (`actions` in GET /admin/couriers). 400 when it cannot be cancelled from here,
 * 422 with the courier's reason when the courier refuses. Audited (ids only).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CourierCancelBody>>,
  res: MedusaResponse,
) {
  const ids = { orderId: req.params.id!, fulfillmentId: req.params.fulfillment_id! };
  try {
    const booking = await withBookingLock(req.scope, ids, () =>
      cancelBooking(req.scope, {
        ...ids,
        reason: req.validatedBody.reason,
        actor: auditActor(req),
      }),
    );
    res.json({ booking });
  } catch (err) {
    if (!(err instanceof CourierError)) throw err;
    res.status(422).json({ type: "courier_error", message: err.message });
  }
}
