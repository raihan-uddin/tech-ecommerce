import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../../../lib/audit/actor";
import { bookFulfilment } from "../../../../../../../lib/courier-api/booking";
import { CourierError } from "../../../../../../../lib/courier-api/provider";

export const CourierBookingBody = z.object({ courier: z.string().trim().min(1).max(40) }).strict();

/**
 * POST /admin/orders/:id/fulfillments/:fulfillment_id/courier-booking {courier}
 * (`orders.fulfil`): books the packed parcel with the courier's API and marks it shipped with the
 * courier's tracking number. Only for a courier switched on under Settings → Integrations;
 * otherwise 400 and staff use the manual form. A courier-side failure answers 422 with the
 * courier's reason, and nothing is marked shipped. Audited (names and ids only).
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CourierBookingBody>>,
  res: MedusaResponse,
) {
  const fulfillmentId = req.params.fulfillment_id!;
  try {
    const booking = await req.scope
      .resolve(Modules.LOCKING)
      .execute(`courier-booking:${fulfillmentId}`, () =>
        bookFulfilment(req.scope, {
          orderId: req.params.id!,
          fulfillmentId,
          courier: req.validatedBody.courier,
          actor: auditActor(req),
        }),
      );
    res.json({ booking });
  } catch (err) {
    if (!(err instanceof CourierError)) throw err;
    res.status(422).json({ type: "courier_error", message: err.message });
  }
}
