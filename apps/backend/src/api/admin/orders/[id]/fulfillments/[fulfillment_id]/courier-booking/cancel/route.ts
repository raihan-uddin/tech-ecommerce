import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../../../../lib/audit/actor";
import { cancelBooking, withBookingLock } from "../../../../../../../../lib/courier-api/booking";
import { CourierError } from "../../../../../../../../lib/courier-api/provider";
import { withOrderMetadataLock } from "../../../../../../../../lib/order-metadata";
import {
  notLowered,
  openWhatNextParcelCollects,
} from "../../../../../../../../lib/parcel-not-arrived";

export const CourierCancelBody = z.object({ reason: z.string().trim().min(1).max(200) }).strict();

/**
 * POST /admin/orders/:id/fulfillments/:fulfillment_id/courier-booking/cancel {reason}
 * (`orders.fulfil`): cancels a parcel booked by API on the courier's side, for the couriers
 * whose API can (`actions` in GET /admin/couriers). 400 when it cannot be cancelled from here,
 * 422 with the courier's reason when the courier refuses. Audited (ids only). After it, the open cash
 * payment is what the next parcel collects (`openWhatNextParcelCollects`).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CourierCancelBody>>,
  res: MedusaResponse,
) {
  const ids = { orderId: req.params.id!, fulfillmentId: req.params.fulfillment_id! };
  const actor = auditActor(req);
  try {
    const booking = await withBookingLock(req.scope, ids, () =>
      cancelBooking(req.scope, {
        ...ids,
        reason: req.validatedBody.reason,
        actor,
      }),
    );
    // After the booking's locks are free: nothing waits for the order's lock inside them. The booking is
    // cancelled by now, so an order that stays busy must not turn the answer into an error.
    await withOrderMetadataLock(req.scope, ids.orderId, () =>
      openWhatNextParcelCollects(req.scope, { order_id: ids.orderId, actor }),
    ).catch((err: Error) => {
      const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
      logger.error(notLowered(ids.orderId));
      logger.error(`[courier] cash of ${ids.orderId} not looked at after a cancel: ${err.message}`);
    });
    res.json({ booking });
  } catch (err) {
    if (!(err instanceof CourierError)) throw err;
    res.status(422).json({ type: "courier_error", message: err.message });
  }
}
